use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

struct AdProviderSpec {
    provider: &'static str,
    label: &'static str,
    client_id_env: &'static str,
    auth_base_url: &'static str,
    scope: &'static str,
}

const AD_PROVIDERS: &[AdProviderSpec] = &[
    AdProviderSpec {
        provider: "meta_ads",
        label: "Meta Ads (Facebook & Instagram)",
        client_id_env: "META_ADS_APP_ID",
        auth_base_url: "https://www.facebook.com/v20.0/dialog/oauth",
        scope: "ads_read,ads_management,leads_retrieval",
    },
    AdProviderSpec {
        provider: "google_ads",
        label: "Google Ads",
        client_id_env: "GOOGLE_ADS_CLIENT_ID",
        auth_base_url: "https://accounts.google.com/o/oauth2/v2/auth",
        scope: "https://www.googleapis.com/auth/adwords",
    },
    AdProviderSpec {
        provider: "tiktok_ads",
        label: "TikTok Ads",
        client_id_env: "TIKTOK_ADS_APP_ID",
        auth_base_url: "https://ads.tiktok.com/marketing_api/auth",
        scope: "ad.read,lead.read",
    },
    AdProviderSpec {
        provider: "linkedin_ads",
        label: "LinkedIn Ads",
        client_id_env: "LINKEDIN_ADS_CLIENT_ID",
        auth_base_url: "https://www.linkedin.com/oauth/v2/authorization",
        scope: "r_ads,r_ads_reporting",
    },
    AdProviderSpec {
        provider: "snapchat_ads",
        label: "Snapchat Ads",
        client_id_env: "SNAPCHAT_ADS_CLIENT_ID",
        auth_base_url: "https://accounts.snapchat.com/accounts/oauth2/auth",
        scope: "snapchat-marketing-api",
    },
];

fn find_provider(provider: &str) -> Option<&'static AdProviderSpec> {
    AD_PROVIDERS.iter().find(|p| p.provider == provider)
}

#[derive(Debug, sqlx::FromRow)]
struct AdAccountRow {
    provider: String,
    status: String,
    connection_mode: String,
    account_label: String,
    external_account_id: Option<String>,
    connected_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct AdAccountDto {
    pub provider: &'static str,
    pub label: &'static str,
    pub status: String,
    pub connection_mode: String,
    pub oauth_configured: bool,
    pub account_label: String,
    pub external_account_id: Option<String>,
    pub connected_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct ConnectAdAccountResponse {
    pub provider: &'static str,
    pub status: &'static str,
    pub connection_mode: &'static str,
    pub oauth_configured: bool,
    /// Present only when the platform's OAuth client ID env var is configured on the server.
    pub redirect_url: Option<String>,
    pub message: String,
}

fn read_client_id(env_name: &str) -> Option<String> {
    std::env::var(env_name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                use std::fmt::Write;
                let _ = write!(&mut out, "%{b:02X}");
            }
        }
    }
    out
}

fn build_oauth_redirect_url(spec: &AdProviderSpec, client_id: &str, tenant_id: Uuid) -> String {
    let app_origin = std::env::var("NEXT_PUBLIC_APP_URL")
        .unwrap_or_else(|_| "http://localhost:3000".to_string());
    let redirect_uri = format!("{}/ads?connected={}", app_origin.trim_end_matches('/'), spec.provider);
    let state = Uuid::new_v4().simple().to_string();
    format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}_{}",
        spec.auth_base_url,
        pct_encode(client_id),
        pct_encode(&redirect_uri),
        pct_encode(spec.scope),
        tenant_id.simple(),
        state
    )
}

