// blunted desktop shell — Tauri v2, macOS + Windows.
// Offline-by-default: zero background network calls, no updater, no remote navigation.
// Opt-in direct publishing executes strictly in Rust on explicit user action with OS Keychain secrets.
// Articles persist atomically in app storage or the user-selected library folder.
// Arbitrary export destinations require the system save dialog.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod clipboard;
mod library;
mod publish;
mod storage;

use serde::Serialize;
static ALLOW_EXIT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static LIBRARY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
use std::fs;
use std::path::PathBuf;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Runtime};

async fn run_file_dialog(
    app: &AppHandle,
    make: impl FnOnce(rfd::AsyncFileDialog) -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<rfd::FileHandle>> + Send>> + Send + 'static,
) -> Result<Option<PathBuf>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    app.run_on_main_thread(move || {
        let fut = make(rfd::AsyncFileDialog::new().set_can_create_directories(true));
        tauri::async_runtime::spawn(async move {
            let _ = tx.try_send(fut.await.map(|h| h.path().to_path_buf()));
        });
    })
    .map_err(|e| e.to_string())?;
    Ok(rx.recv().await.flatten())
}

#[derive(Serialize)]
struct LibraryLoadResponse {
    articles: Vec<serde_json::Value>,
    prefs: Option<serde_json::Value>,
    recovered: bool,
    needs_folder: bool,
    location: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    legacy_profile: Option<serde_json::Value>,
}

async fn with_library<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = LIBRARY_LOCK.lock().map_err(|e| e.to_string())?;
        f()
    })
    .await
    .map_err(|e| e.to_string())?
}

fn default_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("blunted"))
}
fn default_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = default_path(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("blunted-folder.txt"))
}
fn configured_dir(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    storage::configured_path(&config_path(app)?)
}
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    match configured_dir(app)? {
        Some(dir) => Ok(dir),
        None => default_dir(app), // legitimate first setup only
    }
}

