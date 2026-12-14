use std::collections::HashSet;
use std::mem::{size_of, zeroed};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2PermissionRequestedEventArgs3, ICoreWebView2Profile4, ICoreWebView2Settings3,
    ICoreWebView2Settings5, ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, COREWEBVIEW2_PERMISSION_KIND,
    COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
};
use webview2_com::{PermissionRequestedEventHandler, SetPermissionStateCompletedHandler};
use windows_core::{Interface, HSTRING};
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, SetProcessWorkingSetSize, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SET_QUOTA,
};

pub static WEBVIEW_BROWSER_PID: AtomicU32 = AtomicU32::new(0);
static TRIM_GENERATION: AtomicU64 = AtomicU64::new(0);

pub const WEBVIEW2_BROWSER_ARGS: &str = "--disable-background-networking --disable-component-update --disable-domain-reliability --renderer-process-limit=1 --disk-cache-size=10485760 --disable-renderer-backgrounding --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-features=msEdgeSidebarV2,Translate,OptimizationHints,CalculateNativeWinOcclusion";

/// Configures Chromium/WebView2 launch flags before WebView2 environment creation so
/// background throttling and window occlusion do not throttle active WebRTC streams.
pub fn init_webview2_launch_args() {
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", WEBVIEW2_BROWSER_ARGS);
    }
}

/// Configures the native WebView2 instance on Windows to behave strictly like a native desktop app:
/// disables browser context menus, browser shortcut keys, zoom, and status bar,
/// and persistently allows microphone access.
pub fn configure_main_webview(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };

        let mut browser_pid = 0u32;
        if core.BrowserProcessId(&mut browser_pid).is_ok() && browser_pid > 0 {
            WEBVIEW_BROWSER_PID.store(browser_pid, Ordering::Relaxed);
        }

        if let Ok(settings) = core.Settings() {
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
            let _ = settings.SetIsStatusBarEnabled(false);
            let _ = settings.SetIsZoomControlEnabled(false);
            if let Ok(s3) = settings.cast::<ICoreWebView2Settings3>() {
                let _ = s3.SetAreBrowserAcceleratorKeysEnabled(false);
            }
            if let Ok(s5) = settings.cast::<ICoreWebView2Settings5>() {
                let _ = s5.SetIsPinchZoomEnabled(false);
            }
        }

        if let Ok(core13) =
            core.cast::<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_13>()
        {
            if let Ok(profile) = core13.Profile() {
                if let Ok(profile4) = profile.cast::<ICoreWebView2Profile4>() {
                    for origin in [
                        "http://tauri.localhost",
                        "https://tauri.localhost",
                        "http://localhost:1420",
                    ] {
                        for kind in [
                            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
                            COREWEBVIEW2_PERMISSION_KIND_CAMERA,
                            COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
                        ] {
                            let handler = SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(())));
                            let _ = profile4.SetPermissionState(
                                kind,
                                &HSTRING::from(origin),
                                COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                                &handler,
                            );
                        }
                    }
                }
            }
        }

        let mut token = 0i64;
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE
                || kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA
                || kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ
            {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                if let Ok(args3) = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() {
                    let _ = args3.SetSavesInProfile(true);
                }
            }
            Ok(())
        }));
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
}

/// Switches WebView2 internal V8/Blink memory target level between LOW (background) and NORMAL.
pub fn set_memory_target_low(window: &WebviewWindow, low: bool) {
    if !low {
        TRIM_GENERATION.fetch_add(1, Ordering::Relaxed);
    }
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
            let level = if low {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            let _ = core19.SetMemoryUsageTargetLevel(level);
        }
    });
}

/// Trims working-set RAM for Kordon and all WebView2 child processes without suspending WebRTC.
pub fn trim_all_app_memory() {
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
        let my_pid = std::process::id();
        let browser_pid = WEBVIEW_BROWSER_PID.load(Ordering::Relaxed);
        if browser_pid == 0 {
            return;
        }

        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
            return;
        }

        let mut processes: Vec<(u32, u32)> = Vec::new();
        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snapshot, &mut entry) != 0 {
            loop {
                processes.push((entry.th32ProcessID, entry.th32ParentProcessID));
                if Process32NextW(snapshot, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);

        let mut targets: HashSet<u32> = HashSet::new();
        targets.insert(browser_pid);
        targets.insert(my_pid);
        let mut changed = true;
        while changed {
            changed = false;
            for &(pid, parent) in &processes {
                if targets.contains(&parent) && targets.insert(pid) {
                    changed = true;
                }
            }
        }
        targets.remove(&my_pid);

        for pid in targets {
            let handle = OpenProcess(
                PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION,
                0,
                pid,
            );
            if !handle.is_null() {
                let _ = SetProcessWorkingSetSize(handle, usize::MAX, usize::MAX);
                CloseHandle(handle);
            }
        }
    }
}

/// Trims working-set RAM immediately and schedules a follow-up trim after WebView2 GC settles.
pub fn trim_all_app_memory_delayed() {
    trim_all_app_memory();
    let trim_gen = TRIM_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        if TRIM_GENERATION.load(Ordering::Relaxed) == trim_gen
            && !crate::capture::is_capture_active()
        {
            trim_all_app_memory();
        }
    });
}

/// Cancels any pending background memory trim when the user focuses or restores Kordon.
pub fn cancel_delayed_memory_trim() {
    TRIM_GENERATION.fetch_add(1, Ordering::Relaxed);
}

/// Gently trims working-set RAM after the window stays unfocused (e.g. behind a game) without suspending streams.
pub fn schedule_unfocused_memory_trim() {
    let trim_gen = TRIM_GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(5000));
        if TRIM_GENERATION.load(Ordering::Relaxed) == trim_gen
            && !crate::capture::is_capture_active()
        {
            trim_all_app_memory();
        }
    });
}
