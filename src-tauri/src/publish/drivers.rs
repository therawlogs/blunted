//! Direct publish drivers (Ghost, X, Webhook, Local CLI Pipe) dispatched without trait objects.
use crate::publish::crypto::{
    base64_encode, base64url_encode, constant_time_eq, generate_nonce_hex, hex_decode, hex_encode,
    hmac_sha1, hmac_sha256, percent_encode_rfc3986, sha256_file,
};
use crate::publish::policy::{parse_and_validate_url, resolve_and_pin};
use crate::publish::store::{RedactedSecret, SecretStore};
use crate::publish::transport::{HttpRequest, HttpTransport};
use crate::publish::{
    ChunkReceipt, ConnectorConfig, DryRunHttpStep, DryRunPreview, PublishError, PublishPayload,
    PublishReceipt, ResumeThreadContext, TestResult,
};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const CLI_MAX_STDOUT: usize = 1024 * 1024;
const CLI_MAX_STDERR: usize = 64 * 1024;
const CLI_DEFAULT_TIMEOUT_MS: u64 = 60_000;

fn check_status(label: &str, status: u16, body: &str, conflict_409: bool) -> Result<(), PublishError> {
    if (200..300).contains(&status) {
        return Ok(());
    }
    let code = match status {
        401 | 403 => "Unauthorized",
        409 if conflict_409 => "Conflict",
        429 => "RateLimited",
        _ => "RemoteError",
    };
    Err(PublishError::new(code, format!("{label} returned HTTP {status}"))
        .with_detail(body.chars().take(500).collect::<String>()))
}

fn unix_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn new_receipt(cfg: &ConnectorConfig, payload: &PublishPayload, platform_id: impl Into<String>, status: impl Into<String>) -> PublishReceipt {
    PublishReceipt::new(format!("rcpt-{}", generate_nonce_hex()), cfg, payload, platform_id, status)
}

fn header_unsafe(s: &str) -> bool {
    s.eq_ignore_ascii_case("host") || s.chars().any(char::is_control)
}

pub fn run_test(cfg: &ConnectorConfig, secrets: &dyn SecretStore, transport: &dyn HttpTransport) -> Result<TestResult, PublishError> {
    if !cfg.enabled {
        return Err(PublishError::new("Disabled", "Connector is disabled"));
    }
    match cfg.kind.as_str() {
        "ghost" => ghost_test(cfg, secrets, transport),
        "x" => x_test(cfg, secrets, transport),
        "webhook" => webhook_test(cfg, secrets, transport),
        "cli" => Ok(TestResult { ok: true, message: format!("SHA-256 verified for {}.", verify_cli_binary(cfg)?), account_label: None }),
        other => Err(PublishError::new("UnsupportedConnector", format!("Unsupported connector kind: {other}"))),
    }
}

pub fn run_dry_run(cfg: &ConnectorConfig, payload: &PublishPayload) -> Result<DryRunPreview, PublishError> {
    match cfg.kind.as_str() {
        "ghost" => ghost_dry_run(cfg, payload),
        "x" => x_dry_run(cfg, payload),
        "webhook" => webhook_dry_run(cfg, payload),
        "cli" => cli_dry_run(cfg, payload),
        other => Err(PublishError::new("UnsupportedConnector", format!("Unsupported connector kind: {other}"))),
    }
}

pub fn run_publish(
    cfg: &ConnectorConfig,
    payload: &PublishPayload,
    secrets: &dyn SecretStore,
    transport: &dyn HttpTransport,
    resume: Option<&ResumeThreadContext>,
    on_chunk: &mut dyn FnMut(&ChunkReceipt),
) -> Result<PublishReceipt, PublishError> {
    if !cfg.enabled {
        return Err(PublishError::new("Disabled", "Connector is disabled"));
    }
    match cfg.kind.as_str() {
        "ghost" => ghost_publish(cfg, payload, secrets, transport),
        "x" => x_publish(cfg, payload, secrets, transport, resume, on_chunk),
        "webhook" => webhook_publish(cfg, payload, secrets, transport),
        "cli" => cli_publish(cfg, payload),
        other => Err(PublishError::new("UnsupportedConnector", format!("Unsupported connector kind: {other}"))),
    }
}

// --- Ghost Admin API v5/v6 ---

fn sign_ghost_jwt(admin_key: &str) -> Result<String, PublishError> {
    let (kid, secret_hex) = admin_key
        .trim()
        .split_once(':')
        .ok_or_else(|| PublishError::new("InvalidSecret", "Ghost Admin API key must be in <id>:<hex_secret> format"))?;
    if kid.trim().is_empty() {
        return Err(PublishError::new("InvalidSecret", "Ghost Admin API key ID is empty"));
    }
    let raw_secret = hex_decode(secret_hex)
        .map_err(|_| PublishError::new("InvalidSecret", "Ghost Admin API secret is not valid hexadecimal"))?;
    let iat = unix_secs();
    let header = serde_json::to_vec(&json!({ "alg": "HS256", "typ": "JWT", "kid": kid.trim() }))
        .map_err(|e| PublishError::new("Internal", e.to_string()))?;
    let claims = serde_json::to_vec(&json!({ "iat": iat, "exp": iat + 300, "aud": "/admin/" }))
        .map_err(|e| PublishError::new("Internal", e.to_string()))?;
    let signing_input = format!("{}.{}", base64url_encode(&header), base64url_encode(&claims));
    let sig = hmac_sha256(&raw_secret, signing_input.as_bytes());
    Ok(format!("{signing_input}.{}", base64url_encode(&sig)))
}

fn ghost_base(cfg: &ConnectorConfig) -> Result<String, PublishError> {
    let base = cfg.base_url.as_deref().unwrap_or("").trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(PublishError::new("InvalidConfig", "Ghost site URL is required"));
    }
    Ok(base.to_string())
}

fn ghost_headers(jwt: &str) -> BTreeMap<String, String> {
    BTreeMap::from([
        ("Authorization".into(), format!("Ghost {jwt}")),
        ("Accept-Version".into(), "v5.0".into()),
        ("Content-Type".into(), "application/json".into()),
    ])
}