#[tauri::command]
async fn blunted_choose_folder(app: AppHandle) -> Result<Option<String>, String> {
    let selected = run_file_dialog(&app, |d| {
        Box::pin(d.set_title("Choose blunted autosave folder").pick_folder())
    })
    .await?;
    let Some(path) = selected else {
        return Ok(None);
    };
    storage::require_root(&path)?;
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&config).map_err(|e| e.to_string())?;
    storage::atomic_write(&config.join("blunted-folder.txt"), &path.to_string_lossy())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn blunted_library_load(
    app: AppHandle,
    allow_default: Option<bool>,
) -> Result<LibraryLoadResponse, String> {
    let allow_default = allow_default.unwrap_or(true);
    with_library(move || {
        let configured = configured_dir(&app)?;
        let legacy = default_path(&app)?;
        if configured.is_none() && !allow_default {
            return Ok(LibraryLoadResponse {
                articles: vec![],
                prefs: None,
                recovered: false,
                needs_folder: true,
                location: legacy.to_string_lossy().into_owned(),
                legacy_profile: None,
            });
        }
        let dir = match &configured {
            Some(dir) => dir.clone(),
            None => default_dir(&app)?,
        };
        let needs_migration = !dir.join("articles").join("migration-v1.done").exists();
        let (legacy_doc, legacy_recovered) = if needs_migration {
            let (mut doc, mut rec) = library::read_legacy(&dir);
            if doc.is_none() && configured.is_some() {
                (doc, rec) = library::read_legacy(&legacy);
            }
            (doc, rec)
        } else {
            (None, false)
        };
        let prefs: Option<serde_json::Value> = fs::read_to_string(dir.join("prefs.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .or_else(|| {
                if configured.is_some() {
                    fs::read_to_string(legacy.join("prefs.json"))
                        .ok()
                        .and_then(|s| serde_json::from_str(&s).ok())
                } else {
                    None
                }
            });
        let legacy_profile = if prefs.as_ref().and_then(|p| p.get("personal")).is_none() {
            fs::read_to_string(dir.join("profiles").join("author-default.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
        } else {
            None
        };
        let lib = library::load(&dir, legacy_doc)?;
        Ok(LibraryLoadResponse {
            articles: lib.articles,
            prefs,
            recovered: legacy_recovered || !lib.recovered.is_empty(),
            needs_folder: false,
            location: dir.to_string_lossy().into_owned(),
            legacy_profile,
        })
    })
    .await
}

#[tauri::command]
async fn blunted_library_retry(app: AppHandle) -> Result<serde_json::Value, String> {
    with_library(move || {
        let dir = data_dir(&app)?;
        let library = library::inspect(&dir)?;
        Ok(serde_json::json!({
            "articles": library.articles,
            "location": dir.to_string_lossy(),
            "recovered": library.recovered
        }))
    })
    .await
}

#[tauri::command]
async fn blunted_library_save(
    app: AppHandle,
    doc: serde_json::Value,
    prefs: serde_json::Value,
) -> Result<storage::ArticleSaveReport, String> {
    with_library(move || storage::save_article(&data_dir(&app)?, &doc, &prefs)).await
}

#[tauri::command]
async fn blunted_save_prefs(app: AppHandle, prefs: serde_json::Value) -> Result<(), String> {
    with_library(move || storage::write_prefs(&data_dir(&app)?, &prefs)).await
}

#[tauri::command]
fn blunted_close(app: AppHandle) {
    ALLOW_EXIT.store(true, std::sync::atomic::Ordering::SeqCst);
    app.exit(0);
}

fn connectors_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

#[tauri::command]
async fn blunted_clear(app: AppHandle) -> Result<storage::ClearReport, String> {
    let app_for_clear = app.clone();
    let report = with_library(move || {
        let configured = configured_dir(&app_for_clear)?;
        let legacy = default_path(&app_for_clear)?;
        let mut dirs = vec![configured.unwrap_or_else(|| legacy.clone())];
        if !dirs.contains(&legacy) {
            dirs.push(legacy);
        }
        Ok(storage::clear(&dirs, &config_path(&app_for_clear)?))
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(cdir) = connectors_dir(&app) {
            if let Ok(ids) = publish::store::clear_all(&cdir) {
                use publish::store::{KeyringSecretStore, SecretStore};
                for id in ids {
                    let _ = KeyringSecretStore.delete_all(&id);
                }
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(report)
}

#[tauri::command]
async fn blunted_open_file(app: AppHandle) -> Result<Option<OpenFile>, String> {
    let picked = run_file_dialog(&app, |d| {
        Box::pin(d.add_filter("Text & Markdown", &["txt", "md", "markdown"]).pick_file())
    })
    .await?;
    match picked {
        None => Ok(None),
        Some(path) => {
            let content = tauri::async_runtime::spawn_blocking(move || {
                let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
                Ok::<_, String>((
                    path.file_name()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_else(|| "untitled".to_string()),
                    content,
                ))
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(Some(OpenFile {
                name: content.0,
                content: content.1,
            }))
        }
    }
}

#[derive(Serialize)]
struct OpenFile {
    name: String,
    content: String,
}

#[tauri::command]
async fn blunted_save_as(app: AppHandle, name: String, content: String) -> Result<bool, String> {
    let picked = run_file_dialog(&app, move |d| {
        Box::pin(d.set_file_name(&name).save_file())
    })
    .await?;
    match picked {
        None => Ok(false), // user cancelled — not an error
        Some(path) => {
            tauri::async_runtime::spawn_blocking(move || {
                fs::write(&path, content).map_err(|e| e.to_string())
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(true)
        }
    }
}

#[tauri::command]
fn blunted_copy(text: String) -> Result<(), String> {
    clipboard::write_text(&text)
}

#[tauri::command]
fn blunted_copy_html(html: String, text: Option<String>) -> Result<(), String> {
    clipboard::write_html(&html, text.as_deref())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectorListResponse {
    connectors: Vec<publish::ConnectorConfig>,
    saved_slots_by_id: std::collections::BTreeMap<String, Vec<String>>,
}

#[derive(Serialize)]
struct CliPickResult {
    path: String,
    sha256: String,
}

fn load_connector_by_id(app: &AppHandle, id: &str) -> Result<publish::ConnectorConfig, String> {
    let list = publish::store::load_all(&connectors_dir(app)?)?;
    list.into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| "Connector not found".to_string())
}

#[tauri::command]
async fn blunted_connector_list(app: AppHandle) -> Result<ConnectorListResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use publish::store::{KeyringSecretStore, SecretStore};
        let connectors = publish::store::load_all(&connectors_dir(&app)?)?;
        let saved_slots_by_id = connectors
            .iter()
            .map(|c| (c.id.clone(), KeyringSecretStore.saved_slots(&c.id).unwrap_or_default()))
            .collect();
        Ok(ConnectorListResponse {
            connectors,
            saved_slots_by_id,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_connector_save(
    app: AppHandle,
    connector: publish::ConnectorConfig,
) -> Result<Vec<publish::ConnectorConfig>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        publish::store::save(&connectors_dir(&app)?, &connector)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_connector_delete(
    app: AppHandle,
    id: String,
) -> Result<Vec<publish::ConnectorConfig>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use publish::store::{KeyringSecretStore, SecretStore};
        let list = publish::store::delete(&connectors_dir(&app)?, &id)?;
        let _ = KeyringSecretStore.delete_all(&id);
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_connector_set_secret(
    id: String,
    secrets: std::collections::BTreeMap<String, String>,
) -> Result<(), String> {
    if !library::valid_id(&id) {
        return Err("Invalid connector ID".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use publish::store::{KeyringSecretStore, SecretStore};
        KeyringSecretStore.set_map(&id, &secrets)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_connector_clear_secret(id: String) -> Result<(), String> {
    if !library::valid_id(&id) {
        return Err("Invalid connector ID".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        use publish::store::{KeyringSecretStore, SecretStore};
        KeyringSecretStore.delete_all(&id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_connector_test(app: AppHandle, id: String) -> Result<publish::TestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = load_connector_by_id(&app, &id)?;
        publish::drivers::run_test(
            &cfg,
            &publish::store::KeyringSecretStore,
            &publish::transport::CurlTransport,
        )
        .map_err(String::from)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_publish_dry_run(
    app: AppHandle,
    connector_id: String,
    payload: publish::PublishPayload,
) -> Result<publish::DryRunPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = load_connector_by_id(&app, &connector_id)?;
        publish::drivers::run_dry_run(&cfg, &payload).map_err(String::from)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_publish_execute(
    app: AppHandle,
    connector_id: String,
    payload: publish::PublishPayload,
    resume: Option<publish::ResumeThreadContext>,
) -> Result<publish::PublishReceipt, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cfg = load_connector_by_id(&app, &connector_id)?;
        let mut on_chunk = |chunk: &publish::ChunkReceipt| {
            let _ = app.emit("blunted-publish-progress", chunk);
        };
        publish::drivers::run_publish(
            &cfg,
            &payload,
            &publish::store::KeyringSecretStore,
            &publish::transport::CurlTransport,
            resume.as_ref(),
            &mut on_chunk,
        )
        .map_err(String::from)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn blunted_cli_pick_and_hash(app: AppHandle) -> Result<Option<CliPickResult>, String> {
    let picked = run_file_dialog(&app, |d| {
        Box::pin(d.set_title("Choose local publishing executable").pick_file())
    })
    .await?;
    let Some(path) = picked else {
        return Ok(None);
    };
    let display_path = path.to_string_lossy().into_owned();
    let sha256 = tauri::async_runtime::spawn_blocking(move || publish::crypto::sha256_file(&path))
        .await
        .map_err(|e| e.to_string())??;
    Ok(Some(CliPickResult {
        path: display_path,
        sha256,
    }))
}

#[tauri::command]
fn blunted_open_external(url: String) -> Result<(), String> {
    let safe = publish::policy::validate_external_https_url(&url)?;
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("--")
            .arg(&safe)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .arg("url.dll,FileProtocolHandler")
            .arg(&safe)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&safe)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn blunted_print(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

fn menu_item<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    label: &str,
    accel: Option<&str>,
) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, id, label, true, accel)
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let sep = || PredefinedMenuItem::separator(app);
    let m_close = PredefinedMenuItem::close_window(app, Some("Close"))?;
    let mut file_owned: Vec<MenuItem<R>> = [
        ("new", "New", Some("CmdOrCtrl+N")),
        ("open", "Open…", Some("CmdOrCtrl+O")),
        ("save", "Save Working Copy", Some("CmdOrCtrl+S")),
        ("save-as", "Export Markdown…", Some("CmdOrCtrl+Shift+S")),
        ("publish", "Publish…", Some("CmdOrCtrl+Shift+P")),
    ]
    .into_iter()
    .map(|(id, label, accel)| menu_item(app, id, label, accel))
    .collect::<tauri::Result<_>>()?;
    #[cfg(not(target_os = "macos"))]
    file_owned.push(menu_item(app, "settings", "Settings…", Some("CmdOrCtrl+,"))?);
    let sep1 = sep()?;
    let mut file_items: Vec<&dyn tauri::menu::IsMenuItem<R>> =
        file_owned.iter().take(5).map(|m| m as &dyn tauri::menu::IsMenuItem<R>).collect();
    file_items.push(&sep1);
    #[cfg(not(target_os = "macos"))]
    let sep2 = sep()?;
    #[cfg(not(target_os = "macos"))]
    file_items.extend([&file_owned[5] as &dyn tauri::menu::IsMenuItem<R>, &sep2]);
    file_items.push(&m_close);
    let file = Submenu::with_items(app, "File", true, &file_items)?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &sep()?,
            &menu_item(app, "find", "Find in Document", Some("CmdOrCtrl+F"))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &menu_item(app, "view-write", "Write Mode", None)?,
            &menu_item(app, "view-review", "Review Mode", None)?,
            &menu_item(app, "view-read", "Read Mode", None)?,
            &menu_item(app, "view-desk", "Writing Desk", None)?,
            &menu_item(app, "view-articles", "Articles & Outline", None)?,
            &sep()?,
            &menu_item(app, "font-inc", "Increase Font Size", None)?,
            &menu_item(app, "font-dec", "Decrease Font Size", None)?,
            &sep()?,
            &menu_item(app, "zoom-in", "Zoom In", Some("CmdOrCtrl+Plus"))?,
            &menu_item(app, "zoom-out", "Zoom Out", Some("CmdOrCtrl+Minus"))?,
            &menu_item(app, "zoom-reset", "Actual Size (100%)", Some("CmdOrCtrl+0"))?,
            &menu_item(app, "zoom-200", "Zoom to 200%", None)?,
            &sep()?,
            &menu_item(app, "theme-system", "System Appearance", None)?,
            &menu_item(app, "theme-light", "Light Appearance", None)?,
            &menu_item(app, "theme-dark", "Dark Appearance", None)?,
        ],
    )?;
    let help = Submenu::with_items(app, "Help", true, &[&PredefinedMenuItem::about(app, None, None)?])?;
    #[cfg(target_os = "macos")]
    {
        let application = Submenu::with_items(
            app,
            "blunted",
            true,
            &[
                &PredefinedMenuItem::about(app, None, None)?,
                &sep()?,
                &menu_item(app, "settings", "Settings…", Some("CmdOrCtrl+,"))?,
                &sep()?,
                &PredefinedMenuItem::quit(app, None)?,
            ],
        )?;
        Menu::with_items(app, &[&application, &file, &edit, &view, &help])
    }
    #[cfg(not(target_os = "macos"))]
    Menu::with_items(app, &[&file, &edit, &view, &help])
}

// Page zoom scales the complete WKWebView, including dialogs and controls.
// It is session-only and never changes article font preferences.
fn next_zoom(current: u32, action: &str) -> Option<u32> {
    const LEVELS: [u32; 10] = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200];
    match action {
        "zoom-in" => Some(
            LEVELS
                .into_iter()
                .find(|level| *level > current)
                .unwrap_or(200),
        ),
        "zoom-out" => Some(
            LEVELS
                .into_iter()
                .rev()
                .find(|level| *level < current)
                .unwrap_or(50),
        ),
        "zoom-reset" => Some(100),
        "zoom-200" => Some(200),
        _ => None,
    }
}

#[cfg(test)]
mod zoom_tests {
    use super::next_zoom;
    #[test]
    fn zoom_reaches_exact_200_and_resets() {
        let mut zoom = 100;
        for _ in 0..5 {
            zoom = next_zoom(zoom, "zoom-in").unwrap();
        }
        assert_eq!(zoom, 200);
        assert_eq!(next_zoom(zoom, "zoom-reset"), Some(100));
        assert_eq!(next_zoom(50, "zoom-200"), Some(200));
    }
    #[test]
    fn zoom_is_bounded_and_does_not_handle_font_actions() {
        assert_eq!(next_zoom(200, "zoom-in"), Some(200));
        assert_eq!(next_zoom(50, "zoom-out"), Some(50));
        assert_eq!(next_zoom(100, "font-inc"), None);
        assert_eq!(next_zoom(100, "zoom-out"), Some(90));
    }
}

fn main() {
    let zoom = std::sync::atomic::AtomicU32::new(100);
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            blunted_library_load,
            blunted_library_retry,
            blunted_library_save,
            blunted_save_prefs,
            blunted_close,
            blunted_choose_folder,
            blunted_clear,
            blunted_open_file,
            blunted_save_as,
            blunted_copy,
            blunted_copy_html,
            blunted_connector_list,
            blunted_connector_save,
            blunted_connector_delete,
            blunted_connector_set_secret,
            blunted_connector_clear_secret,
            blunted_connector_test,
            blunted_publish_dry_run,
            blunted_publish_execute,
            blunted_cli_pick_and_hash,
            blunted_open_external,
            blunted_print
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("blunted-close", ());
            }
        })
        .menu(build_menu)
        .on_menu_event(move |app, event| {
            if let Some(win) = app.get_webview_window("main") {
                if let Some(percent) = next_zoom(
                    zoom.load(std::sync::atomic::Ordering::Relaxed),
                    event.id.as_ref(),
                ) {
                    match win.set_zoom(f64::from(percent) / 100.0) {
                        Ok(()) => zoom.store(percent, std::sync::atomic::Ordering::Relaxed),
                        Err(error) => eprintln!("Page zoom failed: {error}"),
                    }
                } else {
                    let _ = win.emit("blunted-menu", event.id.as_ref());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("blunted failed to start")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if !ALLOW_EXIT.load(std::sync::atomic::Ordering::SeqCst) {
                    api.prevent_exit();
                    let _ = app.emit("blunted-close", ());
                }
            }
        });
}
