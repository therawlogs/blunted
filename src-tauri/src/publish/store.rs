//! Connector store (machine-local connectors.json under <app_config_dir>, zero secrets),
//! RedactedSecret wrapper, SecretStore trait, and feature-gated KeyringSecretStore adapter.
use crate::publish::policy::validate_allowed_hosts;
use crate::publish::ConnectorConfig;
use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::path::Path;
use std::sync::atomic::{compiler_fence, Ordering};
#[cfg(test)]
use std::sync::Mutex;

#[derive(Clone, PartialEq, Eq)]
pub struct RedactedSecret(String);

impl RedactedSecret {
    pub fn new(s: impl Into<String>) -> Self {
        Self(s.into())
    }
    pub fn expose(&self) -> &str {
        &self.0
    }
    pub fn is_empty(&self) -> bool {
        self.0.trim().is_empty()
    }
}

impl fmt::Debug for RedactedSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl Drop for RedactedSecret {
    fn drop(&mut self) {
        unsafe {
            for b in self.0.as_bytes_mut() {
                std::ptr::write_volatile(b, 0);
            }
        }
        compiler_fence(Ordering::SeqCst);
    }
}

pub trait SecretStore: Send + Sync {
    fn get_map(&self, connector_id: &str) -> Result<BTreeMap<String, RedactedSecret>, String>;
    fn set_map(&self, connector_id: &str, secrets: &BTreeMap<String, String>) -> Result<(), String>;
    fn delete_all(&self, connector_id: &str) -> Result<(), String>;
    fn saved_slots(&self, connector_id: &str) -> Result<Vec<String>, String> {
        Ok(self.get_map(connector_id)?.into_iter().filter(|(_, v)| !v.is_empty()).map(|(k, _)| k).collect())
    }
}

#[cfg(test)]
#[derive(Default)]
pub struct InMemorySecretStore {
    inner: Mutex<BTreeMap<String, BTreeMap<String, String>>>,
}

#[cfg(test)]
impl InMemorySecretStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[cfg(test)]
impl SecretStore for InMemorySecretStore {
    fn get_map(&self, connector_id: &str) -> Result<BTreeMap<String, RedactedSecret>, String> {
        let guard = self.inner.lock().map_err(|e| e.to_string())?;
        Ok(guard
            .get(connector_id)
            .map(|m| m.iter().map(|(k, v)| (k.clone(), RedactedSecret::new(v.clone()))).collect())
            .unwrap_or_default())
    }
    fn set_map(&self, connector_id: &str, secrets: &BTreeMap<String, String>) -> Result<(), String> {
        self.inner.lock().map_err(|e| e.to_string())?.insert(connector_id.to_string(), secrets.clone());
        Ok(())
    }
    fn delete_all(&self, connector_id: &str) -> Result<(), String> {
        self.inner.lock().map_err(|e| e.to_string())?.remove(connector_id);
        Ok(())
    }
}

#[cfg(feature = "native-publish")]
pub struct KeyringSecretStore;

#[cfg(all(feature = "native-publish", any(target_os = "macos", target_os = "windows")))]
impl KeyringSecretStore {
    fn entry(account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new("app.blunted.connectors", account).map_err(|e| e.to_string())
    }
}

#[cfg(all(feature = "native-publish", target_os = "macos"))]
impl SecretStore for KeyringSecretStore {
    fn get_map(&self, connector_id: &str) -> Result<BTreeMap<String, RedactedSecret>, String> {
        let raw = match Self::entry(&format!("conn:{connector_id}"))?.get_password() {
            Ok(s) => s,
            Err(keyring::Error::NoEntry) => return Ok(BTreeMap::new()),
            Err(e) => return Err(e.to_string()),
        };
        let parsed: BTreeMap<String, String> =
            serde_json::from_str(&raw).map_err(|e| format!("Corrupt keychain entry: {e}"))?;
        Ok(parsed.into_iter().map(|(k, v)| (k, RedactedSecret::new(v))).collect())
    }

    fn set_map(&self, connector_id: &str, secrets: &BTreeMap<String, String>) -> Result<(), String> {
        let mut existing: BTreeMap<String, String> =
            self.get_map(connector_id)?.into_iter().map(|(k, v)| (k, v.expose().to_string())).collect();
        for (k, v) in secrets {
            if v.trim().is_empty() { existing.remove(k); } else { existing.insert(k.clone(), v.clone()); }
        }
        if existing.is_empty() {
            return self.delete_all(connector_id);
        }
        let json = serde_json::to_string(&existing).map_err(|e| e.to_string())?;
        Self::entry(&format!("conn:{connector_id}"))?.set_password(&json).map_err(|e| e.to_string())
    }