pub async fn list_ad_accounts(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<AdAccountDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            sqlx::query_as::<_, AdAccountRow>(
                "SELECT provider, status, connection_mode, account_label, external_account_id, connected_at \
                 FROM crm.ad_accounts",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    let out = AD_PROVIDERS
        .iter()
        .map(|spec| {
            let found = rows.iter().find(|r| r.provider == spec.provider);
            let oauth_configured = read_client_id(spec.client_id_env).is_some();
            AdAccountDto {
                provider: spec.provider,
                label: spec.label,
                status: found.map_or_else(|| "disconnected".to_string(), |r| r.status.clone()),
                connection_mode: found.map_or_else(
                    || {
                        if oauth_configured {
                            "oauth_live".to_string()
                        } else {
                            "sandbox".to_string()
                        }
                    },
                    |r| r.connection_mode.clone(),
                ),
                oauth_configured,
                account_label: found.map_or_else(String::new, |r| r.account_label.clone()),
                external_account_id: found.and_then(|r| r.external_account_id.clone()),
                connected_at: found.and_then(|r| r.connected_at),
            }
        })
        .collect();

    Ok(Json(out))
}

pub async fn connect_ad_account(
    State(state): State<AppState>,
    user: TenantUser,
    Path(provider): Path<String>,
) -> Result<Json<ConnectAdAccountResponse>, AppError> {
    let key = provider.trim().to_lowercase();
    let spec = find_provider(&key)
        .ok_or_else(|| AppError::bad_request("Unsupported ad platform."))?;

    if let Some(client_id) = read_client_id(spec.client_id_env) {
        let redirect_url = build_oauth_redirect_url(spec, &client_id, user.tenant_id);
        return Ok(Json(ConnectAdAccountResponse {
            provider: spec.provider,
            status: "redirect_required",
            connection_mode: "oauth_live",
            oauth_configured: true,
            redirect_url: Some(redirect_url),
            message: format!("Redirecting to {} to authorize access.", spec.label),
        }));
    }

    // No server OAuth app ID configured yet: connect transparently in sandbox mode so the
    // full CRM ad workflow works immediately with zero API keys pasted by the user.
    let tid = user.tenant_id;
    let uid = user.user_id;
    let prov = spec.provider;
    let acct_label = format!("{} (Sandbox)", spec.label);
    let ext_id = format!("sbx_{}", &Uuid::new_v4().simple().to_string()[..10]);

    with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.ad_accounts \
                 (tenant_id, provider, status, connection_mode, account_label, external_account_id, connected_by, connected_at) \
                 VALUES ($1, $2, 'connected', 'sandbox', $3, $4, $5, NOW()) \
                 ON CONFLICT (tenant_id, provider) DO UPDATE SET \
                    status = 'connected', \
                    connection_mode = 'sandbox', \
                    account_label = EXCLUDED.account_label, \
                    external_account_id = EXCLUDED.external_account_id, \
                    connected_by = EXCLUDED.connected_by, \
                    connected_at = NOW()",
            )
            .bind(tid)
            .bind(prov)
            .bind(&acct_label)
            .bind(&ext_id)
            .bind(uid)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    Ok(Json(ConnectAdAccountResponse {
        provider: spec.provider,
        status: "connected",
        connection_mode: "sandbox",
        oauth_configured: false,
        redirect_url: None,
        message: format!(
            "Connected {} in Sandbox mode. Set {} on the server to enable live OAuth sign-in.",
            spec.label, spec.client_id_env
        ),
    }))
}

pub async fn disconnect_ad_account(
    State(state): State<AppState>,
    user: TenantUser,
    Path(provider): Path<String>,
) -> Result<Json<ConnectAdAccountResponse>, AppError> {
    let key = provider.trim().to_lowercase();
    let spec = find_provider(&key)
        .ok_or_else(|| AppError::bad_request("Unsupported ad platform."))?;
    let tid = user.tenant_id;
    let uid = user.user_id;
    let prov = spec.provider;

    with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query(
                "UPDATE crm.ad_accounts SET status = 'disconnected', external_account_id = NULL, connected_at = NULL \
                 WHERE tenant_id = $1 AND provider = $2",
            )
            .bind(tid)
            .bind(prov)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    Ok(Json(ConnectAdAccountResponse {
        provider: spec.provider,
        status: "disconnected",
        connection_mode: "sandbox",
        oauth_configured: read_client_id(spec.client_id_env).is_some(),
        redirect_url: None,
        message: format!("Disconnected {}.", spec.label),
    }))
}
