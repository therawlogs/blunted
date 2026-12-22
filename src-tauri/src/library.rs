//! Independent article files. Titles never participate in paths.
//! Rich schema validation lives in JS (`src/writer/editorial.js`); Rust enforces
//! durable storage safety guards (valid ID, body/title, editorial version == 1, zero secrets).
use crate::storage::{ensure_child_dir, read_with_backups, rotate_and_write};
use serde::Serialize;
use serde_json::Value;
use std::{fs, path::Path};

#[derive(Serialize)]
pub struct Library {
    pub articles: Vec<Value>,
    pub recovered: Vec<String>,
}

// Read the old single-draft pointer and its backups, including title-derived names.
pub fn read_legacy(root: &Path) -> (Option<Value>, bool) {
    let pointer =
        fs::read_to_string(root.join("current-draft.txt")).unwrap_or_else(|_| "doc.json".into());
    let candidate = pointer.trim();
    let name = if Path::new(candidate).file_name().and_then(|s| s.to_str()) == Some(candidate)
        && candidate.ends_with(".json")
    {
        candidate
    } else {
        "doc.json"
    };
    let stem = name.strip_suffix(".json").unwrap_or(name);
    let mut names = vec![name.to_string()];
    names.extend((1..=3).map(|n| format!("{stem}.backup.{n}.json")));
    names.push("doc.backup.json".into());
    for (i, name) in names.iter().enumerate() {
        let doc = fs::read_to_string(root.join(name))
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok());
        if doc
            .as_ref()
            .is_some_and(|v| v.get("body").is_some_and(Value::is_string))
        {
            return (doc, i > 0);
        }
    }
    (None, false)
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 100 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

pub fn validate(doc: &Value) -> Result<&str, String> {
    let id = doc
        .get("id")
        .and_then(Value::as_str)
        .ok_or("Missing article ID")?;
    if !valid_id(id)
        || !doc.get("body").is_some_and(Value::is_string)
        || !doc.get("title").is_some_and(Value::is_string)
    {
        return Err("Invalid article".into());
    }
    Ok(id)
}

pub fn is_secret_key(k: &str) -> bool {
    let mut buf = [0u8; 24];
    let mut len = 0usize;
    for b in k.bytes() {
        if b == b'-' || b == b'_' {
            continue;
        }
        if len >= buf.len() {
            return false;
        }
        buf[len] = b.to_ascii_lowercase();
        len += 1;
    }
    matches!(
        &buf[..len],
        b"apikey"
            | b"token"
            | b"accesstoken"
            | b"refreshtoken"
            | b"secret"
            | b"clientsecret"
            | b"password"
            | b"authorization"
            | b"cookie"
            | b"privatekey"
            | b"apisecret"
            | b"accesstokensecret"
    )
}

pub fn has_secret_key(value: &Value) -> Option<String> {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                if is_secret_key(k) {
                    return Some(k.clone());
                }
                if let Some(found) = has_secret_key(v) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(items) => items.iter().find_map(has_secret_key),
        _ => None,
    }
}

// Forward-compatibility and corruption guard: never overwrite unsupported or damaged
// editorial metadata (version != 1 or non-array collections).
fn validate_editorial_safety(ed: &Value) -> Result<(), String> {
    let obj = ed.as_object().ok_or("Editorial material must be an object")?;
    if obj.get("version").and_then(Value::as_u64) != Some(1) {
        return Err("Unsupported editorial data version".into());
    }
    for field in ["notes", "cuts", "keeps", "preserves", "checkpoints"] {
        if obj.get(field).is_some_and(|v| !v.is_array()) {
            return Err(format!("Invalid editorial {field}"));
        }
    }
    Ok(())
}

fn read_doc(raw: &str) -> Option<Value> {
    let doc: Value = serde_json::from_str(raw).ok()?;
    validate(&doc).ok()?;
    Some(doc)
}

pub fn save(root: &Path, doc: &Value) -> Result<(), String> {
    let id = validate(doc)?;
    if let Some(ed) = doc.get("editorial") {
        validate_editorial_safety(ed)?;
    }
    if let Some(key) = has_secret_key(doc) {
        return Err(format!("Article data must not contain secret field: {key}"));
    }
    let dir = ensure_child_dir(root, "articles")?;
    let path = dir.join(format!("{id}.json"));
    let existing = fs::read_to_string(&path).ok().and_then(|s| read_doc(&s));
    if let Some(ref old) = existing {
        if let Some(ed) = old.get("editorial") {
            validate_editorial_safety(ed).map_err(|error| {
                format!("{error}. Original article was preserved; import a separate copy to continue.")
            })?;
        }
    }
    let serialized = serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?;
    rotate_and_write(&dir, id, 3, &serialized)
}