fn ghost_resource(target_id: &str) -> &'static str {
    if target_id == "ghost:page" { "pages" } else { "posts" }
}

fn ghost_jwt_from(cfg: &ConnectorConfig, secrets: &dyn SecretStore) -> Result<String, PublishError> {
    let map = secrets.get_map(&cfg.id).map_err(|e| PublishError::new("KeychainError", e))?;
    let key = map
        .get("adminApiKey")
        .filter(|v| !v.is_empty())
        .ok_or_else(|| PublishError::new("MissingSecret", "Ghost Admin API key is not saved in OS Keychain"))?;
    sign_ghost_jwt(key.expose())
}

fn build_ghost_body(payload: &PublishPayload, is_update: bool, updated_at: Option<&str>) -> Value {
    let status = if payload.mode == "publish" { "published" } else { "draft" };
    let m = &payload.metadata;
    let mut obj = serde_json::Map::new();
    obj.insert("title".into(), json!(payload.title));
    obj.insert("html".into(), json!(payload.html));
    obj.insert("status".into(), json!(status));
    for (k, v) in [
        ("slug", &m.slug),
        ("custom_excerpt", &m.excerpt),
        ("canonical_url", &m.canonical_url),
        ("meta_title", &m.meta_title),
        ("meta_description", &m.meta_description),
        ("feature_image", &m.feature_image),
        ("feature_image_alt", &m.feature_image_alt),
        ("feature_image_caption", &m.feature_image_caption),
        ("visibility", &m.visibility),
    ] {
        if !v.is_empty() {
            obj.insert(k.into(), json!(v));
        }
    }
    if !m.tags.is_empty() {
        obj.insert("tags".into(), Value::Array(m.tags.iter().map(|t| json!({ "name": t })).collect()));
    }
    if !payload.author.ghost_author_email.trim().is_empty() {
        obj.insert("authors".into(), json!([{ "email": payload.author.ghost_author_email.trim() }]));
    }
    if is_update {
        if let Some(ts) = updated_at {
            obj.insert("updated_at".into(), json!(ts));
        }
    }
    json!({ ghost_resource(&payload.target_id): [Value::Object(obj)] })
}

fn ghost_test(cfg: &ConnectorConfig, secrets: &dyn SecretStore, transport: &dyn HttpTransport) -> Result<TestResult, PublishError> {
    let validated = parse_and_validate_url(&format!("{}/ghost/api/admin/site/", ghost_base(cfg)?), &cfg.allowed_hosts, cfg.allow_localhost)?;
    let addrs = resolve_and_pin(&validated, cfg.allow_localhost)?;
    let jwt = ghost_jwt_from(cfg, secrets)?;
    let resp = transport.send(&HttpRequest { method: "GET".into(), url: validated.raw, headers: ghost_headers(&jwt), body: None }, &addrs)?;
    check_status("Ghost API", resp.status, &resp.body, true)?;
    let title = serde_json::from_str::<Value>(&resp.body)
        .ok()
        .and_then(|v| v.get("site").and_then(|s| s.get("title")).and_then(Value::as_str).map(str::to_string));
    Ok(TestResult {
        ok: true,
        message: format!("Connected to Ghost site{}.", title.as_deref().map(|t| format!(" “{t}”")).unwrap_or_default()),
        account_label: title,
    })
}

fn ghost_dry_run(cfg: &ConnectorConfig, payload: &PublishPayload) -> Result<DryRunPreview, PublishError> {
    let base = ghost_base(cfg)?;
    let res = ghost_resource(&payload.target_id);
    let is_update = payload.update.is_some();
    let url = match payload.update {
        Some(ref upd) => format!("{base}/ghost/api/admin/{res}/{}/?source=html", upd.external_id),
        None => format!("{base}/ghost/api/admin/{res}/?source=html"),
    };
    let _ = parse_and_validate_url(&url, &cfg.allowed_hosts, cfg.allow_localhost)?;
    let body = build_ghost_body(payload, is_update, payload.update.as_ref().and_then(|u| u.revision_token.as_deref()));
    Ok(DryRunPreview {
        connector_id: cfg.id.clone(),
        connector_name: cfg.name.clone(),
        kind: "ghost".into(),
        steps: vec![DryRunHttpStep {
            method: if is_update { "PUT" } else { "POST" }.into(),
            url,
            headers: ghost_headers("[REDACTED — OS KEYCHAIN]"),
            body_preview: serde_json::to_string_pretty(&body).unwrap_or_default(),
        }],
        summary: format!(
            "{} Ghost {} as {}.",
            if is_update { "Update" } else { "Create" },
            res.trim_end_matches('s'),
            if payload.mode == "publish" { "published" } else { "draft" }
        ),
    })
}

