use anyhow::{Result, ensure};
use axum::body::Bytes;
use reqwest::{Client, Response, redirect::Policy};
use serde::Serialize;
use serde_json::{Value, json};
use std::{net::IpAddr, time::Duration};
use url::Url;

const REPLY_LIMIT: usize = 4 * 1024 * 1024;
const OPENAI_BASE: &str = "https://api.openai.com/v1/";

pub struct Upstream {
    client: Client,
    token_count: Url,
    responses: Url,
    key: String,
}

impl Upstream {
    pub fn openai(key: &str) -> Result<Self> {
        ensure!(
            !key.is_empty() && !key.bytes().any(|byte| byte.is_ascii_whitespace()),
            "OPENAI_API_KEY is missing or invalid"
        );
        Self::new(Url::parse(OPENAI_BASE)?, key, false)
    }

    pub fn mock(mut base: Url) -> Result<Self> {
        ensure!(loopback_http(&base), "mock upstream must use HTTP loopback");
        ensure!(
            base.username().is_empty()
                && base.password().is_none()
                && base.query().is_none()
                && base.fragment().is_none()
                && matches!(base.path(), "/" | "/v1" | "/v1/"),
            "invalid mock upstream URL"
        );
        base.set_path("/v1/");
        Self::new(base, "local-mock-key", true)
    }

    fn new(base: Url, key: &str, mock: bool) -> Result<Self> {
        let client = Client::builder()
            .redirect(Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(12));
        let client = if mock { client.no_proxy() } else { client };
        Ok(Self {
            client: client.build()?,
            token_count: base.join("responses/input_tokens")?,
            responses: base.join("responses")?,
            key: key.to_owned(),
        })
    }

    pub async fn input_count(&self, payload: &Value) -> Option<i64> {
        #[derive(Serialize)]
        struct TokenCount<'a> {
            model: &'a Value,
            instructions: &'a Value,
            input: &'a Value,
            reasoning: &'a Value,
            text: &'a Value,
        }
        let response = self
            .client
            .post(self.token_count.clone())
            .bearer_auth(&self.key)
            .timeout(Duration::from_secs(30))
            .json(&TokenCount {
                model: &payload["model"],
                instructions: &payload["instructions"],
                input: &payload["input"],
                reasoning: &payload["reasoning"],
                text: &payload["text"],
            })
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let reply = read_json(response).await?;
        reply["input_tokens"].as_i64().filter(|count| *count >= 0)
    }

    pub async fn respond(&self, payload: &Value) -> reqwest::Result<Response> {
        self.client
            .post(self.responses.clone())
            .bearer_auth(&self.key)
            .timeout(Duration::from_secs(610))
            .json(payload)
            .send()
            .await
    }
}

pub fn loopback_http(url: &Url) -> bool {
    url.scheme() == "http"
        && match url.host() {
            Some(url::Host::Ipv4(ip)) => IpAddr::V4(ip).is_loopback(),
            Some(url::Host::Ipv6(ip)) => IpAddr::V6(ip).is_loopback(),
            Some(url::Host::Domain(host)) => host == "localhost",
            None => false,
        }
}

pub async fn read_json(mut response: Response) -> Option<Value> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > REPLY_LIMIT - body.len() {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).ok()
}

pub fn is_terminal(response: &Value) -> bool {
    matches!(
        response["status"].as_str(),
        Some("completed" | "failed" | "incomplete" | "cancelled")
    )
}

pub fn receipt_metadata(response: &Value) -> Option<Value> {
    let usage = response["usage"].as_object()?;
    let input_details = &response["usage"]["input_tokens_details"];
    let writes = &input_details["cache_write_tokens_details"];
    let count = |name: &str| usage.get(name).and_then(Value::as_u64);
    Some(json!({
        "model": response["model"].as_str().filter(|model| *model == crate::pricing::MODEL),
        "service_tier": response["service_tier"].as_str().filter(|tier| matches!(
            *tier, "default" | "fast" | "priority" | "ultrafast" | "scale" | "flex"
        )),
        "created_at": response["created_at"].as_u64(),
        "input_tokens": count("input_tokens"),
        "output_tokens": count("output_tokens"),
        "cached_tokens": input_details["cached_tokens"].as_u64(),
        "cache_write_tokens": input_details["cache_write_tokens"].as_u64(),
        "cache_write_30m_tokens": writes["ttl_30m_tokens"].as_u64(),
        "cache_write_12h_tokens": writes["ttl_12h_tokens"].as_u64(),
    }))
}

