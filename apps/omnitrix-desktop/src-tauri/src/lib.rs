mod control_ipc;
mod credentials;
mod platform;

use platform::NotchGeometry;
use serde::Serialize;
use std::fs;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

struct AppState {
    notch_geometry: Mutex<NotchGeometry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerRuntimeInfo {
    origin: String,
    pid: Option<u64>,
    server_version: Option<String>,
}

#[tauri::command]
fn get_notch_geometry(state: State<AppState>) -> NotchGeometry {
    state.notch_geometry.lock().unwrap().clone()
}

#[tauri::command]
fn get_device_config() -> Result<serde_json::Value, String> {
    let path = control_ipc::device_config_path();
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_device_config(app: AppHandle, config: serde_json::Value) -> Result<(), String> {
    let pretty = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    control_ipc::write_json_atomic(&control_ipc::device_config_path(), &(pretty + "\n"))?;
    let _ = app.emit("omnitrix://device-config-changed", &config);

    // Apply live notch visibility & screen-share privacy immediately
    if let Some(notch) = app.get_webview_window("notch") {
        let enabled = config
            .pointer("/modules/notchHud/enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let private = config
            .pointer("/modules/notchHud/hideInScreenShare")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        platform::set_screen_share_privacy(&notch, private);
        if enabled {
            let _ = notch.show();
        } else {
            let _ = notch.hide();
        }
    }
    Ok(())
}

#[tauri::command]
fn get_server_runtime() -> ServerRuntimeInfo {
    let path = control_ipc::t3_userdata_dir().join("server-runtime.json");
    if let Ok(raw) = fs::read_to_string(path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            let origin = val
                .get("origin")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| "http://127.0.0.1:3773".to_string());
            return ServerRuntimeInfo {
                origin,
                pid: val.get("pid").and_then(|v| v.as_u64()),
                server_version: val
                    .get("serverVersion")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
            };
        }
    }
    ServerRuntimeInfo {
        origin: "http://127.0.0.1:3773".to_string(),
        pid: None,
        server_version: None,
    }
}

#[tauri::command]
fn get_token(account: String) -> Result<Option<String>, String> {
    credentials::get_token(&account)
}

#[tauri::command]
fn set_token(account: String, token: String) -> Result<(), String> {
    credentials::set_token(&account, &token)
}

#[tauri::command]
fn set_notch_ignore_cursor(app: AppHandle, ignore: bool) -> Result<(), String> {
    if let Some(notch) = app.get_webview_window("notch") {
        notch
            .set_ignore_cursor_events(ignore)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn set_notch_bounds(
    app: AppHandle,
    state: State<AppState>,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if let Some(notch) = app.get_webview_window("notch") {
        let geom = state.notch_geometry.lock().unwrap().clone();
        let x = ((geom.screen_width - width) / 2.0).max(0.0);
        let y = if geom.platform == "win32" { 6.0 } else { 0.0 };
        notch
            .set_size(tauri::Size::Logical(tauri::LogicalSize::new(width, height)))
            .map_err(|e| e.to_string())?;
        notch
            .set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y)))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_chat_window(app: AppHandle, mode: Option<String>, thread_id: Option<String>) {
    if let Some(chat) = app.get_webview_window("chat") {
        let _ = chat.show();
        let _ = chat.set_focus();
        let _ = app.emit(
            "omnitrix://chat-open",
            serde_json::json!({ "mode": mode.unwrap_or_else(|| "chat".into()), "threadId": thread_id }),
        );
    }
}

#[tauri::command]
fn hide_chat_window(app: AppHandle) {
    if let Some(chat) = app.get_webview_window("chat") {
        let _ = chat.hide();
    }
}

#[tauri::command]
fn set_chat_pin(app: AppHandle, pinned: bool) {
    if let Some(chat) = app.get_webview_window("chat") {
        let _ = chat.set_always_on_top(pinned);
    }
}

#[tauri::command]
fn open_hub_window(app: AppHandle) {
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.show();
        let _ = hub.set_focus();
    }
}

#[tauri::command]
fn is_fullscreen_game() -> bool {
    platform::is_fullscreen_game_active()
}

fn handle_deep_link(app: &AppHandle, url: &str) {
    let stripped = url.trim_start_matches("t3omnitrix://");
    if stripped.starts_with("new") {
        open_chat_window(app.clone(), Some("new".into()), None);
    } else if stripped.starts_with("settings") {
        open_chat_window(app.clone(), Some("settings".into()), None);
    } else if let Some(tid) = stripped.strip_prefix("thread/") {
        open_chat_window(app.clone(), Some("chat".into()), Some(tid.to_string()));
    } else if stripped.starts_with("hub") {
        open_hub_window(app.clone());
    } else {
        open_chat_window(app.clone(), Some("chat".into()), None);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if let Some(chat) = app.get_webview_window("chat") {
                            if chat.is_visible().unwrap_or(false) {
                                let _ = chat.hide();
                            } else {
                                let _ = chat.show();
                                let _ = chat.set_focus();
                            }
                        }
                    }
                })
                .build(),
        )
        .setup(|app| {
            let geom = if let Some(notch) = app.get_webview_window("notch") {
                platform::configure_notch_window(&notch, true)
            } else {
                NotchGeometry {
                    platform: std::env::consts::OS.to_string(),
                    has_hardware_notch: false,
                    notch_width: 0.0,
                    notch_height: 32.0,
                    screen_width: 1440.0,
                    screen_height: 900.0,
                }
            };

            let notch_supported = geom.has_hardware_notch;
            app.manage(AppState {
                notch_geometry: Mutex::new(geom),
            });

            // Start authenticated loopback Control IPC & write omnitrix-runtime.json
            control_ipc::spawn_control_ipc(app.handle().clone(), notch_supported);

            // Register default global hotkey: Alt+Space (⌥Space on macOS)
            let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            let _ = app.global_shortcut().register(shortcut);

            // Deep link listener for t3omnitrix:// (used by Jetray Raycast & scripts)
            let handle_for_dl = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    handle_deep_link(&handle_for_dl, url.as_str());
                }
            });

            // System Tray / Menu Bar Deck
            let open_chat = MenuItem::with_id(app, "open_chat", "Floating Chat (⌥Space)", true, None::<&str>)?;
            let new_thread = MenuItem::with_id(app, "new_thread", "New T3 Thread", true, None::<&str>)?;
            let open_hub = MenuItem::with_id(app, "open_hub", "Open T3 Omnitrix Hub", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit T3 Omnitrix", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_chat, &new_thread, &open_hub, &quit])?;

            let _tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("T3 Omnitrix")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open_chat" => open_chat_window(app.clone(), Some("chat".into()), None),
                    "new_thread" => open_chat_window(app.clone(), Some("new".into()), None),
                    "open_hub" => open_hub_window(app.clone()),
                    "quit" => {
                        let _ = fs::remove_file(control_ipc::runtime_info_path());
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_notch_geometry,
            get_device_config,
            save_device_config,
            get_server_runtime,
            get_token,
            set_token,
            set_notch_ignore_cursor,
            set_notch_bounds,
            open_chat_window,
            hide_chat_window,
            set_chat_pin,
            open_hub_window,
            is_fullscreen_game,
        ])
        .run(tauri::generate_context!())
        .expect("error while running T3 Omnitrix");
}
