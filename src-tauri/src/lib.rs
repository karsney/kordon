mod audio_capture;
mod autostart;
mod capture;
mod capture_nv12;
mod cf_deploy;
mod cs2_gsi;
#[cfg(target_os = "windows")]
#[allow(dead_code)]
mod d3d11_ring;
#[cfg(windows)]
#[allow(dead_code)]
mod d3d11_hdr_tonemap;
#[cfg(windows)]
#[allow(dead_code)]
mod d3d11_video;
mod frame_transport;
mod game_activity;
mod hdr_tonemap;
mod hotkeys;
#[cfg(windows)]
#[allow(dead_code)]
mod mf_h264;
#[cfg(windows)]
#[allow(dead_code)]
mod mf_h264_config;
#[allow(dead_code)]
mod video_encoder;
#[cfg(target_os = "windows")]
pub mod webview_setup;
#[cfg(target_os = "windows")]
mod wgc_capture;
#[cfg(target_os = "windows")]
mod wgc_gpu_mailbox;

use audio_capture::{
    create_shared_audio_capture, set_audio_capture_paused, start_native_audio_capture,
    stop_audio_capture_inner, stop_native_audio_capture, SharedAudioCapture,
};
use capture::{
    create_shared_capture, list_capture_sources, request_capture_keyframe, set_capture_bitrate,
    set_capture_paused, start_native_capture, stop_native_capture, stop_native_capture_inner,
    SharedCapture,
};
use hotkeys::{capture_hotkey, create_shared_hotkeys, start_poller, HotkeyBindings, SharedHotkeys};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, State, WindowEvent, Wry,
};

struct TrayMenuItems {
    show: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

struct TrayMenuState(Mutex<Option<TrayMenuItems>>);

#[tauri::command]
fn set_tray_labels(show_label: String, quit_label: String, state: State<'_, TrayMenuState>) {
    if let Ok(guard) = state.0.lock() {
        if let Some(items) = guard.as_ref() {
            if !show_label.is_empty() {
                let _ = items.show.set_text(show_label);
            }
            if !quit_label.is_empty() {
                let _ = items.quit.set_text(quit_label);
            }
        }
    }
}

#[derive(Clone, Serialize)]
struct VisibilityPayload {
    visible: bool,
}

#[derive(Clone, Serialize)]
struct FocusPayload {
    focused: bool,
}

#[tauri::command]
fn set_hotkeys(bindings: HotkeyBindings, state: State<'_, SharedHotkeys>) {
    if let Ok(mut guard) = state.lock() {
        *guard = bindings;
    }
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "windows")]
        webview_setup::set_memory_target_low(&window, false);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.emit("kordon://visibility", VisibilityPayload { visible: true });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    webview_setup::init_webview2_launch_args();
    let shared_hotkeys = create_shared_hotkeys();
    let shared_capture = create_shared_capture();
    let shared_audio_capture = create_shared_audio_capture();
    let poller_hotkeys = shared_hotkeys.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .manage(shared_hotkeys)
        .manage(shared_capture)
        .manage(shared_audio_capture)
        .manage(TrayMenuState(Mutex::new(None)))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            set_hotkeys,
            set_tray_labels,
            capture_hotkey,
            list_capture_sources,
            start_native_capture,
            set_capture_paused,
            stop_native_capture,
            request_capture_keyframe,
            set_capture_bitrate,
            start_native_audio_capture,
            set_audio_capture_paused,
            stop_native_audio_capture,
            game_activity::detect_game_activity,
            autostart::get_autostart_enabled,
            autostart::set_autostart_enabled,
            cf_deploy::deploy_cloudflare_worker
        ])
        .setup(move |app| {
            let show_item = MenuItem::with_id(app, "show", "Show Kordon", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;
            if let Ok(mut guard) = app.state::<TrayMenuState>().0.lock() {
                *guard = Some(TrayMenuItems {
                    show: show_item.clone(),
                    quit: quit_item.clone(),
                });
            }

            let mut tray_builder = TrayIconBuilder::with_id("kordon-tray")
                .menu(&tray_menu)
                .tooltip("Kordon")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "quit" => {
                        if let Some(cap) = app.try_state::<SharedCapture>() {
                            stop_native_capture_inner(&cap);
                        }
                        if let Some(aud) = app.try_state::<SharedAudioCapture>() {
                            stop_audio_capture_inner(&aud);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder.build(app)?;
            autostart::ensure_registered_in_startup();
            start_poller(app.handle().clone(), poller_hotkeys);
            cs2_gsi::start_cs2_gsi_listener();
            #[cfg(target_os = "windows")]
            if let Some(window) = app.get_webview_window("main") {
                webview_setup::configure_main_webview(&window);
                if std::env::args().any(|a| a == "--minimized") {
                    let _ = window.hide();
                    if !capture::is_capture_active() {
                        webview_setup::set_memory_target_low(&window, true);
                        webview_setup::trim_all_app_memory_delayed();
                    }
                }
            }
            Ok(())
        })
        .on_window_event({
            let was_minimized = AtomicBool::new(false);
            move |window, event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    was_minimized.store(false, Ordering::Relaxed);
                    let _ = window.hide();
                    let _ = window.emit("kordon://visibility", VisibilityPayload { visible: false });
                    #[cfg(target_os = "windows")]
                    if let Some(win) = window.app_handle().get_webview_window(window.label()) {
                        if capture::is_capture_active() {
                            webview_setup::set_memory_target_low(&win, false);
                        } else {
                            webview_setup::set_memory_target_low(&win, true);
                            webview_setup::trim_all_app_memory_delayed();
                        }
                    }
                }
                WindowEvent::Resized(_) => {
                    let minimized = window.is_minimized().unwrap_or(false);
                    let prev = was_minimized.swap(minimized, Ordering::Relaxed);
                    if minimized && !prev {
                        let _ = window.emit("kordon://visibility", VisibilityPayload { visible: false });
                        #[cfg(target_os = "windows")]
                        if let Some(win) = window.app_handle().get_webview_window(window.label()) {
                            if capture::is_capture_active() {
                                webview_setup::set_memory_target_low(&win, false);
                            } else {
                                webview_setup::set_memory_target_low(&win, true);
                                webview_setup::trim_all_app_memory_delayed();
                            }
                        }
                    } else if !minimized && prev {
                        #[cfg(target_os = "windows")]
                        if let Some(win) = window.app_handle().get_webview_window(window.label()) {
                            webview_setup::set_memory_target_low(&win, false);
                        }
                        let _ = window.emit("kordon://visibility", VisibilityPayload { visible: true });
                    }
                }
                WindowEvent::Focused(focused) => {
                    let _ = window.emit("kordon://focus", FocusPayload { focused: *focused });
                    #[cfg(target_os = "windows")]
                    if *focused {
                        webview_setup::cancel_delayed_memory_trim();
                    } else if !capture::is_capture_active() {
                        webview_setup::schedule_unfocused_memory_trim();
                    }
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Kordon application");
}
