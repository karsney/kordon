use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::Value;

const GSI_PORT: u16 = 47621;
const GSI_CFG_NAME: &str = "gamestate_integration_kordon.cfg";
const GSI_STALE_AFTER: Duration = Duration::from_secs(40);

static LATEST_CS2: OnceLock<Mutex<Option<(String, Instant)>>> = OnceLock::new();

fn state_lock() -> &'static Mutex<Option<(String, Instant)>> {
    LATEST_CS2.get_or_init(|| Mutex::new(None))
}

pub fn current_cs2_detail() -> Option<String> {
    let guard = state_lock().lock().ok()?;
    let (detail, at) = guard.as_ref()?;
    if at.elapsed() <= GSI_STALE_AFTER {
        Some(detail.clone())
    } else {
        None
    }
}

fn format_mode(mode: &str) -> &'static str {
    match mode {
        "competitive" => "Competitive",
        "scrimcomp2v2" => "Wingman",
        "casual" => "Casual",
        "deathmatch" => "Deathmatch",
        "gungameprogressive" => "Arms Race",
        "custom" => "Custom",
        _ => "In Match",
    }
}

fn format_map(raw: &str) -> String {
    match raw {
        "de_mirage" => "Mirage".to_string(),
        "de_dust2" => "Dust II".to_string(),
        "de_inferno" => "Inferno".to_string(),
        "de_ancient" => "Ancient".to_string(),
        "de_anubis" => "Anubis".to_string(),
        "de_nuke" => "Nuke".to_string(),
        "de_overpass" => "Overpass".to_string(),
        "de_vertigo" => "Vertigo".to_string(),
        "de_train" => "Train".to_string(),
        "cs_office" => "Office".to_string(),
        "cs_italy" => "Italy".to_string(),
        other => {
            let trimmed = other.strip_prefix("de_").or_else(|| other.strip_prefix("cs_")).unwrap_or(other);
            let mut chars = trimmed.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => String::new(),
            }
        }
    }
}

fn parse_cs2_payload(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    let map_obj = match v.get("map") {
        Some(m) if m.is_object() => m,
        _ => return Some("In Menu".to_string()),
    };

    let phase = map_obj.get("phase").and_then(|x| x.as_str()).unwrap_or("");
    let mode_raw = map_obj.get("mode").and_then(|x| x.as_str()).unwrap_or("");
    let map_raw = map_obj.get("name").and_then(|x| x.as_str()).unwrap_or("");
    if map_raw.is_empty() {
        return Some("In Menu".to_string());
    }

    let ct_score = map_obj.get("team_ct").and_then(|t| t.get("score")).and_then(|s| s.as_i64()).unwrap_or(0);
    let t_score = map_obj.get("team_t").and_then(|t| t.get("score")).and_then(|s| s.as_i64()).unwrap_or(0);
    let player_team = v.get("player").and_then(|p| p.get("team")).and_then(|t| t.as_str()).unwrap_or("");

    let score_str = if player_team == "T" {
        format!("{t_score}-{ct_score}")
    } else {
        format!("{ct_score}-{t_score}")
    };

    let mode_label = format_mode(mode_raw);
    let map_label = format_map(map_raw);

    let detail = match phase {
        "warmup" => format!("{mode_label} • {map_label} • Warmup"),
        "gameover" => format!("{mode_label} • {map_label} • {score_str} (Ended)"),
        _ => format!("{mode_label} • {map_label} • {score_str}"),
    };
    Some(detail)
}

#[cfg(target_os = "windows")]
fn find_steam_roots() -> Vec<PathBuf> {
    let mut roots = vec![
        PathBuf::from(r"C:\Program Files (x86)\Steam"),
        PathBuf::from(r"C:\Program Files\Steam"),
        PathBuf::from(r"D:\Steam"),
        PathBuf::from(r"E:\Steam"),
    ];
    let vdf_candidates: Vec<PathBuf> = roots
        .iter()
        .map(|r| r.join("steamapps").join("libraryfolders.vdf"))
        .collect();
    for vdf in vdf_candidates {
        if let Ok(contents) = std::fs::read_to_string(&vdf) {
            for line in contents.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("\"path\"") {
                    if let Some(val) = trimmed.split('"').nth(3) {
                        roots.push(PathBuf::from(val.replace("\\\\", "\\")));
                    }
                }
            }
        }
    }
    roots
}

#[cfg(target_os = "windows")]
fn ensure_cs2_gsi_cfg() {
    let cfg_body = format!(
        "\"Kordon GSI v1\"\n{{\n  \"uri\" \"http://127.0.0.1:{GSI_PORT}\"\n  \"timeout\" \"5.0\"\n  \"buffer\" \"0.1\"\n  \"throttle\" \"1.0\"\n  \"heartbeat\" \"15.0\"\n  \"data\"\n  {{\n    \"provider\" \"1\"\n    \"map\" \"1\"\n    \"round\" \"1\"\n    \"player_id\" \"1\"\n  }}\n}}\n"
    );

    for root in find_steam_roots() {
        let cs2_cfg = root
            .join("steamapps")
            .join("common")
            .join("Counter-Strike Global Offensive")
            .join("game")
            .join("csgo")
            .join("cfg");
        if cs2_cfg.is_dir() {
            let target = cs2_cfg.join(GSI_CFG_NAME);
            if !target.exists() {
                let _ = std::fs::write(&target, &cfg_body);
            }
        }
    }
}

fn parse_content_length(headers: &str) -> usize {
    for line in headers.split("\r\n") {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                if let Ok(len) = v.trim().parse::<usize>() {
                    return len.min(65536);
                }
            }
        }
    }
    0
}

fn read_http_body(stream: &mut std::net::TcpStream) -> Option<String> {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let mut raw = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let mut header_end: Option<usize> = None;
    let mut expected_len = 0usize;

    loop {
        if raw.len() >= 65536 {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&chunk[..n]);
                if header_end.is_none() {
                    if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                        let hdr = String::from_utf8_lossy(&raw[..pos]);
                        expected_len = parse_content_length(&hdr);
                        header_end = Some(pos + 4);
                    }
                }
                if let Some(end) = header_end {
                    if raw.len() >= end + expected_len {
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }

    let end = header_end?;
    let body_end = if expected_len > 0 {
        (end + expected_len).min(raw.len())
    } else {
        raw.len()
    };
    Some(String::from_utf8_lossy(&raw[end..body_end]).into_owned())
}

pub fn start_cs2_gsi_listener() {
    std::thread::spawn(|| {
        #[cfg(target_os = "windows")]
        ensure_cs2_gsi_cfg();

        let Ok(listener) = TcpListener::bind(("127.0.0.1", GSI_PORT)) else {
            return;
        };

        for stream in listener.incoming().flatten() {
            let mut s = stream;
            if let Some(body) = read_http_body(&mut s) {
                if let Some(detail) = parse_cs2_payload(&body) {
                    if let Ok(mut guard) = state_lock().lock() {
                        *guard = Some((detail, Instant::now()));
                    }
                }
            }
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        }
    });
}
