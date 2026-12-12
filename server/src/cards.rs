use std::{
    fs,
    io::{self, IsTerminal, Read, Write},
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, ensure};
use clap::{Args, Subcommand};
use qrcode::{Color, QrCode};
use url::Url;

use crate::ledger::{Db, IssuedCard, LimitChange, MAX_FACE_NANO_USD};

const NANO_PER_DOLLAR: i64 = 1_000_000_000;

#[derive(Args)]
pub struct CardsArgs {
    #[command(subcommand)]
    command: CardCommand,
}

#[derive(Subcommand)]
enum CardCommand {
    /// Issue cards and print each code once.
    Issue {
        #[arg(long, default_value_t = 1, value_parser = clap::value_parser!(u16).range(1..=1000))]
        count: u16,
        #[arg(long, value_name = "AMOUNT", value_parser = parse_usd)]
        usd: i64,
        /// Private administrator label, shared by all cards in this batch.
        #[arg(long)]
        name: Option<String>,
        /// Print a login URL as the third column.
        #[arg(long)]
        link: bool,
        #[command(flatten)]
        delivery: Delivery,
    },
    /// Read one existing code from stdin and print its login URL without issuing a card.
    Share(Delivery),
    /// List all cards without disclosing any codes.
    List {
        #[arg(long)]
        json: bool,
    },
    /// Set a private administrator label.
    Rename { card_id: String, name: String },
    /// Add credits to a card.
    Topup {
        card_id: String,
        #[arg(long, value_parser = parse_usd)]
        usd: i64,
        #[arg(long, default_value = "topup")]
        reason: String,
    },
    /// Set the total limit, including funds already spent or reserved.
    SetLimit {
        card_id: String,
        #[arg(long, value_parser = parse_usd)]
        usd: i64,
        #[arg(long, default_value = "set-limit")]
        reason: String,
    },
    /// List limit changes, newest first.
    Adjustments { card_id: String },
    /// Show a card's face value, available balance, and held or spent funds.
    Show { card_id: String },
    /// List the card's recent reservations and charges in reverse order.
    History {
        card_id: String,
        #[arg(long, default_value_t = 50, value_parser = clap::value_parser!(u16).range(1..=1000))]
        limit: u16,
    },
    /// Disable a card and revoke all its sessions.
    Disable { card_id: String },
}

fn parse_usd(value: &str) -> Result<i64, &'static str> {
    const INVALID: &str =
        "enter a positive USD amount up to 1000000, with at most 9 decimal places";
    let (whole, fraction) = value.split_once('.').unwrap_or((value, ""));
    let digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
    if whole.is_empty()
        || !digits(whole)
        || fraction.len() > 9
        || !digits(fraction)
        || value.ends_with('.')
    {
        return Err(INVALID);
    }
    let dollars = whole.parse::<i64>().map_err(|_| INVALID)?;
    let fraction_digits = fraction.len() as u32;
    let fraction = if fraction.is_empty() {
        0
    } else {
        fraction.parse::<i64>().map_err(|_| INVALID)? * 10_i64.pow(9 - fraction_digits)
    };
    dollars
        .checked_mul(NANO_PER_DOLLAR)
        .and_then(|whole| whole.checked_add(fraction))
        .filter(|&amount| (1..=MAX_FACE_NANO_USD).contains(&amount))
        .ok_or(INVALID)
}

#[derive(Args)]
struct Delivery {
    /// Write one private login QR code per card (CARD_ID.png).
    #[arg(long)]
    qr_dir: Option<PathBuf>,
    #[arg(long, default_value = "https://grading.framist.top/")]
    origin: Url,
}

impl Delivery {
    fn prepare(&self) -> Result<()> {
        crate::validate_origin(&self.origin)?;
        if let Some(dir) = &self.qr_dir {
            fs::create_dir_all(dir)?;
        }
        Ok(())
    }

    fn link(&self, card: &IssuedCard) -> String {
        format!("{}#card={}", self.origin, card.code)
    }

    fn write_images(&self, cards: &[IssuedCard]) -> Result<()> {
        if let Some(dir) = &self.qr_dir {
            for card in cards {
                let path = dir.join(format!("{}.png", card.id));
                write_qr(&path, &self.link(card))
                    .with_context(|| format!("failed to write {}", path.display()))?;
            }
        }
        Ok(())
    }
}

fn write_qr(path: &Path, link: &str) -> Result<()> {
    let code = QrCode::new(link)?;
    // Four blank modules around the symbol, with no resampling.
    let side = (code.width() + 8) * 10;
    let mut pixels = vec![255; side * side];
    for y in 0..code.width() {
        for x in 0..code.width() {
            if code[(x, y)] == Color::Dark {
                for line in 0..10 {
                    let offset = ((y + 4) * 10 + line) * side + (x + 4) * 10;
                    pixels[offset..offset + 10].fill(0);
                }
            }
        }
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path)?;
    let mut encoder = png::Encoder::new(file, side as u32, side as u32);
    encoder.set_color(png::ColorType::Grayscale);
    let mut writer = encoder.write_header()?;
    writer.write_image_data(&pixels)?;
    writer.finish()?;
    Ok(())
}