pub fn load(root: &Path, legacy: Option<Value>) -> Result<Library, String> {
    let dir = ensure_child_dir(root, "articles")?;
    let marker = dir.join("migration-v1.done");
    if !marker.exists() {
        if let Some(mut doc) = legacy {
            // Deterministic ID makes retry after a crash safe; original legacy files remain untouched.
            doc["id"] = Value::String("legacy-draft".into());
            if !doc.get("title").is_some_and(Value::is_string) {
                doc["title"] = Value::String("Recovered draft".into());
            }
            if !dir.join("legacy-draft.json").exists() {
                save(root, &doc)?;
            }
        }
        crate::storage::atomic_write(&marker, "migrated")?;
    }
    inspect(root)
}

// Read-only availability check used by user-triggered retry. Never migrate,
// create directories, or adopt active editor state.
pub fn inspect(root: &Path) -> Result<Library, String> {
    crate::storage::require_root(root)?;
    let dir = root.join("articles");
    match fs::metadata(&dir) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            crate::storage::require_root(root)?;
            return Ok(Library {
                articles: vec![],
                recovered: vec![],
            });
        }
        Err(error) => return Err(error.to_string()),
        Ok(_) => {}
    }
    let mut ids = std::collections::BTreeSet::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(stem) = name.strip_suffix(".json") {
            let id = stem.split(".backup.").next().unwrap_or(stem);
            if valid_id(id) {
                ids.insert(id.to_string());
            }
        }
    }
    let mut result = Library {
        articles: vec![],
        recovered: vec![],
    };
    for id in ids {
        let Some((doc, recovered)) = read_with_backups(&dir, &id, 3, read_doc) else {
            return Err(format!("Article {id} is unreadable and no backup worked. Original files have been preserved."));
        };
        if recovered {
            result.recovered.push(id.clone());
        }
        if doc.get("id").and_then(Value::as_str) != Some(&id) {
            return Err(format!("Article {id} has mismatched identity"));
        }
        result.articles.push(doc);
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::temp_test_dir;

    fn root() -> std::path::PathBuf {
        temp_test_dir("library")
    }
    fn doc(id: &str, body: &str) -> Value {
        serde_json::json!({"id":id,"body":body,"title":"Same title","createdAt":"today","updatedAt":"today"})
    }
    fn editorial_doc() -> Value {
        let mut a = doc("one", "A 😀 passage\r\nwith context.");
        a["reviewSettings"] = serde_json::json!({"activeProfile":"essay","profiles":{"essay":{"yellowWords":40,"redWords":60,"rules":{"hedge":"off"}}},"spelling":false,"grammar":true,"proofreadingDialect":"british","includeQuotes":true});
        a["editorial"] = serde_json::json!({
            "version":1,"nextStep":"Private next step","anchorBody":a["body"],
            "notes":[{"id":"note-1","createdAt":"today","updatedAt":"today","text":"Private note","anchor":null}],
            "preserves":[],
            "keeps":[],
            "checkpoints":[],
            "cuts":[],
            "extension":{"preserve":"Unknown fields survive"}
        });
        a
    }

    #[test]
    fn editorial_data_and_unknown_fields_survive_every_backup() {
        let r = root();
        let mut a = editorial_doc();
        let mut versions = Vec::new();
        for n in 0..4 {
            a["editorial"]["nextStep"] = format!("Private revision {n}").into();
            versions.push(a.clone());
            save(&r, &a).unwrap();
        }
        assert_eq!(inspect(&r).unwrap().articles[0], versions[3]);
        fs::write(r.join("articles/one.json"), "broken").unwrap();
        for n in 1..=3 {
            let recovered = inspect(&r).unwrap();
            assert_eq!(recovered.recovered, vec!["one"]);
            assert_eq!(recovered.articles[0], versions[3 - n]);
            fs::remove_file(r.join(format!("articles/one.backup.{n}.json"))).unwrap();
        }
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn invalid_editorial_writes_leave_main_and_backups_exactly_unchanged() {
        let r = root();
        let good = editorial_doc();
        save(&r, &good).unwrap();
        save(&r, &good).unwrap();
        let main = fs::read(r.join("articles/one.json")).unwrap();
        let backup = fs::read(r.join("articles/one.backup.1.json")).unwrap();
        let mut invalid = Vec::new();
        let mut a = good.clone();
        a["editorial"]["version"] = 2.into();
        invalid.push(a);
        let mut a = good.clone();
        a["editorial"]["notes"] = "Do not discard me".into();
        invalid.push(a);
        let mut a = good.clone();
        a["editorial"]["cuts"] = serde_json::json!({});
        invalid.push(a);
        let mut a = good.clone();
        a["platform"] = serde_json::json!({"apiKey": "leaked"});
        invalid.push(a);
        for candidate in invalid {
            assert!(save(&r, &candidate).is_err());
            assert_eq!(fs::read(r.join("articles/one.json")).unwrap(), main);
            assert_eq!(fs::read(r.join("articles/one.backup.1.json")).unwrap(), backup);
            assert!(!r.join("articles/one.backup.2.json").exists());
            assert!(!r.join("articles/one.tmp").exists());
        }
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn unsupported_stored_material_is_readable_but_cannot_be_overwritten() {
        let r = root();
        let good = editorial_doc();
        save(&r, &good).unwrap();
        save(&r, &good).unwrap();
        let backup = fs::read(r.join("articles/one.backup.1.json")).unwrap();
        for metadata in [
            serde_json::json!({"version":5,"private":"Future valuable data"}),
            serde_json::json!({"version":1,"notes":"Damaged but valuable"}),
        ] {
            let mut stored = good.clone();
            stored["body"] = "Latest writing must remain available".into();
            stored["editorial"] = metadata;
            let bytes = serde_json::to_vec(&stored).unwrap();
            fs::write(r.join("articles/one.json"), &bytes).unwrap();
            let loaded = inspect(&r).unwrap();
            assert!(loaded.recovered.is_empty());
            assert_eq!(loaded.articles[0], stored);
            assert!(save(&r, &doc("one", "Renderer stripped metadata")).is_err());
            assert_eq!(fs::read(r.join("articles/one.json")).unwrap(), bytes);
            assert_eq!(fs::read(r.join("articles/one.backup.1.json")).unwrap(), backup);
        }
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn disappeared_root_is_not_recreated_by_load_or_save() {
        let r = root();
        fs::remove_dir_all(&r).unwrap();
        assert!(load(&r, None).is_err(), "load must fail closed");
        assert!(!r.exists(), "load recreated unavailable root");
        assert!(save(&r, &doc("one", "retain in editor")).is_err(), "save must fail closed");
        assert!(!r.exists(), "save recreated unavailable root");
        assert!(inspect(&r).is_err(), "retry must fail closed");
        assert!(!r.exists(), "retry recreated unavailable root");
    }

    #[test]
    fn retry_inspection_never_creates_or_migrates() {
        let r = root();
        fs::write(r.join("doc.json"), serde_json::to_string(&doc("old", "legacy original")).unwrap()).unwrap();
        assert!(inspect(&r).unwrap().articles.is_empty());
        assert!(!r.join("articles").exists());
        load(&r, None).unwrap();
        save(&r, &doc("one", "existing writing")).unwrap();
        fs::remove_file(r.join("articles/migration-v1.done")).unwrap();
        assert_eq!(inspect(&r).unwrap().articles[0]["body"], "existing writing");
        assert!(!r.join("articles/migration-v1.done").exists());
        assert!(r.join("doc.json").exists());
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn legacy_named_pointer_and_backups_migrate_into_a_new_folder() {
        let old = root();
        let new = root();
        fs::write(old.join("current-draft.txt"), "Opening sentence.json").unwrap();
        fs::write(old.join("Opening sentence.json"), "corrupt").unwrap();
        fs::write(
            old.join("Opening sentence.backup.1.json"),
            serde_json::to_string(&doc("old", "Recovered legacy content")).unwrap(),
        )
        .unwrap();
        let (legacy, recovered) = read_legacy(&old);
        assert!(recovered);
        assert_eq!(load(&new, legacy).unwrap().articles[0]["body"], "Recovered legacy content");
        assert_eq!(fs::read_to_string(old.join("Opening sentence.json")).unwrap(), "corrupt");
        fs::remove_dir_all(old).unwrap();
        fs::remove_dir_all(new).unwrap();
    }

    #[test]
    fn migration_and_same_titles_are_independent() {
        let r = root();
        let a = load(&r, Some(doc("old", "legacy"))).unwrap();
        assert_eq!(a.articles.len(), 1);
        save(&r, &doc("second", "other")).unwrap();
        assert_eq!(load(&r, Some(doc("old", "changed"))).unwrap().articles.len(), 2);
        assert_eq!(read_doc(&fs::read_to_string(r.join("articles/legacy-draft.json")).unwrap()).unwrap()["body"], "legacy");
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn corrupt_or_missing_main_recovers_and_trash_survives() {
        let r = root();
        let mut a = doc("one", "first");
        save(&r, &a).unwrap();
        a["body"] = "second".into();
        a["trashedAt"] = "today".into();
        save(&r, &a).unwrap();
        save(&r, &a).unwrap();
        fs::write(r.join("articles/one.json"), "broken").unwrap();
        let l = load(&r, None).unwrap();
        assert_eq!(l.recovered, vec!["one"]);
        assert_eq!(l.articles[0]["trashedAt"], "today");
        fs::remove_file(r.join("articles/one.json")).unwrap();
        assert_eq!(load(&r, None).unwrap().articles.len(), 1);
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn invalid_paths_and_write_failure() {
        let r = root();
        assert!(save(&r, &doc("../escape", "bad")).is_err());
        fs::write(r.join("articles"), "blocked").unwrap();
        assert!(save(&r, &doc("one", "retained in caller")).is_err());
        fs::remove_dir_all(r).unwrap();
    }

    #[test]
    fn unreadable_article_fails_without_destroying_original() {
        let r = root();
        fs::create_dir(r.join("articles")).unwrap();
        fs::write(r.join("articles/one.json"), "broken").unwrap();
        assert!(load(&r, None).is_err());
        assert_eq!(fs::read_to_string(r.join("articles/one.json")).unwrap(), "broken");
        fs::remove_dir_all(r).unwrap();
    }
}