fn ghost_publish(cfg: &ConnectorConfig, payload: &PublishPayload, secrets: &dyn SecretStore, transport: &dyn HttpTransport) -> Result<PublishReceipt, PublishError> {
    let base = ghost_base(cfg)?;
    let res = ghost_resource(&payload.target_id);
    let jwt = ghost_jwt_from(cfg, secrets)?;
    let (method, url_str, revision_token) = if let Some(ref upd) = payload.update {
        let validated_get = parse_and_validate_url(&format!("{base}/ghost/api/admin/{res}/{}/", upd.external_id), &cfg.allowed_hosts, cfg.allow_localhost)?;
        let addrs = resolve_and_pin(&validated_get, cfg.allow_localhost)?;
        let get_resp = transport.send(&HttpRequest { method: "GET".into(), url: validated_get.raw, headers: ghost_headers(&jwt), body: None }, &addrs)?;
        check_status("Ghost API", get_resp.status, &get_resp.body, true)?;
        let remote_updated = serde_json::from_str::<Value>(&get_resp.body)
            .ok()
            .and_then(|v| v.get(res)?.as_array()?.first()?.get("updated_at")?.as_str().map(str::to_string));
        if let (Some(expected), Some(actual)) = (&upd.revision_token, &remote_updated) {
            if expected != actual && !upd.overwrite_conflict {
                return Err(PublishError::new("Conflict", "This Ghost post was modified remotely since Blunted last published it. Enable overwrite to replace it.")
                    .with_detail(format!("expected={expected}, remote={actual}")));
            }
        }
        ("PUT", format!("{base}/ghost/api/admin/{res}/{}/?source=html", upd.external_id), remote_updated)
    } else {
        ("POST", format!("{base}/ghost/api/admin/{res}/?source=html"), None)
    };
    let validated = parse_and_validate_url(&url_str, &cfg.allowed_hosts, cfg.allow_localhost)?;
    let addrs = resolve_and_pin(&validated, cfg.allow_localhost)?;
    let body_val = build_ghost_body(payload, method == "PUT", revision_token.as_deref());
    let resp = transport.send(
        &HttpRequest { method: method.into(), url: validated.raw, headers: ghost_headers(&jwt), body: Some(serde_json::to_string(&body_val).unwrap_or_default()) },
        &addrs,
    )?;
    check_status("Ghost API", resp.status, &resp.body, true)?;
    let parsed: Value = serde_json::from_str(&resp.body).unwrap_or(Value::Null);
    let item = parsed.get(res).and_then(Value::as_array).and_then(|a| a.first());
    let mut rcpt = new_receipt(cfg, payload, "ghost", if payload.mode == "publish" { "published" } else { "draft" });
    rcpt.external_id = item.and_then(|p| p.get("id")).and_then(Value::as_str).map(str::to_string);
    rcpt.external_url = item.and_then(|p| p.get("url")).and_then(Value::as_str).map(str::to_string);
    rcpt.revision_token = item.and_then(|p| p.get("updated_at")).and_then(Value::as_str).map(str::to_string);
    Ok(rcpt)
}

// --- X API v2 (OAuth 1.0a HMAC-SHA1) ---

struct XOAuthCreds {
    api_key: String,
    api_secret: RedactedSecret,
    access_token: String,
    access_token_secret: RedactedSecret,
}

fn load_x_creds(cfg: &ConnectorConfig, secrets: &dyn SecretStore) -> Result<XOAuthCreds, PublishError> {
    let map = secrets.get_map(&cfg.id).map_err(|e| PublishError::new("KeychainError", e))?;
    let req_slot = |slot: &str| -> Result<String, PublishError> {
        map.get(slot)
            .filter(|s| !s.is_empty())
            .map(|s| s.expose().trim().to_string())
            .ok_or_else(|| PublishError::new("MissingSecret", format!("Missing X credential slot '{slot}' in OS Keychain")))
    };
    Ok(XOAuthCreds {
        api_key: req_slot("apiKey")?,
        api_secret: RedactedSecret::new(req_slot("apiSecret")?),
        access_token: req_slot("accessToken")?,
        access_token_secret: RedactedSecret::new(req_slot("accessTokenSecret")?),
    })
}

fn oauth1_header(method: &str, base_url_no_query: &str, creds: &XOAuthCreds) -> String {
    let ts = unix_secs().to_string();
    let nonce = generate_nonce_hex();
    let params = [
        ("oauth_consumer_key", creds.api_key.as_str()),
        ("oauth_nonce", nonce.as_str()),
        ("oauth_signature_method", "HMAC-SHA1"),
        ("oauth_timestamp", ts.as_str()),
        ("oauth_token", creds.access_token.as_str()),
        ("oauth_version", "1.0"),
    ];
    let param_str = params.iter().map(|(k, v)| format!("{}={}", percent_encode_rfc3986(k), percent_encode_rfc3986(v))).collect::<Vec<_>>().join("&");
    let base_string = format!("{}&{}&{}", percent_encode_rfc3986(&method.to_ascii_uppercase()), percent_encode_rfc3986(base_url_no_query), percent_encode_rfc3986(&param_str));
    let signing_key = format!("{}&{}", percent_encode_rfc3986(creds.api_secret.expose()), percent_encode_rfc3986(creds.access_token_secret.expose()));
    let sig = base64_encode(&hmac_sha1(signing_key.as_bytes(), base_string.as_bytes()));
    format!(
        "OAuth oauth_consumer_key=\"{}\", oauth_nonce=\"{}\", oauth_signature=\"{}\", oauth_signature_method=\"HMAC-SHA1\", oauth_timestamp=\"{}\", oauth_token=\"{}\", oauth_version=\"1.0\"",
        percent_encode_rfc3986(&creds.api_key),
        percent_encode_rfc3986(&nonce),
        percent_encode_rfc3986(&sig),
        percent_encode_rfc3986(&ts),
        percent_encode_rfc3986(&creds.access_token)
    )
}

fn x_base(cfg: &ConnectorConfig) -> String {
    cfg.base_url.as_deref().unwrap_or("https://api.x.com").trim().trim_end_matches('/').to_string()
}

fn x_posts(payload: &PublishPayload) -> Vec<String> {
    if payload.parts.is_empty() { vec![payload.plain_text.clone()] } else { payload.parts.iter().map(|p| p.text.clone()).collect() }
}

fn reject_x_draft(payload: &PublishPayload) -> Result<(), PublishError> {
    if payload.mode == "draft" {
        return Err(PublishError::new("UnsupportedMode", "X API v2 does not support server-side drafts. Choose live publish explicitly."));
    }
    Ok(())
}

fn fail_x_chunk(
    err: PublishError,
    cfg: &ConnectorConfig,
    payload: &PublishPayload,
    receipt_id: String,
    idx: usize,
    total: usize,
    chunks: &mut Vec<ChunkReceipt>,
    prefix: &str,
    on_chunk: &mut dyn FnMut(&ChunkReceipt),
) -> PublishError {
    let fail = ChunkReceipt { index: idx, status: "failed".into(), external_id: None, external_url: None, error: Some(err.message.clone()) };
    on_chunk(&fail);
    chunks.push(fail);
    if chunks.iter().any(|c| c.status == "published") {
        let first = chunks.iter().find(|c| c.external_id.is_some());
        let mut partial = PublishReceipt::new(receipt_id, cfg, payload, "x", "partial");
        partial.external_id = first.and_then(|c| c.external_id.clone());
        partial.external_url = first.and_then(|c| c.external_url.clone());
        partial.error = Some(err.message.clone());
        partial.chunks = std::mem::take(chunks);
        return PublishError::new("PartialThreadFailure", format!("{prefix} {}/{total}. You can resume.", idx + 1))
            .with_detail(err.message)
            .partial(partial);
    }
    err
}

