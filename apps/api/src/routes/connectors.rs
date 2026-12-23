use std::collections::HashSet;
use std::net::IpAddr;

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::Sha256;
use url::Url;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

type HmacSha256 = Hmac<Sha256>;

const VALID_PROVIDERS: &[&str] = &[
    "slack",
    "notion",
    "linear",
    "n8n",
    "custom_mcp",
    "gmail",
    "google_calendar",
    "google_drive",
    "github",
    "hubspot",
    "salesforce",
    "jira",
    "asana",
    "trello",
    "stripe",
    "shopify",
    "zapier",
    "airtable",
];
const VALID_STATUSES: &[&str] = &["active", "paused", "error"];

#[derive(Debug, Serialize)]
pub struct ConnectorDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub provider: String,
    pub display_name: String,
    pub endpoint_url: String,
    pub status: String,
    pub enabled_tools: Vec<String>,
    pub has_secret: bool,
    pub last_tested_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateConnectorRequest {
    pub provider: String,
    pub display_name: String,
    pub endpoint_url: String,
    #[serde(default)]
    pub enabled_tools: Vec<String>,
    /// Optional API/OAuth bearer token — encrypted with AES-256-GCM before storage and NEVER returned.
    pub secret_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateConnectorRequest {
    pub display_name: Option<String>,
    pub endpoint_url: Option<String>,
    pub status: Option<String>,
    pub enabled_tools: Option<Vec<String>>,
    /// Optional replacement secret to rotate encrypted credential.
    pub secret_token: Option<String>,
}

#[derive(sqlx::FromRow)]
struct ConnectorRow {
    id: Uuid,
    tenant_id: Uuid,
    provider: String,
    display_name: String,
    endpoint_url: String,
    status: String,
    enabled_tools: Vec<String>,
    last_tested_at: Option<DateTime<Utc>>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

/// Derive a domain-separated 256-bit AES-GCM vault key from the configured HMAC master secret.
fn derive_vault_key(hmac_secret_bytes: &[u8]) -> [u8; 32] {
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(hmac_secret_bytes).expect("HMAC accepts any key length");
    mac.update(b"moduiq|connector-vault|v1");
    let out = mac.finalize().into_bytes();
    let mut key = [0u8; 32];
    key.copy_from_slice(&out[..32]);
    key
}

/// Encrypt a connector secret bound to `(tenant_id, connection_id)` via AAD.
fn encrypt_secret(
    hmac_secret_bytes: &[u8],
    tenant_id: Uuid,
    connection_id: Uuid,
    plaintext: &str,
) -> Result<(String, String), AppError> {
    let key = derive_vault_key(hmac_secret_bytes);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| AppError::internal())?;
    let mut nonce_bytes = [0u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let aad = format!("{tenant_id}|{connection_id}");
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| AppError::internal())?;
    Ok((hex::encode(nonce_bytes), STANDARD.encode(ciphertext)))
}

fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || (o[0] == 100 && (64..=127).contains(&o[1])) // CGNAT 100.64.0.0/10
        }
        IpAddr::V6(v6) => {
            let seg = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg[0] & 0xfe00) == 0xfc00 // fc00::/7 ULA
                || (seg[0] & 0xffc0) == 0xfe80 // fe80::/10 link-local
        }
    }
}

