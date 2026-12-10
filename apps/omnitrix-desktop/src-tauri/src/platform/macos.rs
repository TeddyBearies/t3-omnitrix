use objc2::runtime::AnyObject;
use objc2::{msg_send, MainThreadMarker};
use objc2_app_kit::{NSScreen, NSWindow, NSWindowCollectionBehavior, NSWindowSharingType};
use objc2_foundation::NSRect;
use tauri::{LogicalPosition, Position, WebviewWindow};

use super::NotchGeometry;

/// Detects physical MacBook notch geometry using NSScreen safeAreaInsets & auxiliaryTop areas,
/// elevates the notch window above the macOS menu bar (.statusBar + 3), joins all Spaces &
/// fullscreen spaces without stealing focus, and centers it flush at y = 0.
pub fn configure_notch_window(window: &WebviewWindow, hide_in_screen_share: bool) -> NotchGeometry {
    let mut geom = NotchGeometry {
        platform: "darwin".to_string(),
        has_hardware_notch: false,
        notch_width: 0.0,
        notch_height: 32.0,
        screen_width: 1512.0,
        screen_height: 982.0,
    };

    if let Some(mtm) = MainThreadMarker::new() {
        if let Some(screen) = NSScreen::mainScreen(mtm) {
            let frame: NSRect = screen.frame();
            geom.screen_width = frame.size.width;
            geom.screen_height = frame.size.height;

            // macOS 12+ safeAreaInsets.top > 0 indicates a physical hardware notch
            let insets = screen.safeAreaInsets();
            if insets.top > 0.0 {
                geom.has_hardware_notch = true;
                geom.notch_height = insets.top;

                let left_aux: NSRect = screen.auxiliaryTopLeftArea();
                let right_aux: NSRect = screen.auxiliaryTopRightArea();
                let gap = frame.size.width - left_aux.size.width - right_aux.size.width;
                if gap > 60.0 && gap < 400.0 {
                    geom.notch_width = gap;
                } else {
                    geom.notch_width = 180.0;
                }
            }
        }
    }

    if let Ok(raw) = window.ns_window() {
        unsafe {
            let ns_win: &NSWindow = &*(raw as *const NSWindow);
            // StatusBar window level (25) + 3 so the notch blends over the menu bar
            ns_win.setLevel(28);
            ns_win.setHasShadow(false);
            ns_win.setOpaque(false);
            ns_win.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::FullScreenAuxiliary
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::IgnoresCycle,
            );
            // Prevent the notch window from stealing key focus when hovering
            let obj = raw as *mut AnyObject;
            let _: () = msg_send![obj, setHidesOnDeactivate: false];
            ns_win.setSharingType(if hide_in_screen_share {
                NSWindowSharingType::None
            } else {
                NSWindowSharingType::ReadOnly
            });
        }
    }

    let win_width = 480.0_f64;
    let x = ((geom.screen_width - win_width) / 2.0).max(0.0);
    let _ = window.set_position(Position::Logical(LogicalPosition::new(x, 0.0)));

    geom
}

pub fn set_screen_share_privacy(window: &WebviewWindow, hidden: bool) {
    if let Ok(raw) = window.ns_window() {
        unsafe {
            let ns_win: &NSWindow = &*(raw as *const NSWindow);
            ns_win.setSharingType(if hidden {
                NSWindowSharingType::None
            } else {
                NSWindowSharingType::ReadOnly
            });
        }
    }
}
