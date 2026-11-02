//! Independent article files. Titles never participate in paths.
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
// Validate editorial data only at writes. Read must retain unsupported or malformed
// metadata so the renderer can offer an intact recovery export instead of silently
// falling back to an older backup and overwriting the latest working material.
fn editorial_text<'a>(value: &'a Value, field: &str) -> Result<&'a str, String> {
    value
        .get(field)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Invalid editorial {field}"))
}
fn validate_anchor(anchor: &Value) -> Result<(), String> {
    let from = anchor
        .get("from")
        .and_then(Value::as_u64)
        .ok_or("Invalid anchor start")?;
    let to = anchor
        .get("to")
        .and_then(Value::as_u64)
        .ok_or("Invalid anchor end")?;
    let text = editorial_text(anchor, "exactText")?;
    if to <= from
        || to - from != text.encode_utf16().count() as u64
        || !anchor.get("detached").is_some_and(Value::is_boolean)
    {
        return Err("Invalid passage anchor".into());
    }
    editorial_text(anchor, "before")?;
    editorial_text(anchor, "after")?;
    Ok(())
}
fn validate_review_fields(value: &Value) -> Result<(), String> {
    for field in [
        "ignoredRuleIds",
        "ignoredTerms",
        "personalWords",
        "dismissedNotes",
    ] {
        if let Some(items) = value.get(field) {
            if !items
                .as_array()
                .is_some_and(|items| items.iter().all(Value::is_string))
            {
                return Err(format!("Invalid article {field}"));
            }
        }
    }
    if value.get("modeId").is_some_and(|v| !v.is_string())
        || value.get("ruleOverrides").is_some_and(|v| !v.is_object())
    {
        return Err("Invalid article review settings".into());
    }
    if let Some(settings) = value.get("reviewSettings") {
        validate_review_settings(settings)?;
    }
    Ok(())
}
fn validate_review_settings(settings: &Value) -> Result<(), String> {
    let settings = settings
        .as_object()
        .ok_or("Invalid article review settings")?;
    for (key, value) in settings {
        let valid = match key.as_str() {
            "activeProfile" => matches!(value.as_str(), Some("clear" | "essay")),
            "spelling" | "grammar" | "includeQuotes" => value.is_boolean(),
            "proofreadingDialect" => matches!(
                value.as_str(),
                Some("american" | "british" | "australian" | "canadian" | "indian")
            ),
            "profiles" => {
                let profiles = value.as_object().ok_or("Invalid article profiles")?;
                for (id, profile) in profiles {
                    if id != "clear" && id != "essay" {
                        return Err("Unsupported article profile".into());
                    }
                    let profile = profile.as_object().ok_or("Invalid article profile")?;
                    for (field, setting) in profile {
                        if field == "rules" {
                            let rules = setting.as_object().ok_or("Invalid article rules")?;
                            for (rule, mode) in rules {
                                if ![
                                    "passive",
                                    "adverb",
                                    "intensifier",
                                    "wordiness",
                                    "filler",
                                    "simpler",
                                    "repeated",
                                    "todo",
                                    "hedge",
                                ]
                                .contains(&rule.as_str())
                                    || !(mode.is_boolean()
                                        || matches!(mode.as_str(), Some("normal" | "strict"))
                                        || rule == "hedge"
                                            && matches!(mode.as_str(), Some("off" | "note")))
                                {
                                    return Err("Unsupported article rule setting".into());
                                }
                            }
                        } else {
                            let (low, high) = match field.as_str() {
                                "targetGrade" => (1.0, 35.0),
                                "yellowWords" => (5.0, 100.0),
                                "redWords" => (8.0, 150.0),
                                "yellowGrade" => (1.0, 30.0),
                                "redGrade" => (2.0, 35.0),
                                "minGradeWords" => (5.0, 100.0),
                                _ => return Err("Unsupported article profile threshold".into()),
                            };
                            if !setting
                                .as_f64()
                                .is_some_and(|number| number >= low && number <= high)
                            {
                                return Err("Invalid article profile threshold".into());
                            }
                        }
                    }
                    let (yellow_words, red_words, yellow_grade, red_grade) = if id == "essay" {
                        (35.0, 55.0, 14.0, 18.0)
                    } else {
                        (25.0, 40.0, 12.0, 16.0)
                    };
                    let threshold = |field, default| {
                        profile
                            .get(field)
                            .and_then(Value::as_f64)
                            .unwrap_or(default)
                    };
                    if threshold("yellowWords", yellow_words) > threshold("redWords", red_words)
                        || threshold("yellowGrade", yellow_grade) > threshold("redGrade", red_grade)
                    {
                        return Err("Article profile thresholds are out of order".into());
                    }
                }
                true
            }
            _ => false,
        };
        if !valid {
            return Err(format!(
                "Unsupported or invalid article review setting: {key}"
            ));
        }
    }
    Ok(())
}
fn validate_editorial(value: &Value, snapshot: bool) -> Result<(), String> {
    if !value.is_object() || value.get("version").and_then(Value::as_u64) != Some(1) {
        return Err(
            "Unsupported or invalid editorial data; preserve and export the complete working copy"
                .into(),
        );
    }
    if snapshot && value.get("checkpoints").is_some() {
        return Err("Checkpoint snapshots must not contain checkpoint history".into());
    }
    for field in ["nextStep", "anchorBody"] {
        if value.get(field).is_some_and(|v| !v.is_string()) {
            return Err(format!("Invalid editorial {field}"));
        }
    }
    let mut ids = std::collections::BTreeSet::new();
    for kind in [
        "notes",
        "cuts",
        "keeps",
        "preserves",
        "checkpoints",
        "alternative",
    ] {
        let Some(items) = value.get(kind) else {
            continue;
        };
        let records: Vec<&Value> = if kind == "alternative" {
            if items.is_null() {
                continue;
            }
            vec![items]
        } else {
            items
                .as_array()
                .ok_or_else(|| format!("Invalid editorial {kind}"))?
                .iter()
                .collect()
        };
        for record in records {
            let id = editorial_text(record, "id")?;
            if id.is_empty() || !ids.insert(id) {
                return Err("Missing or duplicate editorial record ID".into());
            }
            editorial_text(record, "createdAt")?;
            editorial_text(record, "updatedAt")?;
            match kind {
                "notes" => {
                    editorial_text(record, "text")?;
                    let anchor = record.get("anchor").ok_or("Note anchor missing")?;
                    if !anchor.is_null() {
                        validate_anchor(anchor)?;
                    }
                }
                "preserves" | "keeps" => {
                    editorial_text(record, if kind == "keeps" { "ruleId" } else { "reason" })?;
                    validate_anchor(record.get("anchor").ok_or("Passage anchor missing")?)?;
                }
                "cuts" => {
                    for field in ["text", "sourceArticleId", "sourceTitle", "before", "after"] {
                        editorial_text(record, field)?;
                    }
                    let annotations = record
                        .get("annotations")
                        .and_then(Value::as_array)
                        .ok_or("Captured annotations missing")?;
                    for note in annotations {
                        if !matches!(
                            note.get("kind").and_then(Value::as_str),
                            Some("note" | "preserve")
                        ) {
                            return Err("Invalid captured annotation type".into());
                        }
                        editorial_text(note, "text")?;
                    }
                }
                "checkpoints" => {
                    editorial_text(record, "name")?;
                    let copy = record
                        .get("snapshot")
                        .ok_or("Checkpoint snapshot missing")?;
                    editorial_text(copy, "title")?;
                    editorial_text(copy, "body")?;
                    validate_review_fields(copy)?;
                    validate_editorial(
                        copy.get("editorial")
                            .ok_or("Checkpoint editorial data missing")?,
                        true,
                    )?;
                }
                "alternative" => {
                    for field in ["articleId", "baseTitle", "original", "replacement"] {
                        editorial_text(record, field)?;
                    }
                    let body: Vec<u16> =
                        editorial_text(record, "baseBody")?.encode_utf16().collect();
                    let from = record
                        .get("from")
                        .and_then(Value::as_u64)
                        .ok_or("Invalid alternative start")?;
                    let to = record
                        .get("to")
                        .and_then(Value::as_u64)
                        .ok_or("Invalid alternative end")?;
                    if to <= from
                        || to > body.len() as u64
                        || !matches!(
                            record.get("status").and_then(Value::as_str),
                            Some("draft" | "applied")
                        )
                        || body[from as usize..to as usize]
                            != editorial_text(record, "original")?
                                .encode_utf16()
                                .collect::<Vec<_>>()
                    {
                        return Err("Invalid alternative source".into());
                    }
                }
                _ => unreachable!(),
            }
        }
    }
    Ok(())
}
fn validate_editorial_write(doc: &Value) -> Result<(), String> {
    if let Some(settings) = doc.get("reviewSettings") {
        validate_review_settings(settings)?;
    }
    if let Some(editorial) = doc.get("editorial") {
        validate_editorial(editorial, false)?;
    }
    Ok(())
}