    fn delete_all(&self, connector_id: &str) -> Result<(), String> {
        match Self::entry(&format!("conn:{connector_id}"))?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[cfg(all(feature = "native-publish", target_os = "windows"))]
const KNOWN_SLOTS: &[&str] = &[
    "adminApiKey", "apiKey", "apiSecret", "accessToken", "accessTokenSecret", "token", "secret",
];

// Windows splits slots `conn:<id>:<slot>` to stay under Credential Manager's 2,560-byte limit.
#[cfg(all(feature = "native-publish", target_os = "windows"))]
impl SecretStore for KeyringSecretStore {
    fn get_map(&self, connector_id: &str) -> Result<BTreeMap<String, RedactedSecret>, String> {
        let mut out = BTreeMap::new();
        for slot in KNOWN_SLOTS {
            match Self::entry(&format!("conn:{connector_id}:{slot}"))?.get_password() {
                Ok(val) if !val.is_empty() => { out.insert((*slot).to_string(), RedactedSecret::new(val)); }
                Ok(_) | Err(keyring::Error::NoEntry) => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(out)
    }

    fn set_map(&self, connector_id: &str, secrets: &BTreeMap<String, String>) -> Result<(), String> {
        for (slot, val) in secrets {
            if !KNOWN_SLOTS.contains(&slot.as_str()) {
                return Err(format!("Unsupported secret slot: {slot}"));
            }
            let entry = Self::entry(&format!("conn:{connector_id}:{slot}"))?;
            if val.trim().is_empty() {
                match entry.delete_credential() { Ok(()) | Err(keyring::Error::NoEntry) => {} Err(e) => return Err(e.to_string()) }
            } else {
                entry.set_password(val).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    fn delete_all(&self, connector_id: &str) -> Result<(), String> {
        for slot in KNOWN_SLOTS {
            match Self::entry(&format!("conn:{connector_id}:{slot}"))?.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(())
    }
}

#[cfg(all(feature = "native-publish", not(any(target_os = "macos", target_os = "windows"))))]
impl SecretStore for KeyringSecretStore {
    fn get_map(&self, _: &str) -> Result<BTreeMap<String, RedactedSecret>, String> { Err("OS keychain is supported on macOS and Windows.".into()) }
    fn set_map(&self, _: &str, _: &BTreeMap<String, String>) -> Result<(), String> { Err("OS keychain is supported on macOS and Windows.".into()) }
    fn delete_all(&self, _: &str) -> Result<(), String> { Err("OS keychain is supported on macOS and Windows.".into()) }
}

pub fn validate_connector(cfg: &ConnectorConfig) -> Result<(), String> {
    if !crate::library::valid_id(&cfg.id) {
        return Err("Invalid connector ID".into());
    }
    if cfg.name.trim().is_empty() || cfg.name.len() > 80 {
        return Err("Connector name must be 1–80 characters".into());
    }
    if !matches!(cfg.kind.as_str(), "ghost" | "x" | "webhook" | "cli") {
        return Err("Unsupported connector kind".into());
    }
    if cfg.kind != "cli" {
        validate_allowed_hosts(&cfg.allowed_hosts).map_err(|e| e.message)?;
    }
    for (k, v) in &cfg.webhook_headers {
        if k.eq_ignore_ascii_case("host") || k.chars().any(char::is_control) || v.chars().any(char::is_control) {
            return Err("Invalid webhook header name or value".into());
        }
        if crate::library::is_secret_key(k) {
            return Err(format!("Connector config must not contain secret field: {k}"));
        }
    }
    if cfg.webhook_header_name.as_deref().is_some_and(|hn| hn.eq_ignore_ascii_case("host") || hn.chars().any(char::is_control)) {
        return Err("Invalid webhook auth header name".into());
    }
    Ok(())
}

pub fn load_all(config_dir: &Path) -> Result<Vec<ConnectorConfig>, String> {
    Ok(crate::storage::read_with_backups(config_dir, "connectors", 1, |s| serde_json::from_str(s).ok())
        .map(|(v, _)| v)
        .unwrap_or_default())
}

fn write_all(config_dir: &Path, list: &[ConnectorConfig]) -> Result<(), String> {
    fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    crate::storage::rotate_and_write(config_dir, "connectors", 1, &text)
}

pub fn save(config_dir: &Path, cfg: &ConnectorConfig) -> Result<Vec<ConnectorConfig>, String> {
    validate_connector(cfg)?;
    let mut list = load_all(config_dir)?;
    if let Some(pos) = list.iter().position(|c| c.id == cfg.id) {
        list[pos] = cfg.clone();
    } else {
        list.push(cfg.clone());
    }
    write_all(config_dir, &list)?;
    Ok(list)
}

pub fn delete(config_dir: &Path, id: &str) -> Result<Vec<ConnectorConfig>, String> {
    if !crate::library::valid_id(id) {
        return Err("Invalid connector ID".into());
    }
    let mut list = load_all(config_dir)?;
    list.retain(|c| c.id != id);
    write_all(config_dir, &list)?;
    Ok(list)
}

pub fn clear_all(config_dir: &Path) -> Result<Vec<String>, String> {
    let ids: Vec<String> = load_all(config_dir)?.into_iter().map(|c| c.id).collect();
    for name in ["connectors.json", "connectors.backup.1.json"] {
        match fs::remove_file(config_dir.join(name)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_recover_validate_and_clear_connectors() {
        let dir = crate::storage::temp_test_dir("conn-store");
        let cfg = ConnectorConfig {
            id: "conn-x".into(),
            name: "My X".into(),
            kind: "x".into(),
            enabled: true,
            allowed_hosts: vec!["api.x.com".into()],
            base_url: Some("https://api.x.com".into()),
            default_mode: Some("publish".into()),
            created_at: "t".into(),
            updated_at: "t".into(),
            ..Default::default()
        };
        assert_eq!(save(&dir, &cfg).unwrap().len(), 1);
        let mut bad = cfg.clone();
        bad.allowed_hosts = vec!["*.x.com".into()];
        assert!(save(&dir, &bad).is_err());

        let mut inj = cfg.clone();
        inj.webhook_headers.insert("X-Test".into(), "ok\r\nEvil: 1".into());
        assert!(save(&dir, &inj).is_err());

        let mut cfg2 = cfg.clone();
        cfg2.name = "My X 2".into();
        save(&dir, &cfg2).unwrap();
        fs::write(dir.join("connectors.json"), "{broken").unwrap();
        let rec = load_all(&dir).unwrap();
        assert_eq!((rec.len(), rec[0].name.as_str()), (1, "My X"));

        assert_eq!(clear_all(&dir).unwrap(), vec!["conn-x"]);
        assert!(load_all(&dir).unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