/// Scans the forwarded event stream for a complete, internally consistent terminal event.
#[derive(Default)]
pub struct ReceiptStream {
    line: Vec<u8>,
    event: Vec<u8>,
    data: Vec<u8>,
    previous_cr: bool,
    consumed_first_line: bool,
}

impl ReceiptStream {
    pub fn push(&mut self, chunk: &Bytes) -> Result<Option<Value>, ()> {
        for &byte in chunk {
            if self.previous_cr && byte == b'\n' {
                self.previous_cr = false;
                continue;
            }
            self.previous_cr = byte == b'\r';
            if byte == b'\n' || byte == b'\r' {
                if let Some(terminal) = self.end_line() {
                    return Ok(Some(terminal));
                }
            } else {
                if self.line.len() + self.data.len() + self.event.len() >= REPLY_LIMIT {
                    return Err(());
                }
                self.line.push(byte);
            }
        }
        Ok(None)
    }

    fn end_line(&mut self) -> Option<Value> {
        let line = self.line.as_slice();
        let line = if self.consumed_first_line {
            line
        } else {
            self.consumed_first_line = true;
            line.strip_prefix("\u{feff}".as_bytes()).unwrap_or(line)
        };
        if line.is_empty() {
            let result = self.dispatch();
            self.line.clear();
            self.event.clear();
            self.data.clear();
            return result;
        }
        let (name, value) = match line.iter().position(|&b| b == b':') {
            Some(index) => (&line[..index], &line[index + 1..]),
            None => (line, &[][..]),
        };
        let value = value.strip_prefix(b" ").unwrap_or(value);
        match name {
            b"event" => {
                self.event.clear();
                self.event.extend_from_slice(value);
            }
            b"data" => {
                self.data.extend_from_slice(value);
                self.data.push(b'\n');
            }
            _ => {}
        }
        self.line.clear();
        None
    }

    fn dispatch(&self) -> Option<Value> {
        let payload = self.data.strip_suffix(b"\n").unwrap_or(&self.data);
        if payload.is_empty() {
            return None;
        }
        // The browser may abandon a stream after a malformed event. A later valid
        // terminal receipt can still be accounted for without returning new output.
        let mut event: Value = serde_json::from_slice(payload).ok()?;
        let kind = event["type"].as_str()?;
        if !self.event.is_empty() && self.event != b"message" && self.event != kind.as_bytes() {
            return None;
        }
        if kind == "error" && event["response"]["status"] == "failed" {
            return Some(event["response"].take());
        }
        if let Some(status @ ("completed" | "failed" | "incomplete" | "cancelled")) =
            kind.strip_prefix("response.")
        {
            if event["response"]["status"] != status {
                return None;
            }
            return Some(event["response"].take());
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_only_terminal_events_across_crlf_and_byte_boundaries() {
        let wire = concat!(
            "\u{feff}event: response.in_progress\r\n",
            "data: {\"type\":\"response.in_progress\",\"response\":{\"status\":\"in_progress\",\"usage\":{\"input_tokens\":7}}}\r\n\r\n",
            "event: response.completed\r",
            "data: {\"type\":\"response.completed\",\r",
            "data: \"response\":{\"status\":\"completed\",\"usage\":{\"input_tokens\":13},\"note\":\"字\"}}\r\r"
        );
        let mut stream = ReceiptStream::default();
        for (index, byte) in wire.bytes().enumerate() {
            let terminal = stream.push(&Bytes::copy_from_slice(&[byte])).unwrap();
            if index < wire.len() - 1 {
                assert!(terminal.is_none());
            } else {
                assert_eq!(terminal.unwrap()["usage"]["input_tokens"], 13);
            }
        }
    }

    #[test]
    fn rejects_disagreement_between_event_and_status() {
        let mut stream = ReceiptStream::default();
        let invalid = Bytes::from_static(
            b"data: {\"type\":\"response.completed\",\"response\":{\"status\":\"in_progress\"}}\n\n",
        );
        assert!(stream.push(&invalid).unwrap().is_none());
        let valid = Bytes::from_static(
            b"data: {\"type\":\"response.failed\",\"response\":{\"status\":\"failed\"}}\n\n",
        );
        assert_eq!(stream.push(&valid).unwrap().unwrap()["status"], "failed");
    }
}
