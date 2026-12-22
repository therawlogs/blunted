//! Direct publishing core — Tauri-free, reqwest-free, and keyring-free except for
//! item-level `#[cfg(feature = "native-publish")]` adapters inside `transport` and `store`.
pub mod crypto;
pub mod drivers;
pub mod policy;
pub mod store;
pub mod transport;

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorConfig {
    pub id: String,
    pub name: String,
    pub kind: String, // "ghost" | "x" | "webhook" | "cli"
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub allowed_hosts: Vec<String>,
    #[serde(default)]
    pub allow_localhost: bool,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub webhook_auth_mode: Option<String>, // "none" | "bearer" | "api_key_header" | "hmac_sha256_header"
    #[serde(default)]
    pub webhook_header_name: Option<String>,
    #[serde(default)]
    pub webhook_headers: BTreeMap<String, String>,
    #[serde(default)]
    pub webhook_extract: Option<WebhookExtract>,
    #[serde(default)]
    pub cli_path: Option<String>,
    #[serde(default)]
    pub cli_args: Vec<String>,
    #[serde(default)]
    pub cli_sha256: Option<String>,
    #[serde(default)]
    pub cli_consent: bool,
    #[serde(default)]
    pub cli_timeout_ms: Option<u64>,
    #[serde(default)]
    pub default_mode: Option<String>, // "draft" | "publish"
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WebhookExtract {
    #[serde(default)]
    pub id_path: Option<String>,
    #[serde(default)]
    pub url_path: Option<String>,
    #[serde(default)]
    pub status_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPart {
    pub index: usize,
    pub total: usize,
    pub text: String,
    #[serde(default)]
    pub weighted: usize,
    #[serde(default)]
    pub max: usize,
    #[serde(default)]
    pub over_by: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PublishMetadata {
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub slug: String,
    #[serde(default)]
    pub excerpt: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub canonical_url: String,
    #[serde(default)]
    pub meta_title: String,
    #[serde(default)]
    pub meta_description: String,
    #[serde(default)]
    pub feature_image: String,
    #[serde(default)]
    pub feature_image_alt: String,
    #[serde(default)]
    pub feature_image_caption: String,
    #[serde(default)]
    pub visibility: String,
    #[serde(default)]
    pub audience: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PublishAuthor {
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub byline: String,
    #[serde(default)]
    pub handle: String,
    #[serde(default)]
    pub ghost_author_email: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishUpdateRef {
    pub external_id: String,
    #[serde(default)]
    pub revision_token: Option<String>,
    #[serde(default)]
    pub overwrite_conflict: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PublishPayload {
    pub schema_version: u32,
    pub article_id: String,
    pub target_id: String,
    pub platform_id: String,
    pub mode: String, // "draft" | "publish"
    pub title: String,
    pub markdown: String,
    pub html: String,
    pub plain_text: String,
    pub parts: Vec<PublishPart>,
    #[serde(default)]
    pub metadata: PublishMetadata,
    #[serde(default)]
    pub author: PublishAuthor,
    pub content_hash: String,
    #[serde(default)]
    pub update: Option<PublishUpdateRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeThreadContext {
    pub receipt_id: String,
    pub resume_from_index: usize,
    pub resume_parent_id: String,
    #[serde(default)]
    pub existing_chunks: Vec<ChunkReceipt>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkReceipt {
    pub index: usize,
    pub status: String, // "published" | "failed"
    #[serde(default)]
    pub external_id: Option<String>,
    #[serde(default)]
    pub external_url: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishReceipt {
    pub receipt_id: String,
    pub connector_id: String,
    pub connector_name: String,
    pub platform_id: String,
    pub target_id: String,
    pub mode: String,
    pub status: String, // "draft" | "published" | "scheduled" | "partial" | "handoff" | "failed"
    pub content_hash: String,
    pub published_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub external_id: Option<String>,
    #[serde(default)]
    pub external_url: Option<String>,
    #[serde(default)]
    pub revision_token: Option<String>,
    #[serde(default)]
    pub chunks: Vec<ChunkReceipt>,
    #[serde(default)]
    pub error: Option<String>,
}

impl PublishReceipt {
    pub fn new(
        receipt_id: String,
        cfg: &ConnectorConfig,
        payload: &PublishPayload,
        platform_id: impl Into<String>,
        status: impl Into<String>,
    ) -> Self {
        let now = now_iso_utc();
        Self {
            receipt_id,
            connector_id: cfg.id.clone(),
            connector_name: cfg.name.clone(),
            platform_id: platform_id.into(),
            target_id: payload.target_id.clone(),
            mode: payload.mode.clone(),
            status: status.into(),
            content_hash: payload.content_hash.clone(),
            published_at: now.clone(),
            updated_at: now,
            external_id: None,
            external_url: None,
            revision_token: None,
            chunks: vec![],
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DryRunHttpStep {
    pub method: String,
    pub url: String,
    pub headers: BTreeMap<String, String>,
    pub body_preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DryRunPreview {
    pub connector_id: String,
    pub connector_name: String,
    pub kind: String,
    pub steps: Vec<DryRunHttpStep>,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub ok: bool,
    pub message: String,
    #[serde(default)]
    pub account_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishError {
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub partial_receipt: Option<PublishReceipt>,
}

impl PublishError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_string(),
            message: message.into(),
            detail: None,
            partial_receipt: None,
        }
    }
    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }
    pub fn partial(mut self, receipt: PublishReceipt) -> Self {
        self.partial_receipt = Some(receipt);
        self
    }
}

impl From<PublishError> for String {
    fn from(e: PublishError) -> Self {
        serde_json::to_string(&e).unwrap_or(e.message)
    }
}

pub fn now_iso_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Civil date from Unix days (Howard Hinnant algorithm)
    let days = (secs / 86400) as i64;
    let rem = secs % 86400;
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}.000Z")
}