// Write and flush before replacing. std::fs::rename replaces a file on Mac and Windows.
fn write(path: &Path, value: &str) -> Result<(), String> {
    use std::io::Write;
    let tmp = path.with_extension("tmp");
    let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    file.write_all(value.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    fs::rename(tmp, path).map_err(|e| e.to_string())
}
fn read(path: &Path) -> Option<Value> {
    let doc: Value = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    validate(&doc).ok()?;
    Some(doc)
}
// Only this child may be created. A configured root that vanished must never
// be recreated as an empty library after command preflight.
fn ensure_articles(root: &Path, dir: &Path) -> Result<(), String> {
    if !fs::metadata(root).map_err(|e| e.to_string())?.is_dir() {
        return Err("Library location is not a directory".into());
    }
    match fs::create_dir(dir) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && dir.is_dir() => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
pub fn save(root: &Path, doc: &Value) -> Result<(), String> {
    let id = validate(doc)?;
    validate_editorial_write(doc)?;
    let dir = root.join("articles");
    ensure_articles(root, &dir)?;
    let path = dir.join(format!("{id}.json"));
    if let Some(existing) = read(&path) {
        validate_editorial_write(&existing).map_err(|error| {
            format!("{error}. Original article was preserved; import a separate copy to continue.")
        })?;
        for n in (1..=2).rev() {
            let source = dir.join(format!("{id}.backup.{n}.json"));
            if source.exists() {
                fs::copy(&source, dir.join(format!("{id}.backup.{}.json", n + 1)))
                    .map_err(|e| e.to_string())?;
            }
        }
        fs::copy(&path, dir.join(format!("{id}.backup.1.json"))).map_err(|e| e.to_string())?;
    }
    write(
        &path,
        &serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?,
    )
}
pub fn load(root: &Path, legacy: Option<Value>) -> Result<Library, String> {
    let dir = root.join("articles");
    ensure_articles(root, &dir)?;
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
        write(&marker, "migrated")?;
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
            // Distinguish a legitimate empty root from disappearance after the
            // initial availability check and before this actual read.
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
        let mut doc = read(&dir.join(format!("{id}.json")));
        if doc.is_none() {
            for n in 1..=3 {
                doc = read(&dir.join(format!("{id}.backup.{n}.json")));
                if doc.is_some() {
                    result.recovered.push(id.clone());
                    break;
                }
            }
        }
        let doc = doc.ok_or_else(|| format!("Article {id} is unreadable and no backup worked. Original files have been preserved."))?;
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
    static NEXT_ROOT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    fn root() -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!(
            "blunted-library-{}-{}-{}",
            std::process::id(),
            NEXT_ROOT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&p).unwrap();
        p
    }
    fn doc(id: &str, body: &str) -> Value {
        serde_json::json!({"id":id,"body":body,"title":"Same title","createdAt":"today","updatedAt":"today"})
    }
    fn editorial_doc() -> Value {
        let mut a = doc("one", "A 😀 passage\r\nwith context.");
        a["reviewSettings"] = serde_json::json!({"activeProfile":"essay","profiles":{"essay":{"yellowWords":40,"redWords":60,"rules":{"hedge":"off"}}},"spelling":false,"grammar":true,"proofreadingDialect":"british","includeQuotes":true});
        a["editorial"] = serde_json::json!({
            "version":1,"nextStep":"Private next step", "anchorBody":a["body"],
            "notes":[{"id":"note-1","createdAt":"today","updatedAt":"today","text":"Private note", "anchor":null}],
            "preserves":[{"id":"preserve-1","createdAt":"today","updatedAt":"today","reason":"Keep this strength", "anchor":{
                "from":2,"to":4,"exactText":"😀","before":"A ","after":" passage\r\nwith context.","detached":false
            }}],
            "keeps":[],"checkpoints":[],
            "cuts":[{"id":"cut-1","createdAt":"today","updatedAt":"today","text":"Exact **cut**\r\n", "sourceArticleId":"source-article","sourceTitle":"Original title","before":"Before ","after":" After","annotations":[{"kind":"note","text":"Attribution"}]}],
            "alternative":{"id":"alternative-1","createdAt":"today","updatedAt":"today","articleId":"one","baseTitle":"Same title", "baseBody":a["body"],"from":2,"to":4,"original":"😀","replacement":"the sun","status":"draft"},
            "extension":{"preserve":"Unknown fields survive"}
        });
        let mut snapshot = a.clone();
        snapshot["editorial"]
            .as_object_mut()
            .unwrap()
            .remove("checkpoints");
        a["editorial"]["checkpoints"] = serde_json::json!([{
            "id":"checkpoint-1","createdAt":"today","updatedAt":"today","name":"Before revision","snapshot":snapshot
        }]);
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
        a["editorial"]["cuts"][0]["id"] = "note-1".into();
        invalid.push(a);
        let mut a = good.clone();
        a["editorial"]["checkpoints"][0]["snapshot"]["editorial"]["checkpoints"] =
            serde_json::json!([]);
        invalid.push(a);
        let mut a = good.clone();
        a["editorial"]["alternative"]["original"] = "wrong source".into();
        invalid.push(a);
        let mut a = good.clone();
        a["editorial"]["preserves"][0]["anchor"]["to"] = 3.into();
        invalid.push(a);
        for settings in [
            serde_json::json!({"grammar":"false"}),
            serde_json::json!({"activeProfile":"unknown"}),
            serde_json::json!({"profiles":{"clear":{"redWords":10}}}),
            serde_json::json!({"profiles":{"essay":{"rules":{"unknown":true}}}}),
        ] {
            let mut a = good.clone();
            a["reviewSettings"] = settings;
            invalid.push(a);
        }
        let mut a = good.clone();
        a["editorial"]["checkpoints"][0]["snapshot"]["reviewSettings"]["spelling"] =
            "invalid".into();
        invalid.push(a);
        for candidate in invalid {
            assert!(save(&r, &candidate).is_err());
            assert_eq!(fs::read(r.join("articles/one.json")).unwrap(), main);
            assert_eq!(
                fs::read(r.join("articles/one.backup.1.json")).unwrap(),
                backup
            );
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
            assert_eq!(
                fs::read(r.join("articles/one.backup.1.json")).unwrap(),
                backup
            );
        }
        fs::remove_dir_all(r).unwrap();
    }
    #[test]
    fn disappeared_root_is_not_recreated_by_load_or_save() {
        let r = root();
        fs::remove_dir_all(&r).unwrap();
        assert!(load(&r, None).is_err(), "load must fail closed");
        assert!(!r.exists(), "load recreated unavailable root");
        assert!(
            save(&r, &doc("one", "retain in editor")).is_err(),
            "save must fail closed"
        );
        assert!(!r.exists(), "save recreated unavailable root");
        assert!(inspect(&r).is_err(), "retry must fail closed");
        assert!(!r.exists(), "retry recreated unavailable root");
    }
    #[test]
    fn retry_inspection_never_creates_or_migrates() {
        let r = root();
        fs::write(
            r.join("doc.json"),
            serde_json::to_string(&doc("old", "legacy original")).unwrap(),
        )
        .unwrap();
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
        assert_eq!(
            load(&new, legacy).unwrap().articles[0]["body"],
            "Recovered legacy content"
        );
        assert_eq!(
            fs::read_to_string(old.join("Opening sentence.json")).unwrap(),
            "corrupt"
        );
        fs::remove_dir_all(old).unwrap();
        fs::remove_dir_all(new).unwrap();
    }
    #[test]
    fn migration_and_same_titles_are_independent() {
        let r = root();
        let a = load(&r, Some(doc("old", "legacy"))).unwrap();
        assert_eq!(a.articles.len(), 1);
        save(&r, &doc("second", "other")).unwrap();
        assert_eq!(
            load(&r, Some(doc("old", "changed")))
                .unwrap()
                .articles
                .len(),
            2
        );
        assert_eq!(
            read(&r.join("articles/legacy-draft.json")).unwrap()["body"],
            "legacy"
        );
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
        assert_eq!(
            fs::read_to_string(r.join("articles/one.json")).unwrap(),
            "broken"
        );
        fs::remove_dir_all(r).unwrap();
    }
}