fn x_test(cfg: &ConnectorConfig, secrets: &dyn SecretStore, transport: &dyn HttpTransport) -> Result<TestResult, PublishError> {
    let creds = load_x_creds(cfg, secrets)?;
    let validated = parse_and_validate_url(&format!("{}/2/users/me", x_base(cfg)), &cfg.allowed_hosts, cfg.allow_localhost)?;
    let addrs = resolve_and_pin(&validated, cfg.allow_localhost)?;
    let headers = BTreeMap::from([("Authorization".into(), oauth1_header("GET", &validated.raw, &creds))]);
    let resp = transport.send(&HttpRequest { method: "GET".into(), url: validated.raw, headers, body: None }, &addrs)?;
    check_status("X API", resp.status, &resp.body, false)?;
    let username = serde_json::from_str::<Value>(&resp.body)
        .ok()
        .and_then(|v| v.get("data")?.get("username")?.as_str().map(|u| format!("@{u}")));
    Ok(TestResult {
        ok: true,
        message: format!("Connected to X account{}.", username.as_deref().map(|u| format!(" {u}")).unwrap_or_default()),
        account_label: username,
    })
}

fn x_dry_run(cfg: &ConnectorConfig, payload: &PublishPayload) -> Result<DryRunPreview, PublishError> {
    reject_x_draft(payload)?;
    let url_str = format!("{}/2/tweets", x_base(cfg));
    let _ = parse_and_validate_url(&url_str, &cfg.allowed_hosts, cfg.allow_localhost)?;
    let posts = x_posts(payload);
    let steps = posts
        .iter()
        .enumerate()
        .map(|(i, text)| {
            let body = if i == 0 { json!({ "text": text }) } else { json!({ "text": text, "reply": { "in_reply_to_tweet_id": format!("<tweet_{i}_id>") } }) };
            DryRunHttpStep {
                method: "POST".into(),
                url: url_str.clone(),
                headers: BTreeMap::from([
                    ("Authorization".into(), "OAuth [REDACTED — OS KEYCHAIN]".into()),
                    ("Content-Type".into(), "application/json".into()),
                ]),
                body_preview: serde_json::to_string_pretty(&body).unwrap_or_default(),
            }
        })
        .collect();
    Ok(DryRunPreview {
        connector_id: cfg.id.clone(),
        connector_name: cfg.name.clone(),
        kind: "x".into(),
        steps,
        summary: format!("Publish {} live post{} on X.", posts.len(), if posts.len() == 1 { "" } else { "s" }),
    })
}

fn x_publish(
    cfg: &ConnectorConfig,
    payload: &PublishPayload,
    secrets: &dyn SecretStore,
    transport: &dyn HttpTransport,
    resume: Option<&ResumeThreadContext>,
    on_chunk: &mut dyn FnMut(&ChunkReceipt),
) -> Result<PublishReceipt, PublishError> {
    reject_x_draft(payload)?;
    let creds = load_x_creds(cfg, secrets)?;
    let validated = parse_and_validate_url(&format!("{}/2/tweets", x_base(cfg)), &cfg.allowed_hosts, cfg.allow_localhost)?;
    let addrs = resolve_and_pin(&validated, cfg.allow_localhost)?;
    let posts = x_posts(payload);
    let receipt_id = resume.map(|r| r.receipt_id.clone()).unwrap_or_else(|| format!("rcpt-{}", generate_nonce_hex()));
    let mut chunks = resume.map(|r| r.existing_chunks.clone()).unwrap_or_default();
    let start_idx = resume.map(|r| r.resume_from_index).unwrap_or(0);
    let mut parent_id = resume.map(|r| r.resume_parent_id.clone());

    for (idx, text) in posts.iter().enumerate().skip(start_idx) {
        let body_json = match parent_id {
            Some(ref reply_to) => json!({ "text": text, "reply": { "in_reply_to_tweet_id": reply_to } }),
            None => json!({ "text": text }),
        };
        let headers = BTreeMap::from([
            ("Authorization".into(), oauth1_header("POST", &validated.raw, &creds)),
            ("Content-Type".into(), "application/json".into()),
        ]);
        let req = HttpRequest { method: "POST".into(), url: validated.raw.clone(), headers, body: Some(serde_json::to_string(&body_json).unwrap_or_default()) };
        match transport.send(&req, &addrs) {
            Ok(resp) if (200..300).contains(&resp.status) => {
                let id = serde_json::from_str::<Value>(&resp.body)
                    .ok()
                    .and_then(|v| v.get("data")?.get("id")?.as_str().map(str::to_string))
                    .ok_or_else(|| PublishError::new("RemoteError", "X API response missing tweet ID"))?;
                parent_id = Some(id.clone());
                let chunk = ChunkReceipt { index: idx, status: "published".into(), external_url: Some(format!("https://x.com/i/web/status/{id}")), external_id: Some(id), error: None };
                on_chunk(&chunk);
                chunks.push(chunk);
            }
            Ok(resp) => {
                let err = check_status("X API", resp.status, &resp.body, false).unwrap_err();
                return Err(fail_x_chunk(err, cfg, payload, receipt_id, idx, posts.len(), &mut chunks, "Stopped at post", on_chunk));
            }
            Err(err) => {
                return Err(fail_x_chunk(err, cfg, payload, receipt_id, idx, posts.len(), &mut chunks, "Network error at post", on_chunk));
            }
        }
    }
    let first = chunks.iter().find(|c| c.external_id.is_some());
    let mut rcpt = PublishReceipt::new(receipt_id, cfg, payload, "x", "published");
    rcpt.external_id = first.and_then(|c| c.external_id.clone());
    rcpt.external_url = first.and_then(|c| c.external_url.clone());
    rcpt.chunks = chunks;
    Ok(rcpt)
}

