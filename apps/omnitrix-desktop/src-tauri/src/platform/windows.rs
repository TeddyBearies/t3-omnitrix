use tauri::{LogicalPosition, Position, WebviewWindow};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Shell::{
    SHQueryUserNotificationState, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetSystemMetrics, GetWindowLongPtrW, SetWindowDisplayAffinity, SetWindowLongPtrW,
    GWL_EXSTYLE, SM_CXSCREEN, SM_CYSCREEN, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
};

use super::NotchGeometry;

/// Configures a focus-free top-bezel Dynamic Pill on Windows 11:
/// WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST ensures it never steals focus
/// or appears in Alt+Tab while staying cleanly docked to the top center of the monitor.
pub fn configure_notch_window(window: &WebviewWindow, hide_in_screen_share: bool) -> NotchGeometry {
    let screen_w = unsafe { GetSystemMetrics(SM_CXSCREEN) } as f64;
    let screen_h = unsafe { GetSystemMetrics(SM_CYSCREEN) } as f64;

    if let Ok(hwnd_raw) = window.hwnd() {
        let hwnd = HWND(hwnd_raw.0);
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_style = style
                | (WS_EX_NOACTIVATE.0 as isize)
                | (WS_EX_TOOLWINDOW.0 as isize)
                | (WS_EX_TOPMOST.0 as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_style);
            let _ = SetWindowDisplayAffinity(
                hwnd,
                if hide_in_screen_share {
                    WDA_EXCLUDEFROMCAPTURE
                } else {
                    WDA_NONE
                },
            );
        }
    }

    let win_width = 480.0_f64;
    let x = ((screen_w - win_width) / 2.0).max(0.0);
    let _ = window.set_position(Position::Logical(LogicalPosition::new(x, 6.0)));

    NotchGeometry {
        platform: "win32".to_string(),
        has_hardware_notch: false,
        notch_width: 0.0,
        notch_height: 32.0,
        screen_width: screen_w,
        screen_height: screen_h,
    }
}

pub fn set_screen_share_privacy(window: &WebviewWindow, hidden: bool) {
    if let Ok(hwnd_raw) = window.hwnd() {
        let hwnd = HWND(hwnd_raw.0);
        unsafe {
            let _ = SetWindowDisplayAffinity(
                hwnd,
                if hidden {
                    WDA_EXCLUDEFROMCAPTURE
                } else {
                    WDA_NONE
                },
            );
        }
    }
}

pub fn is_fullscreen_game_active() -> bool {
    unsafe {
        if let Ok(state) = SHQueryUserNotificationState() {
            return state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_BUSY;
        }
    }
    false
}
