use serde_json::Value;

pub const MODEL: &str = "gpt-6.2-sol";
pub const MAX_OUTPUT_TOKENS: i64 = 6500;
const LONG_CONTEXT: i64 = 272_000;
const ULTRAFAST_END: i64 = 1_803_888_000;

// Nano USD rates mirror src/billing.ts. Pricing snapshot 2026-12-04.
fn multiplier(tier: &str, timestamp: Option<i64>) -> Option<i64> {
    match tier {
        "default" => Some(1),
        "fast" | "priority" => Some(2),
        "ultrafast" => Some(if timestamp? < ULTRAFAST_END { 3 } else { 6 }),
        _ => None,
    }
}

fn input_multiplier(input: i64) -> i64 {
    if input > LONG_CONTEXT { 2 } else { 1 }
}

fn output_rate(input: i64) -> i64 {
    if input > LONG_CONTEXT { 15_000 } else { 10_000 }
}

pub fn reserve(input: i64, tier: &str, now: i64) -> Option<i64> {
    if input < 0 {
        return None;
    }
    // Allow the worst cache-write rate and a request crossing the promotion boundary.
    let input_cost = input.checked_mul(5_000 * input_multiplier(input))?;
    let output_cost = MAX_OUTPUT_TOKENS * output_rate(input);
    input_cost
        .checked_add(output_cost)?
        .checked_mul(multiplier(tier, Some(now.saturating_add(660)))?)
}

fn token_count(value: &Value) -> Option<i64> {
    value.as_i64().filter(|count| *count >= 0)
}

pub fn actual(response: &Value) -> Option<i64> {
    if response["model"].as_str()? != MODEL {
        return None;
    }
    let timestamp = response["created_at"].as_i64().filter(|time| *time > 0);
    let speed = multiplier(response["service_tier"].as_str()?, timestamp)?;
    let usage = &response["usage"];
    let input = token_count(&usage["input_tokens"])?;
    let output = token_count(&usage["output_tokens"])?;
    if let Some(total) = usage.get("total_tokens") {
        if token_count(total)? != input.checked_add(output)? {
            return None;
        }
    }
    if let Some(reasoning) = usage["output_tokens_details"].get("reasoning_tokens") {
        if token_count(reasoning)? > output {
            return None;
        }
    }
    let details = &usage["input_tokens_details"];
    let cached = token_count(&details["cached_tokens"])?;
    let writes = token_count(&details["cache_write_tokens"])?;
    let ordinary = input.checked_sub(cached)?.checked_sub(writes)?;
    if ordinary < 0 {
        return None;
    }
    let split = &details["cache_write_tokens_details"];
    let (short, long) = if writes == 0 && split.is_null() {
        (0, 0)
    } else {
        (
            token_count(&split["ttl_30m_tokens"])?,
            token_count(&split["ttl_12h_tokens"])?,
        )
    };
    if short.checked_add(long)? != writes {
        return None;
    }
    let input_cost = ordinary
        .checked_mul(2_000)?
        .checked_add(cached.checked_mul(100)?)?
        .checked_add(short.checked_mul(2_500)?)?
        .checked_add(long.checked_mul(5_000)?)?
        .checked_mul(input_multiplier(input))?;
    input_cost
        .checked_add(output.checked_mul(output_rate(input))?)?
        .checked_mul(speed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn prices_all_input_classes_and_counts_reasoning_only_once() {
        let mut response = json!({
            "model": MODEL,
            "service_tier": "default",
            "created_at": ULTRAFAST_END - 1,
            "usage": {
                "input_tokens": 12000, "output_tokens": 1000, "total_tokens": 13000,
                "input_tokens_details": {
                    "cached_tokens": 4000, "cache_write_tokens": 7000,
                    "cache_write_tokens_details": {"ttl_30m_tokens": 3000, "ttl_12h_tokens": 4000}
                },
                "output_tokens_details": { "reasoning_tokens": 750 }
            }
        });
        assert_eq!(actual(&response), Some(39_900_000));
        response["service_tier"] = json!("priority");
        assert_eq!(actual(&response), Some(79_800_000));
        response["service_tier"] = json!("ultrafast");
        assert_eq!(actual(&response), Some(119_700_000));
        response["created_at"] = json!(ULTRAFAST_END);
        assert_eq!(actual(&response), Some(239_400_000));
        response["usage"]["input_tokens_details"]["cache_write_tokens"] = json!(null);
        assert_eq!(actual(&response), None);
    }

    #[test]
    fn reserves_for_long_context_and_a_possible_tier_price_change() {
        assert_eq!(reserve(12000, "default", 0), Some(125_000_000));
        assert_eq!(reserve(12000, "fast", 0), Some(250_000_000));
        assert_eq!(reserve(12000, "ultrafast", 0), Some(375_000_000));
        assert_eq!(
            reserve(12000, "ultrafast", ULTRAFAST_END - 60),
            Some(750_000_000)
        );
        assert_eq!(reserve(272_001, "default", 0), Some(2_817_510_000));
        assert_eq!(reserve(i64::MAX, "default", 0), None);
        assert_eq!(reserve(1, "unknown", 0), None);
    }
}