// --- Generic HTTPS Webhook ---

fn webhook_url(cfg: &ConnectorConfig) -> Result<String, PublishError> {
    let url = cfg.base_url.as_deref().unwrap_or("").trim();
    if url.is_empty() {
        return Err(PublishError::new("InvalidConfig", "Webhook URL is required"));
    }
    Ok(url.to_string())
}

fn webhook_headers(cfg: &ConnectorConfig, body_bytes: &[u8], secrets: Option<&dyn SecretStore>) -> Result<BTreeMap<String, String>, PublishError> {
    let mut headers = BTreeMap::new();
    for (k, v) in &cfg.webhook_headers {
        if header_unsafe(k) || v.chars().any(char::is_control) {
            return Err(PublishError::new("PolicyBlocked", "Invalid custom header name or value"));
        }
        headers.insert(k.clone(), v.clone());
    }
    headers.insert("Content-Type".into(), "application/json".into());
    let mode = cfg.webhook_auth_mode.as_deref().unwrap_or("none");
    if mode == "none" {
        return Ok(headers);
    }
    let Some(store) = secrets else {
        match mode {
            "bearer" => { headers.insert("Authorization".into(), "Bearer [REDACTED — OS KEYCHAIN]".into()); }
            "api_key_header" => { headers.insert(cfg.webhook_header_name.as_deref().unwrap_or("X-API-Key").into(), "[REDACTED — OS KEYCHAIN]".into()); }
            "hmac_sha256_header" => {
                headers.insert("X-Blunted-Timestamp".into(), "<unix_ts>".into());
                headers.insert("X-Blunted-Signature-256".into(), "sha256=[REDACTED — OS KEYCHAIN]".into());
            }
            other => return Err(PublishError::new("InvalidConfig", format!("Unsupported webhook auth mode: {other}"))),
        }
        return Ok(headers);
    };
    let map = store.get_map(&cfg.id).map_err(|e| PublishError::new("KeychainError", e))?;
    let secret = map
        .get("token")
        .or_else(|| map.get("secret"))
        .filter(|v| !v.is_empty())
        .ok_or_else(|| PublishError::new("MissingSecret", "Webhook secret is not saved in OS Keychain"))?;
    match mode {
        "bearer" => { headers.insert("Authorization".into(), format!("Bearer {}", secret.expose())); }
        "api_key_header" => {
            let hname = cfg.webhook_header_name.as_deref().unwrap_or("X-API-Key").trim();
            if header_unsafe(hname) {
                return Err(PublishError::new("PolicyBlocked", "Invalid webhook auth header name"));
            }
            headers.insert(hname.into(), secret.expose().into());
        }
        "hmac_sha256_header" => {
            let ts = unix_secs().to_string();
            let mut msg = Vec::with_capacity(ts.len() + 1 + body_bytes.len());
            msg.extend_from_slice(ts.as_bytes());
            msg.push(b'.');
            msg.extend_from_slice(body_bytes);
            headers.insert("X-Blunted-Timestamp".into(), ts);
            headers.insert("X-Blunted-Signature-256".into(), format!("sha256={}", hex_encode(&hmac_sha256(secret.expose().as_bytes(), &msg))));
        }
        other => return Err(PublishError::new("InvalidConfig", format!("Unsupported webhook auth mode: {other}"))),
    }
    Ok(headers)
}

fn extract_dotted<'a>(val: &'a Value, path: &str) -> Option<&'a str> {
    let mut cur = val;
    for seg in path.split('.') {
        if seg.is_empty() { return None; }
        cur = seg.parse::<usize>().ok().map_or_else(|| cur.get(seg), |idx| cur.as_array()?.get(idx))?;
    }
    cur.as_str()
}

fn webhook_test(cfg: &ConnectorConfig, secrets: &dyn SecretStore, transport: &dyn HttpTransport) -> Result<TestResult, PublishError> {
    let validated = parse_and_validate_url(&webhook_url(cfg)?, &cfg.allowed_hosts, cfg.allow_localhost)?;
    let addrs = resolve_and_pin(&validated, cfg.allow_localhost)?;
    let body = r#"{"event":"blunted.test","schemaVersion":1}"#.to_string();
    let headers = webhook_headers(cfg, body.as_bytes(), Some(secrets))?;
    let resp = transport.send(&HttpRequest { method: "POST".into(), url: validated.raw, headers, body: Some(body) }, &addrs)?;
    check_status("Webhook", resp.status, &resp.body, false)?;
    Ok(TestResult { ok: true, message: format!("Webhook accepted test ping (HTTP {}).", resp.status), account_label: None })
}

fn webhook_dry_run(cfg: &ConnectorConfig, payload: &PublishPayload) -> Result<DryRunPreview, PublishError> {
    let url = webhook_url(cfg)?;
    let _ = parse_and_validate_url(&url, &cfg.allowed_hosts, cfg.allow_localhost)?;
    let body_str = serde_json::to_string_pretty(payload).unwrap_or_default();
    let headers = webhook_headers(cfg, body_str.as_bytes(), None)?;
    Ok(DryRunPreview {
        connector_id: cfg.id.clone(),
        connector_name: cfg.name.clone(),
        kind: "webhook".into(),
        steps: vec![DryRunHttpStep { method: "POST".into(), url, headers, body_preview: body_str }],
        summary: format!("POST PublishPayloadV1 JSON to {}.", cfg.name),
    })
}

