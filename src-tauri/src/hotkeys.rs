use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Deserialize, Default)]
pub struct HotkeyBindings {
    pub ptt_vk: Option<u16>,
    pub mute_vk: Option<u16>,
    pub deafen_vk: Option<u16>,
    pub ptt_enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CapturedKey {
    pub vk: u16,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
struct PttPayload {
    active: bool,
}

pub type SharedHotkeys = Arc<Mutex<HotkeyBindings>>;

pub fn create_shared_hotkeys() -> SharedHotkeys {
    Arc::new(Mutex::new(HotkeyBindings::default()))
}

#[cfg(target_os = "windows")]
fn is_vk_down(vk: u16) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    unsafe { (GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0 }
}

#[cfg(not(target_os = "windows"))]
fn is_vk_down(_vk: u16) -> bool {
    false
}

pub fn vk_to_name(vk: u16) -> String {
    match vk {
        0x04 => "Mouse 3".to_string(),
        0x05 => "Mouse 4".to_string(),
        0x06 => "Mouse 5".to_string(),
        0x08 => "Backspace".to_string(),
        0x09 => "Tab".to_string(),
        0x10 | 0xA0 | 0xA1 => "Shift".to_string(),
        0x11 | 0xA2 | 0xA3 => "Ctrl".to_string(),
        0x12 | 0xA4 | 0xA5 => "Alt".to_string(),
        0x14 => "Caps Lock".to_string(),
        0x20 => "Space".to_string(),
        0x2D => "Insert".to_string(),
        0x2E => "Delete".to_string(),
        0xC0 => "` / ~".to_string(),
        0x30..=0x39 => format!("{}", (vk as u8) as char),
        0x41..=0x5A => format!("{}", (vk as u8) as char),
        0x70..=0x7B => format!("F{}", vk - 0x6F),
        other => format!("VK_{other:02X}"),
    }
}

pub fn start_poller(app: AppHandle, shared: SharedHotkeys) {
    std::thread::spawn(move || {
        let mut was_ptt = false;
        let mut was_mute = false;
        let mut was_deafen = false;

        loop {
            let cfg = match shared.lock() {
                Ok(guard) => guard.clone(),
                Err(_) => {
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                }
            };

            let has_ptt = cfg.ptt_enabled && cfg.ptt_vk.is_some();
            let has_toggle = cfg.mute_vk.is_some() || cfg.deafen_vk.is_some();
            let sleep_ms = if has_ptt {
                12
            } else if has_toggle {
                25
            } else {
                250
            };
            std::thread::sleep(Duration::from_millis(sleep_ms));

            if cfg.ptt_enabled {
                if let Some(vk) = cfg.ptt_vk {
                    let down = is_vk_down(vk);
                    if down != was_ptt {
                        was_ptt = down;
                        let _ = app.emit("hotkey://ptt", PttPayload { active: down });
                    }
                } else if was_ptt {
                    was_ptt = false;
                    let _ = app.emit("hotkey://ptt", PttPayload { active: false });
                }
            } else if was_ptt {
                was_ptt = false;
                let _ = app.emit("hotkey://ptt", PttPayload { active: false });
            }

            if let Some(vk) = cfg.mute_vk {
                let down = is_vk_down(vk);
                if down && !was_mute {
                    let _ = app.emit("hotkey://toggle-mute", ());
                }
                was_mute = down;
            } else {
                was_mute = false;
            }

            if let Some(vk) = cfg.deafen_vk {
                let down = is_vk_down(vk);
                if down && !was_deafen {
                    let _ = app.emit("hotkey://toggle-deafen", ());
                }
                was_deafen = down;
            } else {
                was_deafen = false;
            }
        }
    });
}

#[tauri::command]
pub async fn capture_hotkey() -> Result<Option<CapturedKey>, String> {
    std::thread::spawn(|| {
        // Wait briefly so the button-click release doesn't interfere
        std::thread::sleep(Duration::from_millis(180));
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            for vk in 0x04u16..=0xFEu16 {
                // Ignore LMB (0x01), RMB (0x02), generic Shift/Ctrl/Alt duplicates if left/right exists
                if vk == 0x10 || vk == 0x11 || vk == 0x12 {
                    continue;
                }
                if is_vk_down(vk) {
                    return Some(CapturedKey {
                        vk,
                        name: vk_to_name(vk),
                    });
                }
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        None
    })
    .join()
    .map_err(|_| "Failed to capture hotkey.".to_string())
}
