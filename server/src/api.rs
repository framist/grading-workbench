use crate::{
    ledger::{Db, Decision, SESSION_SECONDS},
    pricing::{self, MAX_OUTPUT_TOKENS, MODEL},
    upstream::{self, ReceiptStream, Upstream},
};
use anyhow::{Result, ensure};
use axum::{
    Json, Router,
    body::{Body, Bytes, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use std::{
    convert::Infallible,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot};
use tokio_stream::{StreamExt, wrappers::ReceiverStream};
use url::Url;

const MAX_IMAGE_BYTES: usize = 24 * 1024 * 1024;
const MAX_REQUEST_BYTES: usize = 25 * 1024 * 1024;
const MAX_SITE_CONCURRENCY: usize = 8;

struct App {
    db: Db,
    upstream: Upstream,
    origin: HeaderValue,
    secure_cookie: bool,
    capacity: Arc<Semaphore>,
}

pub struct Drain(Arc<Semaphore>);

impl Drain {
    pub async fn wait(self) {
        // Axum has stopped accepting requests. Detached response tasks still own permits.
        let _ = self.0.acquire_many(MAX_SITE_CONCURRENCY as u32).await;
    }
}

pub fn router(db: Db, upstream: Upstream, origin: Url) -> Result<(Router, Drain)> {
    ensure!(
        (origin.scheme() == "https" || upstream::loopback_http(&origin))
            && origin.host().is_some()
            && origin.username().is_empty()
            && origin.password().is_none()
            && origin.path() == "/"
            && origin.query().is_none()
            && origin.fragment().is_none(),
        "origin must be an HTTPS origin or HTTP loopback"
    );
    let capacity = Arc::new(Semaphore::new(MAX_SITE_CONCURRENCY));
    let app = Arc::new(App {
        db,
        upstream,
        origin: HeaderValue::from_str(&origin.origin().ascii_serialization())?,
        secure_cookie: origin.scheme() == "https",
        capacity: capacity.clone(),
    });
    let router = Router::new()
        .route("/api/session", get(get_session).post(login).delete(logout))
        .route("/api/responses", post(post_responses))
        .layer(middleware::from_fn(private_response))
        .with_state(app);
    Ok((router, Drain(capacity)))
}

async fn private_response(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

#[derive(Clone, Copy)]
struct ApiError(StatusCode, &'static str);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": {"code": self.1}}))).into_response()
    }
}

const UNAUTHORIZED: ApiError = ApiError(StatusCode::UNAUTHORIZED, "login_required");
const INVALID_REQUEST: ApiError = ApiError(StatusCode::BAD_REQUEST, "invalid_request");
const BUSY: ApiError = ApiError(StatusCode::TOO_MANY_REQUESTS, "request_busy");
const UPSTREAM: ApiError = ApiError(StatusCode::BAD_GATEWAY, "upstream_unavailable");
const INTERNAL: ApiError = ApiError(StatusCode::INTERNAL_SERVER_ERROR, "server_error");

fn check_origin(app: &App, headers: &HeaderMap) -> Result<(), ApiError> {
    if headers.get(header::ORIGIN) != Some(&app.origin) {
        return Err(ApiError(StatusCode::FORBIDDEN, "invalid_origin"));
    }
    Ok(())
}

impl App {
    fn cookie_name(&self) -> &str {
        if self.secure_cookie {
            "__Host-grading-session"
        } else {
            "grading-dev-session"
        }
    }

    fn cookie(&self, token: &str, lifetime: i64) -> Result<HeaderValue, ApiError> {
        let secure = if self.secure_cookie { "; Secure" } else { "" };
        HeaderValue::from_str(&format!(
            "{}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age={lifetime}{secure}",
            self.cookie_name(),
            token,
        ))
        .map_err(|_| INTERNAL)
    }

    fn session_token<'a>(&self, headers: &'a HeaderMap) -> Option<&'a str> {
        headers
            .get_all(header::COOKIE)
            .iter()
            .filter_map(|header| header.to_str().ok())
            .flat_map(|cookies| cookies.split(';'))
            .filter_map(|cookie| cookie.trim().split_once('='))
            .find_map(|(name, value)| {
                (name == self.cookie_name() && identifier(value)).then_some(value)
            })
    }
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn request_id(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase()
            }
        })
}