fn webhook_publish(cfg: &ConnectorConfig, payload: &PublishPayload, secrets: &dyn SecretStore, transport: &dyn HttpTransport) -> Result<PublishReceipt, PublishError> {
    let validated = parse_and_validate_url(&webhook_url(cfg)?, &cfg.allowed_hosts, cfg.allow_localhost)?;
    let addrs = resolve_and_pin(&validated, cfg.allow_localhost)?;
    let body = serde_json::to_string(payload).map_err(|e| PublishError::new("Internal", e.to_string()))?;
    let headers = webhook_headers(cfg, body.as_bytes(), Some(secrets))?;
    let resp = transport.send(&HttpRequest { method: "POST".into(), url: validated.raw, headers, body: Some(body) }, &addrs)?;
    check_status("Webhook", resp.status, &resp.body, false)?;
    let parsed: Value = serde_json::from_str(&resp.body).unwrap_or(Value::Null);
    let ext = cfg.webhook_extract.as_ref();
    let status = ext
        .and_then(|e| e.status_path.as_deref())
        .and_then(|p| extract_dotted(&parsed, p))
        .filter(|s| matches!(*s, "draft" | "published" | "scheduled" | "handoff"))
        .unwrap_or(if payload.mode == "publish" { "published" } else { "draft" });
    let mut rcpt = new_receipt(cfg, payload, payload.platform_id.clone(), status);
    rcpt.external_id = ext.and_then(|e| e.id_path.as_deref()).and_then(|p| extract_dotted(&parsed, p)).or_else(|| parsed.get("id").and_then(Value::as_str)).map(str::to_string);
    rcpt.external_url = ext.and_then(|e| e.url_path.as_deref()).and_then(|p| extract_dotted(&parsed, p)).or_else(|| parsed.get("url").and_then(Value::as_str)).map(str::to_string);
    Ok(rcpt)
}

// --- Opt-in Local CLI Pipe ---

fn verify_cli_binary(cfg: &ConnectorConfig) -> Result<String, PublishError> {
    if !cfg.cli_consent {
        return Err(PublishError::new("ConsentRequired", "Local CLI execution requires explicit user consent."));
    }
    let path_str = cfg.cli_path.as_deref().map(str::trim).filter(|s| !s.is_empty())
        .ok_or_else(|| PublishError::new("InvalidConfig", "CLI executable path is required"))?;
    let expected = cfg.cli_sha256.as_deref().map(|s| s.trim().to_ascii_lowercase()).filter(|s| s.len() == 64)
        .ok_or_else(|| PublishError::new("HashMismatch", "CLI connector requires a pinned 64-character SHA-256 digest"))?;
    let path = Path::new(path_str);
    if !std::fs::metadata(path).map_err(|e| PublishError::new("HashMismatch", format!("CLI binary unavailable: {e}")))?.is_file() {
        return Err(PublishError::new("HashMismatch", "CLI path is not a regular file"));
    }
    let actual = sha256_file(path).map_err(|e| PublishError::new("HashMismatch", e))?;
    if !constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
        return Err(PublishError::new("HashMismatch", "CLI binary SHA-256 digest changed since it was pinned. Re-pick and re-approve it in Settings → Connectors.")
            .with_detail(format!("expected={expected}, actual={actual}")));
    }
    Ok(path_str.to_string())
}

fn spawn_read_capped<R: Read + Send + 'static>(mut reader: R, cap: usize) -> thread::JoinHandle<(Vec<u8>, bool)> {
    thread::spawn(move || {
        let mut out = Vec::new();
        let mut buf = [0u8; 4096];
        let mut truncated = false;
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 { break; }
            let room = cap.saturating_sub(out.len());
            if room > 0 { out.extend_from_slice(&buf[..n.min(room)]); }
            if n > room { truncated = true; break; }
        }
        (out, truncated)
    })
}

fn cli_dry_run(cfg: &ConnectorConfig, payload: &PublishPayload) -> Result<DryRunPreview, PublishError> {
    let exe = cfg.cli_path.as_deref().unwrap_or("<unconfigured>");
    Ok(DryRunPreview {
        connector_id: cfg.id.clone(),
        connector_name: cfg.name.clone(),
        kind: "cli".into(),
        steps: vec![DryRunHttpStep {
            method: "EXEC".into(),
            url: format!("{exe} {}", cfg.cli_args.join(" ")).trim().into(),
            headers: BTreeMap::from([
                ("stdin".into(), "application/json (PublishPayloadV1)".into()),
                ("sha256".into(), cfg.cli_sha256.clone().unwrap_or_else(|| "<missing>".into())),
            ]),
            body_preview: serde_json::to_string_pretty(payload).unwrap_or_default(),
        }],
        summary: format!("Pipe PublishPayloadV1 JSON to SHA-256-pinned CLI executable {exe}."),
    })
}

