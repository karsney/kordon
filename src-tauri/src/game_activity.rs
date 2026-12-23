use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct DetectedGame {
    pub name: String,
    pub detail: Option<String>,
}

#[cfg(target_os = "windows")]
mod win_impl {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    const GAME_PROCESS_TABLE: &[(&str, &str)] = &[
        ("cs2.exe", "Counter-Strike 2"),
        ("valorant-win64-shipping.exe", "VALORANT"),
        ("league of legends.exe", "League of Legends"),
        ("gta5_enhanced.exe", "GTA V"),
        ("gta5.exe", "GTA V"),
        ("r5apex.exe", "Apex Legends"),
        ("dota2.exe", "Dota 2"),
        ("rocketleague.exe", "Rocket League"),
        ("minecraft.windows.exe", "Minecraft"),
        ("eldenring.exe", "Elden Ring"),
        ("cyberpunk2077.exe", "Cyberpunk 2077"),
        ("tslgame.exe", "PUBG: Battlegrounds"),
        ("rustclient.exe", "Rust"),
        ("fortniteclient-win64-shipping.exe", "Fortnite"),
        ("overwatch.exe", "Overwatch 2"),
        ("rainbowsix.exe", "Rainbow Six Siege"),
        ("deadlock.exe", "Deadlock"),
        ("javaw.exe", "Minecraft"),
    ];

    const LIBRARY_MARKERS: &[&str] = &[
        "\\steamapps\\common\\",
        "\\epic games\\",
        "\\riot games\\",
        "\\xboxgames\\",
        "\\ubisoft game launcher\\games\\",
        "\\ea games\\",
        "\\origin games\\",
        "\\gog galaxy\\games\\",
    ];

    const EXCLUDED_NAMES: &[&str] = &[
        "steamworks", "wallpaper_engine", "soundpad", "lossless scaling", "proton",
        "redist", "vcredist", "directx", "crashhandler", "launcher", "updater",
        "webhelper", "cef", "easyanticheat", "battleye", "riot client", "epicgameslauncher",
        "steam", "kordon", "antigravity", "overlay", "webview",
    ];

    fn query_process_path(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut buf = [0u16; 520];
            let mut size = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
            CloseHandle(handle);
            if ok != 0 && size > 0 {
                Some(String::from_utf16_lossy(&buf[..size as usize]))
            } else {
                None
            }
        }
    }

    fn extract_library_game_name(full_path: &str) -> Option<String> {
        let lower = full_path.to_lowercase();
        for marker in LIBRARY_MARKERS {
            if let Some(pos) = lower.find(marker) {
                let after = &full_path[pos + marker.len()..];
                let folder = after.split('\\').next()?.trim();
                if folder.is_empty() {
                    continue;
                }
                let check = format!("{} {}", folder.to_lowercase(), lower);
                if EXCLUDED_NAMES.iter().any(|bad| folder.to_lowercase().contains(bad) || check.ends_with(&format!("{bad}.exe"))) {
                    continue;
                }
                if folder == "Counter-Strike Global Offensive" {
                    return Some("Counter-Strike 2".to_string());
                }
                return Some(folder.to_string());
            }
        }
        None
    }

    pub fn scan_running_game() -> Option<(String, Option<String>)> {
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
                return None;
            }

            let mut entry: PROCESSENTRY32W = zeroed();
            entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;

            let mut best_priority: Option<usize> = None;
            let mut best_title: Option<String> = None;
            let mut candidate_pids: Vec<u32> = Vec::new();

            if Process32FirstW(snapshot, &mut entry) != 0 {
                loop {
                    let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                    let exe_lower = String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase();

                    if let Some((idx, (_, title))) = GAME_PROCESS_TABLE
                        .iter()
                        .enumerate()
                        .find(|(_, (exe, _))| *exe == exe_lower)
                    {
                        if best_priority.map_or(true, |cur| idx < cur) {
                            best_priority = Some(idx);
                            best_title = Some((*title).to_string());
                            if idx == 0 {
                                break;
                            }
                        }
                    } else if best_title.is_none() && entry.th32ProcessID > 4 && !exe_lower.starts_with("svchost") {
                        candidate_pids.push(entry.th32ProcessID);
                    }

                    if Process32NextW(snapshot, &mut entry) == 0 {
                        break;
                    }
                }
            }

            CloseHandle(snapshot);

            if best_title.is_none() {
                for pid in candidate_pids {
                    if let Some(path) = query_process_path(pid) {
                        if let Some(game) = extract_library_game_name(&path) {
                            best_title = Some(game);
                            break;
                        }
                    }
                }
            }

            let name = best_title?;
            let detail = if name == "Counter-Strike 2" {
                crate::cs2_gsi::current_cs2_detail()
            } else {
                None
            };
            Some((name, detail))
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_impl {
    pub fn scan_running_game() -> Option<(String, Option<String>)> {
        None
    }
}

#[tauri::command]
pub async fn detect_game_activity() -> Result<Option<DetectedGame>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        win_impl::scan_running_game().map(|(name, detail)| DetectedGame { name, detail })
    })
    .await
    .map_err(|err| err.to_string())
}
