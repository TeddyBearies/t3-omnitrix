use serde::Serialize;
use tauri::WebviewWindow;

#[cfg(target_os = "macos")]
pub mod macos;

#[cfg(target_os = "windows")]
pub mod windows;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotchGeometry {
    pub platform: String,
    pub has_hardware_notch: bool,
    pub notch_width: f64,
    pub notch_height: f64,
    pub screen_width: f64,
    pub screen_height: f64,
}

pub fn configure_notch_window(window: &WebviewWindow, hide_in_screen_share: bool) -> NotchGeometry {
    #[cfg(target_os = "macos")]
    {
        return macos::configure_notch_window(window, hide_in_screen_share);
    }

    #[cfg(target_os = "windows")]
    {
        return windows::configure_notch_window(window, hide_in_screen_share);
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (window, hide_in_screen_share);
        NotchGeometry {
            platform: std::env::consts::OS.to_string(),
            has_hardware_notch: false,
            notch_width: 0.0,
            notch_height: 32.0,
            screen_width: 1440.0,
            screen_height: 900.0,
        }
    }
}

pub fn set_screen_share_privacy(window: &WebviewWindow, hidden: bool) {
    #[cfg(target_os = "macos")]
    macos::set_screen_share_privacy(window, hidden);

    #[cfg(target_os = "windows")]
    windows::set_screen_share_privacy(window, hidden);

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = (window, hidden);
}

pub fn is_fullscreen_game_active() -> bool {
    #[cfg(target_os = "windows")]
    {
        return windows::is_fullscreen_game_active();
    }

    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}