/// Strict SSRF guard for outbound MCP/webhook URLs.
/// Requires `https://`, forbids embedded creds, and rejects loopback/private/metadata hosts & IPs.
pub fn validate_outbound_https_url(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.len() < 10 || trimmed.len() > 500 {
        return Err(AppError::bad_request("Endpoint URL must be 10..=500 characters."));
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| AppError::bad_request("Invalid endpoint URL."))?;
    if parsed.scheme() != "https" {
        return Err(AppError::bad_request(
            "Only https:// endpoints are allowed for outbound connectors.",
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::bad_request(
            "Embedded credentials in URLs are forbidden.",
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::bad_request("Endpoint URL must include a host."))?
        .to_lowercase();

    if host == "localhost"
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host == "metadata.google.internal"
    {
        return Err(AppError::bad_request(
            "Internal or loopback hosts are blocked by SSRF policy.",
        ));
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if is_private_ip(ip) {
            return Err(AppError::bad_request(
                "Private, loopback, and cloud metadata IP addresses are blocked.",
            ));
        }
    }

    Ok(parsed.to_string())
}

fn clean_tools(tools: Vec<String>) -> Result<Vec<String>, AppError> {
    if tools.len() > 40 {
        return Err(AppError::bad_request("Too many tools in allowlist (max 40)."));
    }
    let mut out = Vec::new();
    for t in tools {
        let trimmed = t.trim().to_string();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.len() > 64
            || !trimmed
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
        {
            return Err(AppError::bad_request("Invalid tool name in allowlist."));
        }
        if !out.contains(&trimmed) {
            out.push(trimmed);
        }
    }
    Ok(out)
}

/// Lists sanitized outbound connector metadata for the active tenant (never returns secrets!).
pub async fn list_connectors(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<ConnectorDto>>, AppError> {
    let items = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('connectors:manage')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, ConnectorRow>(
                "SELECT id, tenant_id, provider, display_name, endpoint_url, status, \
                        enabled_tools, last_tested_at, created_at, updated_at \
                 FROM integrations.tenant_connections \
                 ORDER BY created_at DESC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let secret_ids: Vec<Uuid> =
                sqlx::query_scalar("SELECT connection_id FROM security.list_connections_has_secret()")
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            let has_secret_set: HashSet<Uuid> = secret_ids.into_iter().collect();

            Ok(rows
                .into_iter()
                .map(|r| ConnectorDto {
                    has_secret: has_secret_set.contains(&r.id),
                    id: r.id,
                    tenant_id: r.tenant_id,
                    provider: r.provider,
                    display_name: r.display_name,
                    endpoint_url: r.endpoint_url,
                    status: r.status,
                    enabled_tools: r.enabled_tools,
                    last_tested_at: r.last_tested_at,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                })
                .collect())
        })
    })
    .await?;

    Ok(Json(items))
}

/// Registers an outbound connector with SSRF protection and AES-256-GCM encrypted credential vault.
pub async fn create_connector(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateConnectorRequest>,
) -> Result<(StatusCode, Json<ConnectorDto>), AppError> {
    let provider = req.provider.trim().to_lowercase();
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::bad_request("Unsupported connector provider."));
    }
    let display_name = req.display_name.trim().to_string();
    if display_name.is_empty() || display_name.len() > 80 {
        return Err(AppError::bad_request("Display name must be 1..=80 characters."));
    }
    let endpoint_url = validate_outbound_https_url(&req.endpoint_url)?;
    let tools = clean_tools(req.enabled_tools)?;
    let secret_opt = req
        .secret_token
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tid = user.tenant_id;
    let uid = user.user_id;
    let master_key = state.config.hmac_secret_bytes.clone();
    let key_id = state.config.hmac_key_id.clone();

    let dto = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('connectors:manage')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, ConnectorRow>(
                "INSERT INTO integrations.tenant_connections \
                 (tenant_id, provider, display_name, endpoint_url, status, enabled_tools, created_by) \
                 VALUES ($1, $2, $3, $4, 'active', $5, $6) \
                 RETURNING id, tenant_id, provider, display_name, endpoint_url, status, \
                           enabled_tools, last_tested_at, created_at, updated_at",
            )
            .bind(tid)
            .bind(&provider)
            .bind(&display_name)
            .bind(&endpoint_url)
            .bind(&tools)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut has_secret = false;
            if let Some(ref secret) = secret_opt {
                let (nonce_hex, ciphertext_b64) = encrypt_secret(&master_key, tid, row.id, secret)?;
                sqlx::query("SELECT security.upsert_connector_secret($1, $2, $3, $4)")
                    .bind(row.id)
                    .bind(&key_id)
                    .bind(&nonce_hex)
                    .bind(&ciphertext_b64)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                has_secret = true;
            }

            sqlx::query("SELECT security.write_connector_audit('connector.create', $1, $2)")
                .bind(row.id.to_string())
                .bind(json!({ "provider": row.provider, "display_name": row.display_name, "has_secret": has_secret }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(ConnectorDto {
                id: row.id,
                tenant_id: row.tenant_id,
                provider: row.provider,
                display_name: row.display_name,
                endpoint_url: row.endpoint_url,
                status: row.status,
                enabled_tools: row.enabled_tools,
                has_secret,
                last_tested_at: row.last_tested_at,
                created_at: row.created_at,
                updated_at: row.updated_at,
            })
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(dto)))
}