async fn get_session(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let token = app.session_token(&headers).ok_or(UNAUTHORIZED)?;
    let account = app
        .db
        .session(token)
        .map_err(|_| INTERNAL)?
        .ok_or(UNAUTHORIZED)?;
    Ok(Json(account).into_response())
}

async fn login(State(app): State<Arc<App>>, request: Request) -> Result<Response, ApiError> {
    check_origin(&app, request.headers())?;
    let previous = app.session_token(request.headers()).map(str::to_owned);
    let data = read_payload(request, 1024).await?;
    let code = data["code"]
        .as_str()
        .map(str::trim)
        .filter(|value| identifier(value))
        .ok_or(ApiError(StatusCode::UNAUTHORIZED, "invalid_card"))?;
    let (token, account) = app
        .db
        .login(code)
        .map_err(|_| INTERNAL)?
        .ok_or(ApiError(StatusCode::UNAUTHORIZED, "invalid_card"))?;
    if let Some(previous) = previous {
        app.db.logout(&previous).map_err(|_| INTERNAL)?;
    }
    let mut response = Json(account).into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, app.cookie(&token, SESSION_SECONDS)?);
    Ok(response)
}

async fn logout(State(app): State<Arc<App>>, headers: HeaderMap) -> Result<Response, ApiError> {
    check_origin(&app, &headers)?;
    if let Some(token) = app.session_token(&headers) {
        app.db.logout(token).map_err(|_| INTERNAL)?;
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    response
        .headers_mut()
        .insert(header::SET_COOKIE, app.cookie("", 0)?);
    Ok(response)
}

async fn post_responses(
    State(app): State<Arc<App>>,
    request: Request,
) -> Result<Response, ApiError> {
    let headers = request.headers();
    check_origin(&app, headers)?;
    let token = app.session_token(headers).ok_or(UNAUTHORIZED)?.to_owned();
    let card = headers
        .get("x-card-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| identifier(value))
        .ok_or(UNAUTHORIZED)?
        .to_owned();
    let id = headers
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .filter(|value| request_id(value))
        .ok_or(INVALID_REQUEST)?
        .to_owned();
    let account = app
        .db
        .session(&token)
        .map_err(|_| INTERNAL)?
        .ok_or(UNAUTHORIZED)?;
    if account.card_id != card {
        return Err(UNAUTHORIZED);
    }
    let permit = app.capacity.clone().try_acquire_owned().map_err(|_| BUSY)?;
    let mut payload = read_payload(request, MAX_REQUEST_BYTES).await?;
    if !valid_payload(&payload) {
        return Err(INVALID_REQUEST);
    }
    payload["store"] = Value::Bool(false);
    check_decision(app.db.claim(&token, &card, &id).map_err(|_| INTERNAL)?)?;

    let (reply, receiver) = oneshot::channel();
    tokio::spawn(run_response(app, token, card, id, payload, reply, permit));
    receiver.await.map_err(|_| INTERNAL)
}

async fn run_response(
    app: Arc<App>,
    token: String,
    card: String,
    id: String,
    payload: Value,
    mut reply: oneshot::Sender<Response>,
    _permit: OwnedSemaphorePermit,
) {
    let count = tokio::select! {
        count = app.upstream.input_count(&payload) => count,
        _ = reply.closed() => {
            let _ = finish(&app, &card, &id, None).await;
            return;
        }
    };
    let tier = payload["service_tier"].as_str().unwrap_or_default();
    let max_cost = count.and_then(|count| pricing::reserve(count, tier, timestamp()));
    let reserved = max_cost.ok_or(UPSTREAM).and_then(|cost| {
        check_decision(
            app.db
                .reserve(&token, &card, &id, cost)
                .map_err(|_| INTERNAL)?,
        )
    });
    if let Err(reason) = reserved {
        let error = finish(&app, &card, &id, None).await.err().unwrap_or(reason);
        let _ = reply.send(error.into_response());
        return;
    }

    // Before dispatch a browser abort can release the hold. After dispatch the receipt
    // still belongs to the card and is read even if nothing is listening to the stream.
    if reply.is_closed() {
        let _ = finish(&app, &card, &id, None).await;
        return;
    }
    let response = app.upstream.respond(&payload).await;
    drop(payload);
    let next = match response {
        Ok(response) => response,
        Err(_) => {
            let error = finish(&app, &card, &id, None)
                .await
                .err()
                .unwrap_or(UPSTREAM);
            let _ = reply.send(error.into_response());
            return;
        }
    };
    let mime = next
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .map(str::trim);
    if next.status().is_success()
        && matches!(mime, Some(mime) if mime.eq_ignore_ascii_case("text/event-stream"))
    {
        stream_response(&app, &card, &id, next, reply).await;
        return;
    }
    let status = next.status();
    let json = upstream::read_json(next).await;
    let terminal = json
        .as_ref()
        .filter(|response| upstream::is_terminal(response));
    if let Err(err) = finish(&app, &card, &id, terminal).await {
        let _ = reply.send(err.into_response());
        return;
    }
    let response = if !status.is_success() {
        upstream_http_error(status, json.as_ref())
    } else if let Some(value) = json {
        Json(value).into_response()
    } else {
        UPSTREAM.into_response()
    };
    let _ = reply.send(response);
}

async fn stream_response(
    app: &App,
    card: &str,
    id: &str,
    mut upstream: reqwest::Response,
    reply: oneshot::Sender<Response>,
) {
    let (tx, rx) = mpsc::channel::<Bytes>(8);
    let mut response = Response::new(Body::from_stream(
        ReceiverStream::new(rx).map(Ok::<_, Infallible>),
    ));
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    response
        .headers_mut()
        .insert("x-accel-buffering", HeaderValue::from_static("no"));
    let mut sender = reply.send(response).is_ok().then_some(tx);
    let mut receipts = ReceiptStream::default();
    while let Ok(Some(chunk)) = upstream.chunk().await {
        match receipts.push(&chunk) {
            Ok(Some(receipt)) => {
                if finish(app, card, id, Some(&receipt)).await.is_ok() {
                    send_chunk(&mut sender, chunk).await;
                }
                return;
            }
            Ok(None) => send_chunk(&mut sender, chunk).await,
            Err(()) => break,
        }
    }
    let _ = finish(app, card, id, None).await;
}

async fn send_chunk(sender: &mut Option<mpsc::Sender<Bytes>>, chunk: Bytes) {
    if let Some(tx) = sender
        && tx
            .send_timeout(chunk, Duration::from_secs(3))
            .await
            .is_err()
    {
        *sender = None;
    }
}

async fn finish(app: &App, card: &str, id: &str, terminal: Option<&Value>) -> Result<(), ApiError> {
    let actual = terminal.and_then(pricing::actual);
    let usage = terminal.and_then(upstream::receipt_metadata);
    for delay in [0, 50, 200] {
        if delay > 0 {
            tokio::time::sleep(Duration::from_millis(delay)).await;
        }
        if app.db.finish(card, id, actual, usage.as_ref()).is_ok() {
            return Ok(());
        }
    }
    eprintln!("failed to finalize request {id}");
    Err(INTERNAL)
}

fn check_decision(decision: Decision) -> Result<(), ApiError> {
    match decision {
        Decision::Accepted => Ok(()),
        Decision::Unauthorized => Err(UNAUTHORIZED),
        Decision::Duplicate => Err(ApiError(StatusCode::CONFLICT, "duplicate_request")),
        Decision::Insufficient => Err(ApiError(
            StatusCode::PAYMENT_REQUIRED,
            "insufficient_balance",
        )),
        Decision::Busy => Err(BUSY),
    }
}

fn upstream_http_error(status: StatusCode, body: Option<&Value>) -> Response {
    if status.is_redirection() || status == StatusCode::UNAUTHORIZED {
        return UPSTREAM.into_response();
    }
    let param = body
        .and_then(|value| value["error"]["param"].as_str())
        .filter(|param| {
            matches!(
                *param,
                "service_tier" | "stream" | "reasoning.effort" | "reasoning"
            )
        });
    (status, Json(json!({"error": {"param": param}}))).into_response()
}

async fn read_payload(request: Request, limit: usize) -> Result<Value, ApiError> {
    let is_json = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("application/json"));
    if !is_json {
        return Err(INVALID_REQUEST);
    }
    let body = tokio::time::timeout(
        Duration::from_secs(20),
        to_bytes(request.into_body(), limit),
    )
    .await
    .map_err(|_| ApiError(StatusCode::REQUEST_TIMEOUT, "invalid_request"))?
    .map_err(|_| ApiError(StatusCode::PAYLOAD_TOO_LARGE, "invalid_request"))?;
    serde_json::from_slice(&body).map_err(|_| INVALID_REQUEST)
}

fn allowed_fields(value: &Value, fields: &[&str]) -> bool {
    value
        .as_object()
        .is_some_and(|object| object.keys().all(|key| fields.contains(&key.as_str())))
}

fn valid_payload(value: &Value) -> bool {
    if !allowed_fields(
        value,
        &[
            "model",
            "store",
            "stream",
            "service_tier",
            "reasoning",
            "max_output_tokens",
            "instructions",
            "input",
            "text",
        ],
    ) || value["model"] != MODEL
        || value["max_output_tokens"].as_i64() != Some(MAX_OUTPUT_TOKENS)
        || !matches!(
            value["service_tier"].as_str(),
            Some("default" | "fast" | "ultrafast")
        )
        || value
            .get("stream")
            .is_some_and(|stream| !stream.is_boolean())
        || value.get("store").is_some_and(|store| !store.is_boolean())
    {
        return false;
    }
    let reasoning = &value["reasoning"];
    if !allowed_fields(reasoning, &["effort"])
        || !matches!(
            reasoning["effort"].as_str(),
            Some("low" | "medium" | "high" | "xhigh" | "max")
        )
        || !bounded_text(&value["instructions"], 64 * 1024)
    {
        return false;
    }
    let format = &value["text"]["format"];
    if !allowed_fields(&value["text"], &["format"])
        || !allowed_fields(format, &["type", "name", "strict", "schema"])
        || format["type"] != "json_schema"
        || format["strict"] != true
        || format["schema"]["type"] != "object"
        || !serde_json::to_vec(&format["schema"]).is_ok_and(|schema| schema.len() <= 128 * 1024)
    {
        return false;
    }
    let image_required = match format["name"].as_str() {
        Some("essay_review" | "essay_feedback" | "annotation_revision") => Some(true),
        Some("task_draft") => Some(false),
        Some("batch_template_draft" | "batch_task_only") => None,
        _ => return false,
    };
    let Some([input]) = value["input"].as_array().map(Vec::as_slice) else {
        return false;
    };
    if !allowed_fields(input, &["role", "content"]) || input["role"] != "user" {
        return false;
    }
    let Some([text, image @ ..]) = input["content"].as_array().map(Vec::as_slice) else {
        return false;
    };
    if !allowed_fields(text, &["type", "text"])
        || text["type"] != "input_text"
        || !bounded_text(&text["text"], 256 * 1024)
    {
        return false;
    }
    match image {
        [] => image_required != Some(true),
        [image] => image_required != Some(false) && valid_image(image),
        _ => false,
    }
}

fn bounded_text(value: &Value, max: usize) -> bool {
    value
        .as_str()
        .is_some_and(|value| !value.is_empty() && value.len() <= max)
}

fn valid_image(value: &Value) -> bool {
    if !allowed_fields(value, &["type", "image_url", "detail"])
        || value["type"] != "input_image"
        || value["detail"] != "high"
    {
        return false;
    }
    let Some(url) = value["image_url"]
        .as_str()
        .filter(|url| url.len() <= MAX_IMAGE_BYTES)
    else {
        return false;
    };
    let Some(image) = url.strip_prefix("data:image/jpeg;base64,") else {
        return false;
    };
    let data = image.trim_end_matches('=');
    !data.is_empty()
        && image.len() - data.len() <= 2
        && data
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
}

fn timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs() as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_workbench_inputs_can_be_forwarded() {
        let mut request = json!({
            "model": MODEL, "service_tier": "default", "reasoning": {"effort": "medium"},
            "max_output_tokens": MAX_OUTPUT_TOKENS, "store": false,
            "instructions": "review", "input": [{"role":"user", "content":[
                {"type":"input_text","text":"material"},
                {"type":"input_image","image_url":"data:image/jpeg;base64,AA==","detail":"high"}
            ]}], "text":{"format":{"type":"json_schema","strict":true,"name":"essay_review","schema":{"type":"object"}}}
        });
        assert!(valid_payload(&request));
        request["tools"] = json!([{"type":"web_search"}]);
        assert!(!valid_payload(&request));
        request.as_object_mut().unwrap().remove("tools");
        request["input"][0]["content"][1]["image_url"] =
            json!("https://example.invalid/student.jpg");
        assert!(!valid_payload(&request));
        request["input"][0]["content"].as_array_mut().unwrap().pop();
        assert!(!valid_payload(&request));
        request["text"]["format"]["name"] = json!("batch_template_draft");
        assert!(valid_payload(&request));
    }
}
