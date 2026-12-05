use std::io::{self, Write};

use anyhow::{Context, Result, ensure};
use clap::{Args, Subcommand};

use crate::ledger::{Db, MAX_FACE_NANO_USD};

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
    },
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

pub fn run(db: &Db, args: CardsArgs) -> Result<()> {
    let mut out = io::stdout().lock();
    match args.command {
        CardCommand::Issue { count, usd } => {
            for card in db.issue(count, usd)? {
                writeln!(out, "{}\t{}", card.id, card.code)?;
            }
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
