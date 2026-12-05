use std::{
    path::Path,
    sync::{Mutex, MutexGuard},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

pub const SESSION_SECONDS: i64 = 30 * 24 * 60 * 60;
pub const MAX_FACE_NANO_USD: i64 = 1_000_000_000_000_000;
const MAX_ACTIVE: i64 = 8;

pub struct Db(Mutex<Connection>);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct CardStatus {
    pub card_id: String,
    pub available_nano_usd: i64,
    pub reserved_nano_usd: i64,
}

pub struct IssuedCard {
    pub id: String,
    pub code: String,
}

#[derive(Debug, Serialize)]
pub struct CardDetails {
    #[serde(flatten)]
    pub status: CardStatus,
    pub face_nano_usd: i64,
    pub spent_nano_usd: i64,
    pub created_at: i64,
    pub disabled_at: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct RequestEntry {
    pub request_id: String,
    pub state: String,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub held_nano_usd: i64,
    pub actual_nano_usd: Option<i64>,
    pub charged_nano_usd: i64,
    pub usage: Option<Value>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Accepted,
    Unauthorized,
    Duplicate,
    Insufficient,
    Busy,
}

const SESSION_CARD: &str = "SELECT c.id, c.face - c.spent - c.reserved, c.reserved
     FROM sessions s JOIN cards c ON c.id = s.card_id
     WHERE s.token_hash = ?1 AND s.expires_at > ?2 AND c.disabled_at IS NULL";

fn now() -> Result<i64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_secs()
        .try_into()?)
}

fn token() -> String {
    hex::encode(rand::random::<[u8; 32]>())
}

fn digest(secret: &str) -> [u8; 32] {
    Sha256::digest(secret.as_bytes()).into()
}

fn active_session(conn: &Connection, hash: &[u8], at: i64) -> Result<Option<CardStatus>> {
    Ok(conn
        .query_row(SESSION_CARD, params![hash, at], |row| {
            Ok(CardStatus {
                card_id: row.get(0)?,
                available_nano_usd: row.get(1)?,
                reserved_nano_usd: row.get(2)?,
            })
        })
        .optional()?)
}

