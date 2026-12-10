use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimePresence {
    pub version: String,
    pub pid: u32,
    pub platform: String,
    pub notch_supported: bool,
    pub ipc_port: u16,
    pub ipc_nonce: String,
    pub raycast_installed: bool,
    pub started_at: String,
}

pub fn t3_userdata_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".t3")
        .join("userdata")
}

pub fn device_config_path() -> PathBuf {
    t3_userdata_dir().join("omnitrix-device-config.json")
}

pub fn runtime_info_path() -> PathBuf {
    t3_userdata_dir().join("omnitrix-runtime.json")
}

pub fn write_json_atomic(path: &PathBuf, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

fn generate_nonce() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("omni-{:x}-{:x}", std::process::id(), nanos)
}

fn detect_raycast_installed() -> bool {
    #[cfg(target_os = "macos")]
    {
        PathBuf::from("/Applications/Raycast.app").exists()
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var("LOCALAPPDATA")
            .map(|d| PathBuf::from(d).join("Programs").join("Raycast").exists())
            .unwrap_or(false)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

/// Starts an authenticated loopback HTTP control server on 127.0.0.1 so T3 Code Settings
/// and the optional Jetray Raycast extension can query status, toggle device settings,
/// or summon Floating Chat / New Thread with single-writer safety.
pub fn spawn_control_ipc(app: AppHandle, notch_supported: bool) {
    let nonce = Arc::new(generate_nonce());
    let nonce_clone = Arc::clone(&nonce);

    tauri::async_runtime::spawn(async move {
        let Ok(listener) = TcpListener::bind("127.0.0.1:0").await else {
            return;
        };
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

        let presence = RuntimePresence {
            version: env!("CARGO_PKG_VERSION").to_string(),
            pid: std::process::id(),
            platform: if cfg!(target_os = "macos") {
                "darwin".to_string()
            } else if cfg!(target_os = "windows") {
                "win32".to_string()
            } else {
                "linux".to_string()
            },
            notch_supported,
            ipc_port: port,
            ipc_nonce: (*nonce_clone).clone(),
            raycast_installed: detect_raycast_installed(),
            started_at: format!("{:?}", std::time::SystemTime::now()),
        };

        if let Ok(json) = serde_json::to_string_pretty(&presence) {
            let _ = write_json_atomic(&runtime_info_path(), &(json + "\n"));
        }

        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                continue;
            };
            let app_handle = app.clone();
            let expected_nonce = Arc::clone(&nonce_clone);
            let presence_snapshot = presence.clone();

            tokio::spawn(async move {
                let mut buf = vec![0u8; 16_384];
                let Ok(n) = stream.read(&mut buf).await else {
                    return;
                };
                if n == 0 {
                    return;
                }
                let req = String::from_utf8_lossy(&buf[..n]);
                let mut lines = req.lines();
                let first_line = lines.next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("");
                let target = parts.next().unwrap_or("/");

                let auth_ok = req.lines().any(|line| {
                    let lower = line.to_ascii_lowercase();
                    if let Some(val) = lower.strip_prefix("x-omnitrix-nonce:") {
                        return val.trim() == expected_nonce.as_str();
                    }
                    false
                });

                let (status, body) = if !auth_ok {
                    ("401 Unauthorized", r#"{"error":"unauthorized"}"#.to_string())
                } else if method == "GET" && target == "/status" {
                    (
                        "200 OK",
                        serde_json::to_string(&presence_snapshot).unwrap_or_else(|_| "{}".into()),
                    )
                } else if method == "GET" && target == "/device-config" {
                    let raw = fs::read_to_string(device_config_path())
                        .unwrap_or_else(|_| "{}".to_string());
                    ("200 OK", raw)
                } else if method == "POST" && target == "/device-config" {
                    let payload = req.split("\r\n\r\n").nth(1).unwrap_or("{}");
                    match serde_json::from_str::<serde_json::Value>(payload) {
                        Ok(val) => {
                            let pretty =
                                serde_json::to_string_pretty(&val).unwrap_or_else(|_| "{}".into());
                            let _ = write_json_atomic(&device_config_path(), &(pretty + "\n"));
                            let _ = app_handle.emit("omnitrix://device-config-changed", val);
                            ("200 OK", r#"{"ok":true}"#.to_string())
                        }
                        Err(_) => ("400 Bad Request", r#"{"error":"invalid_json"}"#.to_string()),
                    }
                } else if method == "POST" && target.starts_with("/window/") {
                    let action = target.trim_start_matches("/window/");
                    match action {
                        "chat" | "new" | "settings" => {
                            if let Some(win) = app_handle.get_webview_window("chat") {
                                let _ = win.show();
                                let _ = win.set_focus();
                                let _ = app_handle.emit("omnitrix://chat-mode", action);
                            }
                            ("200 OK", r#"{"ok":true}"#.to_string())
                        }
                        "hub" => {
                            if let Some(win) = app_handle.get_webview_window("hub") {
                                let _ = win.show();
                                let _ = win.set_focus();
                            }
                            ("200 OK", r#"{"ok":true}"#.to_string())
                        }
                        _ => ("404 Not Found", r#"{"error":"unknown_window"}"#.to_string()),
                    }
                } else {
                    ("404 Not Found", r#"{"error":"not_found"}"#.to_string())
                };

                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(response.as_bytes()).await;
            });
        }
    });
}