fn dollars(amount: i64) -> String {
    let fraction = format!("{:09}", amount % NANO_PER_DOLLAR);
    let digits = fraction.trim_end_matches('0').len().max(2);
    format!("${}.{}", amount / NANO_PER_DOLLAR, &fraction[..digits])
}

pub fn run(db: &Db, args: CardsArgs) -> Result<()> {
    let mut out = io::stdout().lock();
    match args.command {
        CardCommand::Issue {
            count,
            usd,
            name,
            link,
            delivery,
        } => {
            delivery.prepare()?;
            let cards = db.issue(count, usd, name.as_deref())?;
            // Deliver every credential before attempting any optional file writes.
            for card in &cards {
                write!(out, "{}\t{}", card.id, card.code)?;
                if link {
                    write!(out, "\t{}", delivery.link(card))?;
                }
                writeln!(out)?;
            }
            out.flush()?;
            delivery
                .write_images(&cards)
                .context("cards already issued")?;
        }
        CardCommand::Share(delivery) => {
            delivery.prepare()?;
            let mut input = String::new();
            ensure!(
                !io::stdin().is_terminal(),
                "pipe one existing card code to stdin"
            );
            io::stdin().take(129).read_to_string(&mut input)?;
            ensure!(input.len() <= 128, "expected one card code");
            let code = input.trim().to_owned();
            let id = db
                .active_card_id(&code)?
                .context("invalid or disabled card")?;
            let card = IssuedCard { id, code };
            writeln!(out, "{}", delivery.link(&card))?;
            delivery.write_images(&[card])?;
        }
        CardCommand::List { json } => {
            let cards = db.list()?;
            if json {
                writeln!(out, "{}", serde_json::to_string_pretty(&cards)?)?;
            } else {
                writeln!(out, "ID\tNAME\tLIMIT\tSPENT\tRESERVED\tAVAILABLE\tSTATUS")?;
                for card in cards {
                    let status = if card.disabled_at.is_some() {
                        "disabled"
                    } else if card.status.reserved_nano_usd > 0 {
                        "pending"
                    } else if card.status.available_nano_usd == 0 {
                        "depleted"
                    } else {
                        "active"
                    };
                    writeln!(
                        out,
                        "{}\t{}\t{}\t{}\t{}\t{}\t{status}",
                        card.status.card_id,
                        card.name.as_deref().unwrap_or("-"),
                        dollars(card.face_nano_usd),
                        dollars(card.spent_nano_usd),
                        dollars(card.status.reserved_nano_usd),
                        dollars(card.status.available_nano_usd)
                    )?;
                }
            }
        }
        CardCommand::Rename { card_id, name } => {
            db.rename(&card_id, &name)?;
            writeln!(out, "{card_id} renamed")?;
        }
        CardCommand::Topup {
            card_id,
            usd,
            reason,
        } => {
            let change = db.adjust(&card_id, LimitChange::TopUp(usd), &reason)?;
            writeln!(out, "{}", serde_json::to_string_pretty(&change)?)?;
        }
        CardCommand::SetLimit {
            card_id,
            usd,
            reason,
        } => {
            let change = db.adjust(&card_id, LimitChange::Set(usd), &reason)?;
            writeln!(out, "{}", serde_json::to_string_pretty(&change)?)?;
        }
        CardCommand::Adjustments { card_id } => {
            writeln!(
                out,
                "{}",
                serde_json::to_string_pretty(&db.adjustments(&card_id)?)?
            )?;
        }
        CardCommand::Show { card_id } => {
            let card = db.show(&card_id)?.context("card not found")?;
            writeln!(out, "{}", serde_json::to_string_pretty(&card)?)?;
        }
        CardCommand::History { card_id, limit } => {
            db.show(&card_id)?.context("card not found")?;
            writeln!(
                out,
                "{}",
                serde_json::to_string_pretty(&db.history(&card_id, limit)?)?
            )?;
        }
        CardCommand::Disable { card_id } => {
            ensure!(db.disable(&card_id)?, "card not found");
            writeln!(out, "{card_id} disabled")?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_usd;

    #[test]
    fn decimal_card_values_are_exact_and_bounded() {
        assert_eq!(parse_usd("1"), Ok(1_000_000_000));
        assert_eq!(parse_usd("1.02"), Ok(1_020_000_000));
        assert_eq!(parse_usd("0.000000001"), Ok(1));
        assert_eq!(parse_usd("1000000"), Ok(1_000_000_000_000_000));
        for invalid in [
            "0",
            "0.0",
            "1.",
            ".1",
            "-1",
            "+1",
            "1e3",
            "1000000.000000001",
            "0.0000000001",
        ] {
            assert!(parse_usd(invalid).is_err(), "{invalid}");
        }
    }
}
