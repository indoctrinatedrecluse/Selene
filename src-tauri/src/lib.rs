use serde::{Deserialize, Serialize};
use std::collections::hash_map::RandomState;
use std::fs;
use std::hash::{BuildHasher, Hasher};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Manager, RunEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_updater::UpdaterExt;

/// Loopback port the bundled Next.js engine is served on.
const ENGINE_PORT: u16 = 4820;

/// Generates a 256-bit ephemeral secret using OS-seeded RandomState hashers so
/// the local desktop engine never relies on a hardcoded repository secret.
fn generate_ephemeral_secret() -> String {
    let mut out = String::with_capacity(64);
    for _ in 0..4 {
        let state = RandomState::new();
        let mut hasher = state.build_hasher();
        hasher.write_u64(std::process::id() as u64);
        out.push_str(&format!("{:016x}", hasher.finish()));
    }
    out
}

/// Converts a resolved path into the plain DOS form the Node engine can parse.
///
/// Tauri hands bundled resources back with the Windows verbatim prefix
/// (`\\?\C:\...`). Node's CommonJS resolver cannot cope with that form: passing
/// it as the entry script makes Node interpret the argument as a drive-relative
/// reference and abort with `EISDIR: illegal operation on a directory, lstat
/// 'C:'`, so the sidecar dies before it ever binds a port. Everything the engine
/// touches (entry script, working directory, data directory) therefore goes
/// through this helper.
fn engine_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{}", rest);
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        return rest.to_string();
    }
    raw.into_owned()
}

/// Keeps the spawned engine child process alive for the app lifetime so it can
/// be terminated deterministically when the window closes.
struct EngineHandle(Mutex<Option<CommandChild>>);

impl Drop for EngineHandle {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(child) = guard.take() {
                let _ = child.kill();
            }
        }
    }
}

/// Per-launch attestation secret shared only between the Tauri WebView and the
/// local loopback engine.
struct EngineAttestationSecret(String);

#[derive(Debug, Serialize, Deserialize)]
pub struct DesktopInfo {
    pub name: String,
    pub version: String,
    pub os: String,
    pub is_desktop: bool,
    pub engine_url: String,
}

#[derive(Debug, Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: Option<String>,
    pub date: Option<String>,
}

#[tauri::command]
fn get_desktop_info() -> DesktopInfo {
    DesktopInfo {
        name: "Selene".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        os: std::env::consts::OS.into(),
        is_desktop: true,
        engine_url: format!("http://127.0.0.1:{}", ENGINE_PORT),
    }
}

#[tauri::command]
fn read_document_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Failed to read file '{}': {}", path, e))
}

#[tauri::command]
fn write_document_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| format!("Failed to write file '{}': {}", path, e))
}

/// Returns the loopback URL of the locally served engine.
#[tauri::command]
fn get_engine_url() -> String {
    format!("http://127.0.0.1:{}", ENGINE_PORT)
}

/// Returns the per-launch request attestation secret for the local loopback engine.
#[tauri::command]
fn get_engine_secret(state: tauri::State<'_, EngineAttestationSecret>) -> String {
    state.0.clone()
}

/// Asks the signed release manifest (`latest.json`) whether a newer build exists.
#[tauri::command]
async fn check_for_update(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    Ok(found.map(|update| UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone(),
        date: update.date.map(|value| value.to_string()),
    }))
}

/// Downloads, verifies and installs the pending update, then relaunches Selene.
#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "SELENE_UP_TO_DATE".to_string())?;

    update
        .download_and_install(|_chunk, _total| {}, || {})
        .await
        .map_err(|e| e.to_string())?;

    app.request_restart();
    Ok(())
}

