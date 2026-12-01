use reqwest::{multipart::Form, multipart::Part, Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::time::Duration;

const WORKER_SCRIPT: &str = include_str!("../resources/kordon-worker.mjs");
const CF_API_BASE: &str = "https://api.cloudflare.com/client/v4";
const WORKER_NAME: &str = "kordon-worker";
const HEALTH_POLL_ATTEMPTS: usize = 10;
const HEALTH_POLL_DELAY_MS: u64 = 2000;

#[derive(Debug, Clone, Serialize)]
pub struct CfDeployResult {
    pub server_url: String,
    pub subdomain: String,
    pub updated: bool,
}

#[derive(Debug, Deserialize)]
struct CfApiError {
    code: Option<i64>,
    message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CfEnvelope<T> {
    success: bool,
    result: Option<T>,
    #[serde(default)]
    errors: Vec<CfApiError>,
}

#[derive(Debug, Deserialize)]
struct CfAccount { id: String }

#[derive(Debug, Deserialize)]
struct CfSubdomainResult { subdomain: String }

fn build_deploy_metadata(include_migrations: bool) -> serde_json::Value {
    let mut meta = serde_json::json!({
        "main_module": "index.mjs",
        "compatibility_date": "2025-02-01",
        "keep_bindings": ["secret_text", "plain_text"],
        "bindings": [
            { "type": "durable_object_namespace", "name": "ROOM_HUB", "class_name": "RoomHub" },
            { "type": "durable_object_namespace", "name": "INVITE_REGISTRY", "class_name": "InviteRegistry" }
        ]
    });
    if include_migrations {
        meta["migrations"] = serde_json::json!({
            "new_tag": "v1",
            "new_sqlite_classes": ["RoomHub", "InviteRegistry"]
        });
    }
    meta
}

fn is_migration_already_applied_error(errors: &[CfApiError]) -> bool {
    errors.iter().any(|err| {
        let msg = err.message.as_deref().unwrap_or("").to_ascii_lowercase();
        if msg.contains("permission") || msg.contains("unauthorized") || msg.contains("forbidden") {
            return false;
        }
        if matches!(err.code, Some(10064 | 10073 | 10074 | 10076)) {
            return true;
        }
        let has_mig = msg.contains("migration") || msg.contains("new_tag") || msg.contains("tag")
            || msg.contains("durable object") || msg.contains("class");
        let has_dup = msg.contains("already") || msg.contains("exists")
            || msg.contains("applied") || msg.contains("duplicate");
        has_mig && has_dup
    })
}

fn generate_subdomain_candidate(attempt: usize) -> String {
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_usize(attempt);
    let mut val = hasher.finish();
    let mut suffix = String::with_capacity(6);
    for _ in 0..6 {
        suffix.push(ALPHABET[(val % ALPHABET.len() as u64) as usize] as char);
        val /= ALPHABET.len() as u64;
        if val == 0 { val = RandomState::new().build_hasher().finish(); }
    }
    format!("kordon-{suffix}")
}

fn format_worker_url(subdomain: &str) -> String { format!("https://{WORKER_NAME}.{subdomain}.workers.dev") }

fn map_auth_status(status: StatusCode) -> Option<String> {
    match status {
        StatusCode::UNAUTHORIZED => Some("INVALID_TOKEN".to_string()),
        StatusCode::FORBIDDEN => Some("PERMISSION_DENIED".to_string()),
        _ => None,
    }
}

fn format_cf_errors(errors: &[CfApiError], status: StatusCode) -> String {
    let parts: Vec<String> = errors.iter().filter_map(|e| match (e.code, e.message.as_deref()) {
        (Some(c), Some(m)) => Some(format!("[{c}] {m}")),
        (None, Some(m)) => Some(m.to_string()),
        (Some(c), None) => Some(format!("code {c}")),
        (None, None) => None,
    }).collect();
    if parts.is_empty() { format!("HTTP {}", status.as_u16()) } else { parts.join("; ") }
}

async fn resolve_account_id(client: &Client, token: &str) -> Result<String, String> {
    let resp = client.get(format!("{CF_API_BASE}/accounts")).bearer_auth(token)
        .send().await.map_err(|e| format!("NETWORK_ERROR: {e}"))?;
    let status = resp.status();
    if let Some(err) = map_auth_status(status) { return Err(err); }
    let body: CfEnvelope<Vec<CfAccount>> = resp.json().await.map_err(|e| format!("PARSE_ERROR: {e}"))?;
    if !status.is_success() || !body.success {
        return Err(format!("ACCOUNT_LOOKUP_FAILED: {}", format_cf_errors(&body.errors, status)));
    }
    body.result.and_then(|l| l.into_iter().next()).map(|a| a.id)
        .filter(|id| !id.is_empty()).ok_or_else(|| "NO_ACCOUNT".to_string())
}

async fn resolve_or_create_subdomain(client: &Client, token: &str, account_id: &str) -> Result<String, String> {
    let url = format!("{CF_API_BASE}/accounts/{account_id}/workers/subdomain");
    let resp = client.get(&url).bearer_auth(token).send().await.map_err(|e| format!("NETWORK_ERROR: {e}"))?;
    let status = resp.status();
    if let Some(err) = map_auth_status(status) { return Err(err); }
    if status.is_success() {
        if let Ok(body) = resp.json::<CfEnvelope<CfSubdomainResult>>().await {
            if body.success {
                if let Some(res) = body.result.filter(|r| !r.subdomain.trim().is_empty()) {
                    return Ok(res.subdomain.trim().to_string());
                }
            }
        }
    }
    let mut last_err = "SUBDOMAIN_CREATE_FAILED".to_string();
    for attempt in 0..4 {
        let candidate = generate_subdomain_candidate(attempt);
        let put_resp = client.put(&url).bearer_auth(token).json(&serde_json::json!({ "subdomain": candidate }))
            .send().await.map_err(|e| format!("NETWORK_ERROR: {e}"))?;
        let put_status = put_resp.status();
        if let Some(err) = map_auth_status(put_status) { return Err(err); }
        let body: CfEnvelope<CfSubdomainResult> = put_resp.json().await.map_err(|e| format!("PARSE_ERROR: {e}"))?;
        if put_status.is_success() && body.success {
            return Ok(body.result.map(|r| r.subdomain.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or(candidate));
        }
        last_err = format!("SUBDOMAIN_CREATE_FAILED: {}", format_cf_errors(&body.errors, put_status));
    }
    Err(last_err)
}

fn should_retry_without_migrations(status: StatusCode, errors: &[CfApiError]) -> bool {
    if map_auth_status(status).is_some() {
        return false;
    }
    is_migration_already_applied_error(errors) || status == StatusCode::BAD_REQUEST
}

async fn worker_script_exists(client: &Client, token: &str, account_id: &str) -> Result<bool, String> {
    let url = format!("{CF_API_BASE}/accounts/{account_id}/workers/scripts/{WORKER_NAME}");
    let resp = client.get(url).bearer_auth(token).send().await
        .map_err(|e| format!("NETWORK_ERROR: {e}"))?;
    let status = resp.status();
    if let Some(auth_err) = map_auth_status(status) {
        return Err(auth_err);
    }
    if status == StatusCode::OK {
        return Ok(true);
    }
    if status == StatusCode::NOT_FOUND {
        return Ok(false);
    }
    Err(format!("WORKER_LOOKUP_FAILED: HTTP {}", status.as_u16()))
}

async fn upload_worker_script(
    client: &Client, token: &str, account_id: &str, include_migrations: bool,
) -> Result<(), (StatusCode, Vec<CfApiError>, String)> {
    let meta_part = Part::text(build_deploy_metadata(include_migrations).to_string())
        .mime_str("application/json").map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, vec![], e.to_string()))?;
    let script_part = Part::text(WORKER_SCRIPT).file_name("index.mjs")
        .mime_str("application/javascript+module").map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, vec![], e.to_string()))?;
    let form = Form::new().part("metadata", meta_part).part("index.mjs", script_part);
    let url = format!("{CF_API_BASE}/accounts/{account_id}/workers/scripts/{WORKER_NAME}");
    let resp = client.put(url).bearer_auth(token).multipart(form)
        .send().await.map_err(|e| (StatusCode::BAD_GATEWAY, vec![], format!("NETWORK_ERROR: {e}")))?;
    let status = resp.status();
    if let Some(auth_err) = map_auth_status(status) { return Err((status, vec![], auth_err)); }
    let body: CfEnvelope<serde_json::Value> = resp.json().await
        .map_err(|e| (status, vec![], format!("PARSE_ERROR: {e}")))?;
    if status.is_success() && body.success { return Ok(()); }
    let msg = format!("WORKER_UPLOAD_FAILED: {}", format_cf_errors(&body.errors, status));
    Err((status, body.errors, msg))
}