impl Db {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let conn = Connection::open(path).context("open grading database")?;
        conn.busy_timeout(Duration::from_secs(2))?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             BEGIN IMMEDIATE;
             CREATE TABLE IF NOT EXISTS cards (
                 id TEXT PRIMARY KEY NOT NULL,
                 code_hash BLOB NOT NULL UNIQUE,
                 face INTEGER NOT NULL CHECK(face > 0),
                 spent INTEGER NOT NULL DEFAULT 0 CHECK(spent >= 0),
                 reserved INTEGER NOT NULL DEFAULT 0 CHECK(reserved >= 0),
                 created_at INTEGER NOT NULL,
                 disabled_at INTEGER,
                 CHECK(spent + reserved <= face)
             );
             CREATE TABLE IF NOT EXISTS sessions (
                 token_hash BLOB PRIMARY KEY NOT NULL,
                 card_id TEXT NOT NULL REFERENCES cards(id),
                 expires_at INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS sessions_card ON sessions(card_id);
             CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
             CREATE TABLE IF NOT EXISTS requests (
                 card_id TEXT NOT NULL REFERENCES cards(id),
                 request_id TEXT NOT NULL,
                 session_hash BLOB,
                 state TEXT NOT NULL CHECK(state IN ('checking','reserved','settled','released')),
                 started_at INTEGER NOT NULL,
                 finished_at INTEGER,
                 held INTEGER NOT NULL DEFAULT 0 CHECK(held >= 0),
                 actual INTEGER CHECK(actual >= 0),
                 charged INTEGER NOT NULL DEFAULT 0 CHECK(charged >= 0 AND charged <= held),
                 usage TEXT,
                 CHECK(state NOT IN ('checking','reserved') OR session_hash IS NOT NULL),
                 PRIMARY KEY(card_id, request_id)
             );
             CREATE INDEX IF NOT EXISTS requests_active ON requests(card_id)
                 WHERE state IN ('checking','reserved');
             CREATE INDEX IF NOT EXISTS requests_history ON requests(card_id, started_at DESC);
             COMMIT;",
        )?;
        Ok(Self(Mutex::new(conn)))
    }

    fn lock(&self) -> Result<MutexGuard<'_, Connection>> {
        self.0
            .lock()
            .map_err(|_| anyhow::anyhow!("grading database lock poisoned"))
    }

    /// Run once after acquiring exclusive ownership of the service database.
    pub fn recover(&self) -> Result<()> {
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE requests SET state = 'released', finished_at = ?1, session_hash = NULL
             WHERE state IN ('checking','reserved')",
            [now()?],
        )?;
        tx.execute("UPDATE cards SET reserved = 0 WHERE reserved > 0", [])?;
        tx.commit()?;
        Ok(())
    }

    pub fn issue(&self, count: u16, amount: i64) -> Result<Vec<IssuedCard>> {
        ensure!((1..=1000).contains(&count), "invalid number of cards");
        ensure!(
            (1..=MAX_FACE_NANO_USD).contains(&amount),
            "invalid card face value"
        );
        let at = now()?;
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut issued = Vec::with_capacity(usize::from(count));
        for _ in 0..count {
            let id = hex::encode(rand::random::<[u8; 12]>());
            let code = format!("GW-{}", token());
            tx.execute(
                "INSERT INTO cards(id, code_hash, face, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![id, &digest(&code)[..], amount, at],
            )?;
            issued.push(IssuedCard { id, code });
        }
        tx.commit()?;
        Ok(issued)
    }

    pub fn show(&self, id: &str) -> Result<Option<CardDetails>> {
        let conn = self.lock()?;
        Ok(conn
            .query_row(
                "SELECT id, face - spent - reserved, reserved, face, spent, created_at, disabled_at
                 FROM cards WHERE id = ?1",
                [id],
                |row| {
                    Ok(CardDetails {
                        status: CardStatus {
                            card_id: row.get(0)?,
                            available_nano_usd: row.get(1)?,
                            reserved_nano_usd: row.get(2)?,
                        },
                        face_nano_usd: row.get(3)?,
                        spent_nano_usd: row.get(4)?,
                        created_at: row.get(5)?,
                        disabled_at: row.get(6)?,
                    })
                },
            )
            .optional()?)
    }

    pub fn history(&self, id: &str, limit: u16) -> Result<Vec<RequestEntry>> {
        let conn = self.lock()?;
        let mut stmt = conn.prepare(
            "SELECT request_id, state, started_at, finished_at, held, actual, charged, usage
             FROM requests WHERE card_id = ?1 ORDER BY started_at DESC, rowid DESC LIMIT ?2",
        )?;
        let mut rows = stmt.query(params![id, limit])?;
        let mut entries = Vec::new();
        while let Some(row) = rows.next()? {
            let usage: Option<String> = row.get(7)?;
            entries.push(RequestEntry {
                request_id: row.get(0)?,
                state: row.get(1)?,
                started_at: row.get(2)?,
                finished_at: row.get(3)?,
                held_nano_usd: row.get(4)?,
                actual_nano_usd: row.get(5)?,
                charged_nano_usd: row.get(6)?,
                usage: usage.as_deref().map(serde_json::from_str).transpose()?,
            });
        }
        Ok(entries)
    }

    pub fn disable(&self, id: &str) -> Result<bool> {
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let exists = tx.execute(
            "UPDATE cards SET disabled_at = COALESCE(disabled_at, ?1) WHERE id = ?2",
            params![now()?, id],
        )? != 0;
        tx.execute("DELETE FROM sessions WHERE card_id = ?1", [id])?;
        tx.commit()?;
        Ok(exists)
    }

    pub fn login(&self, code: &str) -> Result<Option<(String, CardStatus)>> {
        let code = code.trim();
        let Some(suffix) = code.strip_prefix("GW-") else {
            return Ok(None);
        };
        if suffix.len() != 64 || !suffix.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Ok(None);
        }
        let at = now()?;
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let card = tx
            .query_row(
                "SELECT id, face - spent - reserved, reserved FROM cards
                 WHERE code_hash = ?1 AND disabled_at IS NULL",
                [&digest(code)[..]],
                |row| {
                    Ok(CardStatus {
                        card_id: row.get(0)?,
                        available_nano_usd: row.get(1)?,
                        reserved_nano_usd: row.get(2)?,
                    })
                },
            )
            .optional()?;
        let Some(card) = card else { return Ok(None) };
        let session = token();
        tx.execute("DELETE FROM sessions WHERE expires_at <= ?1", [at])?;
        tx.execute(
            "INSERT INTO sessions (token_hash, card_id, expires_at) VALUES (?1, ?2, ?3)",
            params![&digest(&session)[..], card.card_id, at + SESSION_SECONDS],
        )?;
        tx.commit()?;
        Ok(Some((session, card)))
    }

    pub fn session(&self, token: &str) -> Result<Option<CardStatus>> {
        let conn = self.lock()?;
        active_session(&conn, &digest(token), now()?)
    }

    pub fn logout(&self, token: &str) -> Result<()> {
        self.lock()?.execute(
            "DELETE FROM sessions WHERE token_hash = ?1",
            [&digest(token)[..]],
        )?;
        Ok(())
    }

    /// Claim before token counting. Repeated request IDs never launch another upstream call.
    pub fn claim(&self, token: &str, card_id: &str, request_id: &str) -> Result<Decision> {
        let hash = digest(token);
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let at = now()?;
        let Some(card) = active_session(&tx, &hash, at)?.filter(|card| card.card_id == card_id)
        else {
            return Ok(Decision::Unauthorized);
        };
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM requests WHERE card_id = ?1 AND request_id = ?2)",
            params![card_id, request_id],
            |row| row.get::<_, bool>(0),
        )? {
            return Ok(Decision::Duplicate);
        }
        if card.available_nano_usd == 0 {
            return Ok(Decision::Insufficient);
        }
        let active: i64 = tx.query_row(
            "SELECT COUNT(*) FROM requests WHERE card_id = ?1 AND state IN ('checking','reserved')",
            [card_id],
            |row| row.get(0),
        )?;
        if active >= MAX_ACTIVE {
            return Ok(Decision::Busy);
        }
        tx.execute(
            "INSERT INTO requests (card_id, request_id, session_hash, state, started_at)
             VALUES (?1, ?2, ?3, 'checking', ?4)",
            params![card_id, request_id, &hash[..], at],
        )?;
        tx.commit()?;
        Ok(Decision::Accepted)
    }

    pub fn reserve(
        &self,
        token: &str,
        card_id: &str,
        request_id: &str,
        amount: i64,
    ) -> Result<Decision> {
        ensure!(amount > 0, "invalid reservation");
        let hash = digest(token);
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let Some(card) = active_session(&tx, &hash, now()?)?.filter(|card| card.card_id == card_id)
        else {
            return Ok(Decision::Unauthorized);
        };
        if card.available_nano_usd < amount {
            return Ok(Decision::Insufficient);
        }
        if tx.execute(
            "UPDATE requests SET state = 'reserved', held = ?1
             WHERE card_id = ?2 AND request_id = ?3 AND session_hash = ?4 AND state = 'checking'",
            params![amount, card_id, request_id, &hash[..]],
        )? == 0
        {
            return Ok(Decision::Duplicate);
        }
        tx.execute(
            "UPDATE cards SET reserved = reserved + ?1 WHERE id = ?2",
            params![amount, card_id],
        )?;
        tx.commit()?;
        Ok(Decision::Accepted)
    }

    /// Finish once even if the browser closed, logged out, or the card was disabled.
    pub fn finish(
        &self,
        card_id: &str,
        request_id: &str,
        actual: Option<i64>,
        usage: Option<&Value>,
    ) -> Result<()> {
        ensure!(
            actual.is_none_or(|value| value >= 0),
            "invalid actual charge"
        );
        let mut conn = self.lock()?;
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let active = tx
            .query_row(
                "SELECT held FROM requests
                 WHERE card_id = ?1 AND request_id = ?2 AND state IN ('checking','reserved')",
                params![card_id, request_id],
                |row| row.get::<_, i64>(0),
            )
            .optional()?;
        let Some(held) = active else { return Ok(()) };
        ensure!(
            actual.is_none() || held > 0,
            "charge requires a reservation"
        );
        let charged = actual.unwrap_or(0).min(held);
        let state = if actual.is_some() {
            "settled"
        } else {
            "released"
        };
        tx.execute(
            "UPDATE requests
             SET state = ?1, actual = ?2, charged = ?3, finished_at = ?4, usage = ?5, session_hash = NULL
             WHERE card_id = ?6 AND request_id = ?7",
            params![state, actual, charged, now()?, usage.map(Value::to_string), card_id, request_id],
        )?;
        tx.execute(
            "UPDATE cards SET reserved = reserved - ?1, spent = spent + ?2 WHERE id = ?3",
            params![held, charged, card_id],
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::thread;

    use super::*;

    #[test]
    fn reservations_compete_for_one_balance_and_finish_once() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("grading.sqlite");
        let db = Db::open(&path).unwrap();
        let mut cards = db.issue(1, 100).unwrap();
        let card = cards.pop().unwrap();
        let (first, _) = db.login(&card.code).unwrap().unwrap();
        let (second, _) = db.login(&card.code).unwrap().unwrap();

        let requests = [("a", first.as_str()), ("b", second.as_str())];
        for (id, session) in requests {
            assert_eq!(db.claim(session, &card.id, id).unwrap(), Decision::Accepted);
        }
        let results = thread::scope(|threads| {
            let workers = requests.map(|(id, session)| {
                let db = Db::open(&path).unwrap();
                let card_id = card.id.as_str();
                threads.spawn(move || (id, db.reserve(session, card_id, id, 100).unwrap()))
            });
            workers.map(|worker| worker.join().unwrap())
        });
        let winner = results
            .iter()
            .find(|(_, decision)| *decision == Decision::Accepted)
            .unwrap()
            .0;
        assert_eq!(
            results
                .iter()
                .filter(|(_, decision)| *decision == Decision::Insufficient)
                .count(),
            1
        );
        assert_eq!(db.session(&first).unwrap().unwrap().reserved_nano_usd, 100);
        assert_eq!(
            db.claim(&second, &card.id, winner).unwrap(),
            Decision::Duplicate
        );
        db.finish(&card.id, winner, Some(30), None).unwrap();
        db.finish(&card.id, winner, Some(30), None).unwrap();
        assert_eq!(db.session(&first).unwrap().unwrap().available_nano_usd, 70);
    }

    #[test]
    fn pending_token_counts_share_the_cards_parallelism_limit() {
        let db = Db::open(":memory:").unwrap();
        let card = db.issue(1, 100).unwrap().pop().unwrap();
        let (first, _) = db.login(&card.code).unwrap().unwrap();
        let (second, _) = db.login(&card.code).unwrap().unwrap();
        for id in 0..MAX_ACTIVE {
            assert_eq!(
                db.claim(&first, &card.id, &id.to_string()).unwrap(),
                Decision::Accepted
            );
        }
        assert_eq!(db.claim(&second, &card.id, "next").unwrap(), Decision::Busy);
        db.logout(&first).unwrap();
        assert_eq!(
            db.reserve(&first, &card.id, "0", 10).unwrap(),
            Decision::Unauthorized
        );
        db.finish(&card.id, "0", None, None).unwrap();
        assert_eq!(
            db.claim(&second, &card.id, "next").unwrap(),
            Decision::Accepted
        );
    }

    #[test]
    fn disable_revokes_sessions_but_settles_an_existing_reservation() {
        let db = Db::open(":memory:").unwrap();
        let card = db.issue(1, 100).unwrap().pop().unwrap();
        let (session, _) = db.login(&card.code).unwrap().unwrap();
        assert_eq!(
            db.claim(&session, &card.id, "a").unwrap(),
            Decision::Accepted
        );
        assert_eq!(
            db.reserve(&session, &card.id, "a", 60).unwrap(),
            Decision::Accepted
        );
        assert_eq!(
            db.claim(&session, &card.id, "b").unwrap(),
            Decision::Accepted
        );
        assert!(db.disable(&card.id).unwrap());
        assert!(db.login(&card.code).unwrap().is_none());
        assert!(db.session(&session).unwrap().is_none());
        assert_eq!(
            db.reserve(&session, &card.id, "b", 30).unwrap(),
            Decision::Unauthorized
        );
        db.finish(&card.id, "a", Some(70), None).unwrap();
        db.finish(&card.id, "b", None, None).unwrap();
        let details = db.show(&card.id).unwrap().unwrap();
        assert_eq!(details.spent_nano_usd, 60);
        assert_eq!(details.status.reserved_nano_usd, 0);
        let history = db.history(&card.id, 10).unwrap();
        assert!(
            history
                .iter()
                .any(|entry| entry.actual_nano_usd == Some(70) && entry.charged_nano_usd == 60)
        );
    }

    #[test]
    fn recovery_releases_pending_work_but_keeps_deduplication_and_charges() {
        let db = Db::open(":memory:").unwrap();
        let card = db.issue(1, 100).unwrap().pop().unwrap();
        let (session, _) = db.login(&card.code).unwrap().unwrap();
        for id in ["a", "b", "c"] {
            assert_eq!(
                db.claim(&session, &card.id, id).unwrap(),
                Decision::Accepted
            );
        }
        assert_eq!(
            db.reserve(&session, &card.id, "a", 30).unwrap(),
            Decision::Accepted
        );
        db.finish(&card.id, "a", Some(20), None).unwrap();
        assert_eq!(
            db.reserve(&session, &card.id, "b", 40).unwrap(),
            Decision::Accepted
        );
        db.recover().unwrap();
        let card_status = db.session(&session).unwrap().unwrap();
        assert_eq!(card_status.available_nano_usd, 80);
        assert_eq!(card_status.reserved_nano_usd, 0);
        for id in ["a", "b", "c"] {
            assert_eq!(
                db.claim(&session, &card.id, id).unwrap(),
                Decision::Duplicate
            );
        }
    }
}