/// Starts the bundled Node engine that serves the full Selene application from
/// this machine, so licensing, the encrypted key vault, git and AI diagnostics
/// all read and write local state instead of an ephemeral cloud container.
fn spawn_engine(
    app: &tauri::AppHandle,
    backend_secret: &str,
    license_secret: &str,
) -> Result<CommandChild, String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let engine_dir = resource_dir.join("engine");
    let server_js = engine_dir.join("server.js");
    if !server_js.exists() {
        return Err(format!(
            "Bundled engine was not found at {}",
            server_js.display()
        ));
    }

    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("data");
    fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let cache_dir = data_dir.join("cache");
    fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;

    // Clear any stale Next.js route-cache left behind inside engine/.next
    // from an earlier build so upgrades never serve old HTML/version badges.
    let _ = fs::remove_dir_all(engine_dir.join(".next").join("server").join("route-cache"));

    let (mut events, child) = app
        .shell()
        .sidecar("selene-engine")
        .map_err(|e| e.to_string())?
        .args([engine_path(&server_js)])
        .current_dir(engine_path(&engine_dir))
        .env("PORT", ENGINE_PORT.to_string())
        .env("HOSTNAME", "127.0.0.1")
        .env("NODE_ENV", "production")
        .env("NEXT_TELEMETRY_DISABLED", "1")
        .env("SELENE_DATA_DIR", engine_path(&data_dir))
        .env("TMP", engine_path(&cache_dir))
        .env("TEMP", engine_path(&cache_dir))
        .env("TMPDIR", engine_path(&cache_dir))
        .env("SELENE_BACKEND_SECRET", backend_secret)
        .env("SELENE_LICENSE_SECRET", license_secret)
        .spawn()
        .map_err(|e| e.to_string())?;

    // Drain the pipes so a chatty engine can never block on a full buffer.
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(line) | CommandEvent::Stderr(line) => {
                    println!("[selene-engine] {}", String::from_utf8_lossy(&line).trim_end());
                }
                CommandEvent::Terminated(payload) => {
                    println!("[selene-engine] terminated: {:?}", payload);
                }
                _ => {}
            }
        }
    });

    Ok(child)
}

/// Background update probe: a single dialog offering an in-place install.
fn spawn_update_probe(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(12));
        let handle = app.clone();
        tauri::async_runtime::block_on(async move {
            let Ok(updater) = handle.updater() else {
                return;
            };
            let Ok(Some(update)) = updater.check().await else {
                return;
            };

            let version = update.version.clone();
            let notes = update.body.clone().unwrap_or_default();
            let summary = if notes.trim().is_empty() {
                format!("Selene {} is available. Install it now?", version)
            } else {
                let trimmed: String = notes.chars().take(600).collect();
                format!("Selene {} is available.\n\n{}", version, trimmed)
            };

            let confirmed = handle
                .dialog()
                .message(summary)
                .title("Selene update available")
                .kind(MessageDialogKind::Info)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Install now".to_string(),
                    "Later".to_string(),
                ))
                .blocking_show();

            if confirmed {
                if let Err(err) = update.download_and_install(|_, _| {}, || {}).await {
                    println!("[selene-updater] install failed: {err}");
                } else {
                    handle.request_restart();
                }
            }
        });
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_desktop_info,
            get_engine_url,
            get_engine_secret,
            read_document_file,
            write_document_file,
            check_for_update,
            install_update
        ])
        .setup(|app| {
            let backend_secret = option_env!("SELENE_BACKEND_SECRET")
                .map(str::to_string)
                .unwrap_or_else(generate_ephemeral_secret);
            let license_secret = generate_ephemeral_secret();
            app.manage(EngineAttestationSecret(backend_secret.clone()));

            match spawn_engine(app.handle(), &backend_secret, &license_secret) {
                Ok(child) => {
                    app.manage(EngineHandle(Mutex::new(Some(child))));
                    println!("[selene-engine] started on port {}", ENGINE_PORT);
                }
                Err(err) => {
                    println!("[selene-engine] falling back to hosted engine: {err}");
                }
            }
            spawn_update_probe(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Selene desktop application")
        .run(|app_handle, event| {
            if let RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<EngineHandle>() {
                    if let Ok(mut guard) = state.0.lock() {
                        if let Some(child) = guard.take() {
                            let _ = child.kill();
                        }
                    }
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::engine_path;
    use std::path::Path;

    /// Tauri resolves bundled resources with the `\\?\` verbatim prefix; the Node
    /// sidecar cannot parse it, so the helper must always emit a plain DOS path.
    #[test]
    fn strips_verbatim_prefix_from_drive_paths() {
        assert_eq!(
            engine_path(Path::new(r"\\?\C:\Software\Selene\engine\server.js")),
            r"C:\Software\Selene\engine\server.js"
        );
    }

    #[test]
    fn rewrites_verbatim_unc_paths() {
        assert_eq!(
            engine_path(Path::new(r"\\?\UNC\server\share\engine\server.js")),
            r"\\server\share\engine\server.js"
        );
    }

    #[test]
    fn leaves_plain_paths_untouched() {
        assert_eq!(
            engine_path(Path::new(r"C:\Software\Selene\engine")),
            r"C:\Software\Selene\engine"
        );
    }
}