async fn wait_for_health(client: &Client, health_url: &str) -> bool {
    for attempt in 0..HEALTH_POLL_ATTEMPTS {
        if let Ok(r) = client.get(health_url).send().await {
            if r.status() == StatusCode::OK {
                return true;
            }
        }
        if attempt + 1 < HEALTH_POLL_ATTEMPTS {
            tokio::time::sleep(Duration::from_millis(HEALTH_POLL_DELAY_MS)).await;
        }
    }
    false
}

#[tauri::command]
pub async fn deploy_cloudflare_worker(api_token: String) -> Result<CfDeployResult, String> {
    let token = api_token.trim();
    if token.is_empty() { return Err("INVALID_TOKEN".to_string()); }
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = Client::builder().timeout(Duration::from_secs(30)).build()
        .map_err(|e| format!("HTTP_CLIENT_ERROR: {e}"))?;
    let account_id = resolve_account_id(&client, token).await?;
    let subdomain = resolve_or_create_subdomain(&client, token, &account_id).await?;
    let exists = worker_script_exists(&client, token, &account_id).await?;

    let mut updated = exists;
    if exists {
        upload_worker_script(&client, token, &account_id, false).await.map_err(|(_s, _e, m)| m)?;
    } else if let Err((status, errors, err_msg)) = upload_worker_script(&client, token, &account_id, true).await {
        if should_retry_without_migrations(status, &errors) {
            updated = true;
            upload_worker_script(&client, token, &account_id, false).await.map_err(|(_s, _e, m)| m)?;
        } else {
            return Err(err_msg);
        }
    }

    let enable_url = format!("{CF_API_BASE}/accounts/{account_id}/workers/scripts/{WORKER_NAME}/subdomain");
    let enable_resp = client.post(enable_url).bearer_auth(token)
        .json(&serde_json::json!({ "enabled": true })).send().await.map_err(|e| format!("NETWORK_ERROR: {e}"))?;
    let enable_status = enable_resp.status();
    if let Some(auth_err) = map_auth_status(enable_status) { return Err(auth_err); }
    let enable_err = if !enable_status.is_success() {
        let detail = enable_resp.json::<CfEnvelope<serde_json::Value>>().await
            .map(|b| format_cf_errors(&b.errors, enable_status)).unwrap_or_else(|_| format!("HTTP {}", enable_status.as_u16()));
        Some(format!("SUBDOMAIN_ENABLE_FAILED: {detail}"))
    } else { None };

    let server_url = format_worker_url(&subdomain);
    let health_url = format!("{server_url}/api/health");
    let healthy = wait_for_health(&client, &health_url).await;
    if !healthy { if let Some(err) = enable_err { return Err(err); } }
    Ok(CfDeployResult { server_url, subdomain, updated })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_includes_and_omits_migrations() {
        let with_mig = build_deploy_metadata(true);
        assert_eq!(with_mig["main_module"], "index.mjs");
        assert_eq!(with_mig["migrations"]["new_tag"], "v1");
        assert_eq!(with_mig["bindings"].as_array().map(|a| a.len()), Some(2));
        assert!(build_deploy_metadata(false).get("migrations").is_none());
    }

    #[test]
    fn detects_already_applied_migration_errors() {
        let applied = vec![CfApiError {
            code: Some(10073),
            message: Some("Cannot apply new-sqlite-class migration: tag v1 already exists".into()),
        }];
        assert!(is_migration_already_applied_error(&applied));
        let perm = vec![CfApiError {
            code: Some(10000),
            message: Some("Authentication error: permission denied".into()),
        }];
        assert!(!is_migration_already_applied_error(&perm));
    }

    #[test]
    fn retries_without_migrations_on_non_auth_bad_request_or_applied_error() {
        let applied = vec![CfApiError {
            code: Some(10073),
            message: Some("Cannot apply new-sqlite-class migration: tag v1 already exists".into()),
        }];
        assert!(should_retry_without_migrations(StatusCode::BAD_REQUEST, &applied));
        assert!(should_retry_without_migrations(StatusCode::CONFLICT, &applied));
        assert!(should_retry_without_migrations(StatusCode::BAD_REQUEST, &[]));
        assert!(!should_retry_without_migrations(StatusCode::UNAUTHORIZED, &applied));
        assert!(!should_retry_without_migrations(StatusCode::FORBIDDEN, &[]));
        assert!(!should_retry_without_migrations(StatusCode::INTERNAL_SERVER_ERROR, &[]));
    }

    #[test]
    fn generates_valid_subdomain_candidates_and_urls() {
        let (c1, c2) = (generate_subdomain_candidate(0), generate_subdomain_candidate(1));
        assert!(c1.starts_with("kordon-") && c1.len() == 13);
        assert!(c1[7..].chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
        assert_ne!(c1, c2);
        assert_eq!(format_worker_url("kordon-abc123"), "https://kordon-worker.kordon-abc123.workers.dev");
    }
}