fn cli_publish(cfg: &ConnectorConfig, payload: &PublishPayload) -> Result<PublishReceipt, PublishError> {
    let exe = verify_cli_binary(cfg)?;
    let input = serde_json::to_string(payload).map_err(|e| PublishError::new("Internal", e.to_string()))?;
    let mut cmd = Command::new(&exe);
    cmd.args(&cfg.cli_args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).env_clear();
    for var in ["PATH", "HOME", "USERPROFILE", "TMPDIR", "TEMP", "SYSTEMROOT", "LANG"] {
        if let Ok(val) = std::env::var(var) { cmd.env(var, val); }
    }
    let mut child = cmd.spawn().map_err(|e| PublishError::new("SpawnFailed", format!("Could not start CLI binary: {e}")))?;
    // Drain stdout/stderr concurrently with stdin writes so large inputs or eager output never deadlock.
    let out_handle = child.stdout.take().map(|r| spawn_read_capped(r, CLI_MAX_STDOUT));
    let err_handle = child.stderr.take().map(|r| spawn_read_capped(r, CLI_MAX_STDERR));
    let stdin_bytes = input.into_bytes();
    let in_handle = child.stdin.take().map(|mut stdin| thread::spawn(move || { let _ = stdin.write_all(&stdin_bytes); }));
    let timeout = Duration::from_millis(cfg.cli_timeout_ms.unwrap_or(CLI_DEFAULT_TIMEOUT_MS).clamp(100, 300_000));
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) if start.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(PublishError::new("Timeout", format!("CLI command exceeded {} ms timeout and was terminated.", timeout.as_millis())));
            }
            Ok(None) => thread::sleep(Duration::from_millis(15)),
            Err(e) => return Err(PublishError::new("SpawnFailed", format!("Error waiting on CLI: {e}"))),
        }
    };
    if let Some(h) = in_handle { let _ = h.join(); }
    let (stdout, out_trunc) = out_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    let (stderr, _) = err_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    if out_trunc {
        return Err(PublishError::new("ResponseTooLarge", "CLI stdout exceeded 1 MiB safety limit"));
    }
    if !status.success() {
        return Err(PublishError::new("RemoteError", format!("CLI exited with status {status}"))
            .with_detail(String::from_utf8_lossy(&stderr).chars().take(500).collect::<String>()));
    }
    let parsed: Value = serde_json::from_slice(&stdout).unwrap_or(Value::Null);
    let rcpt_status = parsed.get("status").and_then(Value::as_str).filter(|s| matches!(*s, "draft" | "published" | "scheduled" | "handoff"))
        .unwrap_or(if payload.mode == "publish" { "published" } else { "draft" });
    let mut rcpt = new_receipt(cfg, payload, payload.platform_id.clone(), rcpt_status);
    rcpt.external_id = parsed.get("externalId").or_else(|| parsed.get("id")).and_then(Value::as_str).map(str::to_string);
    rcpt.external_url = parsed.get("externalUrl").or_else(|| parsed.get("url")).and_then(Value::as_str).map(str::to_string);
    rcpt.revision_token = parsed.get("revisionToken").and_then(Value::as_str).map(str::to_string);
    Ok(rcpt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::publish::store::InMemorySecretStore;
    use crate::publish::transport::{HttpResponse, MockTransport};
    use crate::publish::{PublishAuthor, PublishMetadata, PublishPart, PublishUpdateRef, WebhookExtract};

    fn sample_payload(platform: &str, target: &str, mode: &str) -> PublishPayload {
        PublishPayload {
            schema_version: 1,
            article_id: "a1".into(),
            target_id: target.into(),
            platform_id: platform.into(),
            mode: mode.into(),
            title: "Hello".into(),
            markdown: "Body".into(),
            html: "<p>Body</p>".into(),
            plain_text: "Body".into(),
            content_hash: "h".into(),
            ..Default::default()
        }
    }

    #[test]
    fn ghost_test_create_draft_dry_run_and_conflict_check() {
        let secrets = InMemorySecretStore::new();
        secrets.set_map("g1", &BTreeMap::from([("adminApiKey".into(), "641a:0102030405060708090a0b0c0d0e0f10".into())])).unwrap();
        let cfg = ConnectorConfig {
            id: "g1".into(), name: "Local Ghost".into(), kind: "ghost".into(), enabled: true,
            allowed_hosts: vec!["127.0.0.1".into()], allow_localhost: true, base_url: Some("http://127.0.0.1:2368".into()),
            default_mode: Some("draft".into()), ..Default::default()
        };
        let mut p = sample_payload("ghost", "ghost:post", "draft");
        p.metadata = PublishMetadata { slug: "hello".into(), tags: vec!["notes".into()], ..Default::default() };
        p.author = PublishAuthor { ghost_author_email: "me@example.com".into(), ..Default::default() };

        assert_eq!(run_dry_run(&cfg, &p).unwrap().steps[0].headers["Authorization"], "Ghost [REDACTED — OS KEYCHAIN]");
        let tx = MockTransport::new(vec![
            Ok(HttpResponse { status: 200, body: r#"{"site":{"title":"My Blog"}}"#.into() }),
            Ok(HttpResponse { status: 201, body: r#"{"posts":[{"id":"p1","url":"https://blog.example/hello/","updated_at":"2026-12-21T01:00:00Z"}]}"#.into() }),
        ]);
        let res = run_test(&cfg, &secrets, &tx).unwrap();
        assert!(res.ok && res.account_label.as_deref() == Some("My Blog"));
        let rcpt = run_publish(&cfg, &p, &secrets, &tx, None, &mut |_| {}).unwrap();
        assert_eq!((rcpt.status.as_str(), rcpt.external_id.as_deref(), rcpt.revision_token.as_deref()), ("draft", Some("p1"), Some("2026-12-21T01:00:00Z")));
        let sent = tx.recorded();
        assert!(sent[0].headers["Authorization"].starts_with("Ghost eyJ"));
        assert!(sent[1].body.as_deref().unwrap().contains("me@example.com"));

        p.mode = "publish".into();
        p.update = Some(PublishUpdateRef { external_id: "p1".into(), revision_token: Some("2026-12-21T01:00:00Z".into()), overwrite_conflict: false });
        let conflict_tx = MockTransport::new(vec![Ok(HttpResponse { status: 200, body: r#"{"posts":[{"id":"p1","updated_at":"2026-12-21T02:00:00Z"}]}"#.into() })]);
        assert_eq!(run_publish(&cfg, &p, &secrets, &conflict_tx, None, &mut |_| {}).unwrap_err().code, "Conflict");
    }

    #[test]
    fn x_thread_partial_failure_and_resume_chain() {
        let secrets = InMemorySecretStore::new();
        secrets.set_map("x1", &["apiKey", "apiSecret", "accessToken", "accessTokenSecret"].into_iter().map(|k| (k.into(), format!("val-{k}"))).collect()).unwrap();
        let cfg = ConnectorConfig {
            id: "x1".into(), name: "My X".into(), kind: "x".into(), enabled: true,
            allowed_hosts: vec!["127.0.0.1".into()], allow_localhost: true, base_url: Some("http://127.0.0.1:9999".into()),
            default_mode: Some("publish".into()), ..Default::default()
        };
        let mut p = sample_payload("x", "x:thread", "publish");
        p.parts = vec![
            PublishPart { index: 0, total: 3, text: "First".into(), weighted: 5, max: 280, over_by: 0 },
            PublishPart { index: 1, total: 3, text: "Second".into(), weighted: 6, max: 280, over_by: 0 },
            PublishPart { index: 2, total: 3, text: "Third".into(), weighted: 5, max: 280, over_by: 0 },
        ];
        let mut draft = p.clone();
        draft.mode = "draft".into();
        assert_eq!(run_dry_run(&cfg, &draft).unwrap_err().code, "UnsupportedMode");

        let t1 = MockTransport::new(vec![
            Ok(HttpResponse { status: 201, body: r#"{"data":{"id":"100"}}"#.into() }),
            Ok(HttpResponse { status: 429, body: r#"{"title":"Too Many Requests"}"#.into() }),
        ]);
        let mut seen = vec![];
        let err = run_publish(&cfg, &p, &secrets, &t1, None, &mut |c| seen.push(c.clone())).unwrap_err();
        assert_eq!((err.code.as_str(), seen.len()), ("PartialThreadFailure", 2));
        let partial = err.partial_receipt.unwrap();
        assert_eq!((partial.status.as_str(), partial.chunks[0].external_id.as_deref()), ("partial", Some("100")));

        // Transport error after first post also yields PartialThreadFailure.
        let t_net = MockTransport::new(vec![
            Ok(HttpResponse { status: 201, body: r#"{"data":{"id":"200"}}"#.into() }),
            Err(PublishError::new("Timeout", "timed out")),
        ]);
        assert_eq!(run_publish(&cfg, &p, &secrets, &t_net, None, &mut |_| {}).unwrap_err().code, "PartialThreadFailure");

        let resume = ResumeThreadContext { receipt_id: partial.receipt_id, resume_from_index: 1, resume_parent_id: "100".into(), existing_chunks: vec![partial.chunks[0].clone()] };
        let t2 = MockTransport::new(vec![
            Ok(HttpResponse { status: 201, body: r#"{"data":{"id":"101"}}"#.into() }),
            Ok(HttpResponse { status: 201, body: r#"{"data":{"id":"102"}}"#.into() }),
        ]);
        let final_rcpt = run_publish(&cfg, &p, &secrets, &t2, Some(&resume), &mut |_| {}).unwrap();
        assert_eq!((final_rcpt.status.as_str(), final_rcpt.chunks.len()), ("published", 3));
        let reqs = t2.recorded();
        assert!(reqs[0].body.as_deref().unwrap().contains("\"in_reply_to_tweet_id\":\"100\""));
        assert!(reqs[1].body.as_deref().unwrap().contains("\"in_reply_to_tweet_id\":\"101\""));
    }

    #[test]
    fn webhook_hmac_signing_and_dotted_response_extract() {
        let cfg = ConnectorConfig {
            id: "w1".into(), name: "Hook".into(), kind: "webhook".into(), enabled: true,
            allowed_hosts: vec!["127.0.0.1".into()], allow_localhost: true, base_url: Some("http://127.0.0.1:8080/hook".into()),
            webhook_auth_mode: Some("hmac_sha256_header".into()),
            webhook_extract: Some(WebhookExtract { id_path: Some("data.post.id".into()), url_path: Some("data.post.link".into()), status_path: Some("data.state".into()) }),
            default_mode: Some("draft".into()), ..Default::default()
        };
        let secrets = InMemorySecretStore::new();
        secrets.set_map("w1", &BTreeMap::from([("secret".into(), "topsecret".into())])).unwrap();
        let tx = MockTransport::new(vec![Ok(HttpResponse {
            status: 200,
            body: r#"{"data":{"post":{"id":"abc","link":"https://example.com/p/abc"},"state":"scheduled"}}"#.into(),
        })]);
        let rcpt = run_publish(&cfg, &sample_payload("custom", "custom:blog", "draft"), &secrets, &tx, None, &mut |_| {}).unwrap();
        assert_eq!((rcpt.external_id.as_deref(), rcpt.external_url.as_deref(), rcpt.status.as_str()), (Some("abc"), Some("https://example.com/p/abc"), "scheduled"));
        let sent = tx.recorded();
        assert!(sent[0].headers["X-Blunted-Signature-256"].starts_with("sha256=") && sent[0].headers.contains_key("X-Blunted-Timestamp"));
    }

    #[cfg(unix)]
    #[test]
    fn cli_valid_run_hash_mismatch_timeout_and_env_isolation() {
        use std::os::unix::fs::PermissionsExt;
        let dir = crate::storage::temp_test_dir("cli-test");
        let write_script = |name: &str, body: &str| {
            let p = dir.join(name);
            std::fs::write(&p, body).unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
            (p.to_string_lossy().into_owned(), sha256_file(&p).unwrap())
        };
        let cfg_for = |path: String, hash: String| ConnectorConfig {
            id: "cli1".into(), name: "Local Hook".into(), kind: "cli".into(), enabled: true,
            cli_path: Some(path), cli_sha256: Some(hash), cli_consent: true, cli_timeout_ms: Some(2000),
            default_mode: Some("draft".into()), ..Default::default()
        };

        std::env::set_var("BLUNTED_TEST_AMBIENT_SECRET", "SHOULD_NOT_LEAK");
        let (ok_path, ok_hash) = write_script("ok.sh", "#!/bin/sh\ncat >/dev/null\nprintf '{\"id\":\"%s\",\"url\":\"https://example.com/cli\",\"status\":\"draft\"}' \"${BLUNTED_TEST_AMBIENT_SECRET:-clean}\"\n");
        let cfg = cfg_for(ok_path.clone(), ok_hash);
        let rcpt = run_publish(&cfg, &sample_payload("custom", "custom:cli", "draft"), &InMemorySecretStore::new(), &MockTransport::default(), None, &mut |_| {}).unwrap();
        assert_eq!((rcpt.external_id.as_deref(), rcpt.external_url.as_deref()), (Some("clean"), Some("https://example.com/cli")));
        std::env::remove_var("BLUNTED_TEST_AMBIENT_SECRET");

        std::fs::write(&ok_path, "#!/bin/sh\necho tampered\n").unwrap();
        assert_eq!(run_publish(&cfg, &sample_payload("custom", "custom:cli", "draft"), &InMemorySecretStore::new(), &MockTransport::default(), None, &mut |_| {}).unwrap_err().code, "HashMismatch");

        let (hang_path, hang_hash) = write_script("hang.sh", "#!/bin/sh\nsleep 10\n");
        let mut hang_cfg = cfg_for(hang_path, hang_hash);
        hang_cfg.cli_timeout_ms = Some(200);
        assert_eq!(run_publish(&hang_cfg, &sample_payload("custom", "custom:cli", "draft"), &InMemorySecretStore::new(), &MockTransport::default(), None, &mut |_| {}).unwrap_err().code, "Timeout");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