/// Updates connector metadata, tool allowlist, status, or rotates its encrypted secret.
pub async fn update_connector(
    State(state): State<AppState>,
    user: TenantUser,
    Path(conn_id): Path<Uuid>,
    Json(req): Json<UpdateConnectorRequest>,
) -> Result<Json<ConnectorDto>, AppError> {
    let endpoint_url = match req.endpoint_url {
        Some(ref u) => Some(validate_outbound_https_url(u)?),
        None => None,
    };
    if let Some(ref st) = req.status {
        if !VALID_STATUSES.contains(&st.as_str()) {
            return Err(AppError::bad_request("Invalid connector status."));
        }
    }
    let tools = match req.enabled_tools {
        Some(list) => Some(clean_tools(list)?),
        None => None,
    };
    let display_name = req
        .display_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let secret_opt = req
        .secret_token
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let tid = user.tenant_id;
    let uid = user.user_id;
    let master_key = state.config.hmac_secret_bytes.clone();
    let key_id = state.config.hmac_key_id.clone();

    let dto = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('connectors:manage')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, ConnectorRow>(
                "UPDATE integrations.tenant_connections SET \
                    display_name = COALESCE($2, display_name), \
                    endpoint_url = COALESCE($3, endpoint_url), \
                    status = COALESCE($4, status), \
                    enabled_tools = COALESCE($5, enabled_tools) \
                 WHERE id = $1 \
                 RETURNING id, tenant_id, provider, display_name, endpoint_url, status, \
                           enabled_tools, last_tested_at, created_at, updated_at",
            )
            .bind(conn_id)
            .bind(display_name)
            .bind(endpoint_url)
            .bind(req.status)
            .bind(tools)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .ok_or_else(AppError::not_found)?;

            if let Some(ref secret) = secret_opt {
                let (nonce_hex, ciphertext_b64) = encrypt_secret(&master_key, tid, row.id, secret)?;
                sqlx::query("SELECT security.upsert_connector_secret($1, $2, $3, $4)")
                    .bind(row.id)
                    .bind(&key_id)
                    .bind(&nonce_hex)
                    .bind(&ciphertext_b64)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            let secret_ids: Vec<Uuid> =
                sqlx::query_scalar("SELECT connection_id FROM security.list_connections_has_secret()")
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            let has_secret = secret_ids.contains(&row.id);

            sqlx::query("SELECT security.write_connector_audit('connector.update', $1, $2)")
                .bind(row.id.to_string())
                .bind(json!({ "status": row.status, "rotated_secret": secret_opt.is_some() }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(ConnectorDto {
                id: row.id,
                tenant_id: row.tenant_id,
                provider: row.provider,
                display_name: row.display_name,
                endpoint_url: row.endpoint_url,
                status: row.status,
                enabled_tools: row.enabled_tools,
                has_secret,
                last_tested_at: row.last_tested_at,
                created_at: row.created_at,
                updated_at: row.updated_at,
            })
        })
    })
    .await?;

    Ok(Json(dto))
}

/// Disconnects an outbound connector and deletes its encrypted secret.
pub async fn delete_connector(
    State(state): State<AppState>,
    user: TenantUser,
    Path(conn_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let deleted: bool = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let ok: bool = sqlx::query_scalar("SELECT security.delete_connector($1)")
                .bind(conn_id)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(ok)
        })
    })
    .await?;

    if !deleted {
        return Err(AppError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssrf_guard_blocks_http_loopback_private_and_metadata() {
        assert!(validate_outbound_https_url("http://mcp.slack.com/mcp").is_err());
        assert!(validate_outbound_https_url("https://localhost/mcp").is_err());
        assert!(validate_outbound_https_url("https://127.0.0.1/mcp").is_err());
        assert!(validate_outbound_https_url("https://169.254.169.254/latest").is_err());
        assert!(validate_outbound_https_url("https://10.0.0.5/mcp").is_err());
        assert!(validate_outbound_https_url("https://192.168.1.10/mcp").is_err());
        assert!(validate_outbound_https_url("https://user:pass@mcp.example.com/mcp").is_err());
        assert!(validate_outbound_https_url("https://metadata.google.internal/").is_err());
        assert!(validate_outbound_https_url("https://mcp.notion.com/mcp").is_ok());
    }
}
