use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use serde::Serialize;
use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Postgres, Transaction};
use url::Url;
use uuid::Uuid;

use crate::config::{AppConfig, AUTH_ROLE, RUNTIME_ROLE};
use crate::error::{map_sqlx_error, AppError};
use crate::routes::auth_rate_limit::AuthRateLimiter;
use crate::routes::mcp::McpRateLimiter;
use crate::routes::oauth::OAuthRateLimiter;
use crate::security::{derive_jwt_key, sign_user_context, DB_CTX_TTL_SECS};

#[derive(Clone)]
pub struct AppState {
    /// Connects ONLY as `moduiq_auth` (register, login, refresh, verify, reset, onboard, accept invite).
    pub auth_pool: PgPool,
    /// Connects ONLY as `moduiq_runtime` (all tenant-scoped queries MUST use `with_tenant_tx`).
    pub runtime_pool: PgPool,
    pub config: AppConfig,
    pub jwt_secret: Vec<u8>,
    pub auth_rate_limiter: Arc<AuthRateLimiter>,
    pub oauth_rate_limiter: Arc<OAuthRateLimiter>,
    pub mcp_rate_limiter: Arc<McpRateLimiter>,
}

#[derive(Debug, Serialize)]
pub struct PoolHealth {
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<&'static str>,
}

#[derive(Debug, thiserror::Error)]
pub enum DbInitError {
    #[error("failed to connect {pool_name} pool")]
    Connect {
        pool_name: &'static str,
        #[source]
        source: sqlx::Error,
    },
    #[error("role safety check failed for {pool_name}: {reason}")]
    RoleCheck {
        pool_name: &'static str,
        reason: String,
    },
}

impl AppState {
    pub async fn init(config: AppConfig) -> Result<Self, DbInitError> {
        let auth_pool = build_pool(&config.auth_database_url, "auth_pool").await?;
        let runtime_pool = build_pool(&config.runtime_database_url, "runtime_pool").await?;

        verify_pool_role(&auth_pool, "auth_pool", AUTH_ROLE).await?;
        verify_pool_role(&runtime_pool, "runtime_pool", RUNTIME_ROLE).await?;

        let jwt_secret = derive_jwt_key(&config.hmac_secret_bytes);

        Ok(Self {
            auth_pool,
            runtime_pool,
            config,
            jwt_secret,
            auth_rate_limiter: Arc::new(AuthRateLimiter::default_limits()),
            oauth_rate_limiter: Arc::new(OAuthRateLimiter::default_limits()),
            mcp_rate_limiter: Arc::new(McpRateLimiter::default_limits()),
        })
    }

    pub async fn check_pool(&self, pool: &PgPool, expected_role: &'static str) -> PoolHealth {
        let check = tokio::time::timeout(Duration::from_secs(5), query_role_flags(pool)).await;

        match check {
            Ok(Ok((role, bypass_rls, is_super)))
                if role == expected_role && !bypass_rls && !is_super =>
            {
                PoolHealth {
                    status: "ok",
                    role: Some(expected_role),
                }
            }
            Ok(Ok(_)) => {
                tracing::error!(expected_role, "health check detected unexpected role flags");
                PoolHealth {
                    status: "error",
                    role: None,
                }
            }
            Ok(Err(err)) => {
                tracing::error!(expected_role, error = %err, "health check database query failed");
                PoolHealth {
                    status: "error",
                    role: None,
                }
            }
            Err(_) => {
                tracing::error!(expected_role, "health check database query timed out");
                PoolHealth {
                    status: "error",
                    role: None,
                }
            }
        }
    }
}

/// Execute tenant-scoped work on `runtime_pool` inside a `READ COMMITTED` transaction
/// protected by HMAC-SHA256-signed `security.begin_context(...)`.
///
/// Per `AGENTS.md` Rule 3, NO ad-hoc tenant queries may bypass this helper.
pub async fn with_tenant_tx<F, R>(
    state: &AppState,
    user_id: Uuid,
    tenant_id: Uuid,
    f: F,
) -> Result<R, AppError>
where
    for<'c> F: FnOnce(
        &'c mut Transaction<'_, Postgres>,
    ) -> Pin<Box<dyn Future<Output = Result<R, AppError>> + Send + 'c>>,
{
    let exp = Utc::now().timestamp() + DB_CTX_TTL_SECS;
    let sig = sign_user_context(&state.config.hmac_secret_bytes, user_id, tenant_id, exp);

    with_signed_context_tx(
        state,
        &state.config.hmac_key_id,
        user_id,
        tenant_id,
        exp,
        &sig,
        f,
    )
    .await
}

/// Lower-level transaction helper accepting explicit context signing inputs (used by `with_tenant_tx`
/// and negative-path security tests proving invalid/missing signatures fail closed).
pub async fn with_signed_context_tx<F, R>(
    state: &AppState,
    key_id: &str,
    user_id: Uuid,
    tenant_id: Uuid,
    exp: i64,
    sig: &str,
    f: F,
) -> Result<R, AppError>
where
    for<'c> F: FnOnce(
        &'c mut Transaction<'_, Postgres>,
    ) -> Pin<Box<dyn Future<Output = Result<R, AppError>> + Send + 'c>>,
{
    let mut tx = state.runtime_pool.begin().await.map_err(map_sqlx_error)?;

    sqlx::query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

    sqlx::query("SELECT security.begin_context($1, $2, $3, $4, $5)")
        .bind(key_id)
        .bind(user_id)
        .bind(tenant_id)
        .bind(exp)
        .bind(sig)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

    let result = f(&mut tx).await;
    match result {
        Ok(value) => {
            tx.commit().await.map_err(map_sqlx_error)?;
            Ok(value)
        }
        Err(err) => {
            let _ = tx.rollback().await;
            Err(err)
        }
    }
}

async fn build_pool(url: &str, pool_name: &'static str) -> Result<PgPool, DbInitError> {
    let normalized = strip_unsupported_sqlx_params(url);
    PgPoolOptions::new()
        .max_connections(8)
        .acquire_timeout(Duration::from_secs(10))
        .idle_timeout(Duration::from_secs(300))
        .connect(&normalized)
        .await
        .map_err(|source| DbInitError::Connect { pool_name, source })
}

// sqlx does not implement SCRAM channel_binding; drop it if present so Neon URLs always parse cleanly.
fn strip_unsupported_sqlx_params(raw_url: &str) -> String {
    let Ok(mut parsed) = Url::parse(raw_url) else {
        return raw_url.to_string();
    };
    let filtered: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(k, _)| k != "channel_binding")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    parsed.query_pairs_mut().clear().extend_pairs(filtered);
    parsed.to_string()
}

async fn query_role_flags(pool: &PgPool) -> Result<(String, bool, bool), sqlx::Error> {
    sqlx::query_as(
        "SELECT current_user::text, r.rolbypassrls, r.rolsuper \
         FROM pg_roles r \
         WHERE r.rolname = current_user",
    )
    .fetch_one(pool)
    .await
}

async fn verify_pool_role(
    pool: &PgPool,
    pool_name: &'static str,
    expected_role: &'static str,
) -> Result<(), DbInitError> {
    let (actual_role, bypass_rls, is_super) = query_role_flags(pool)
        .await
        .map_err(|source| DbInitError::Connect { pool_name, source })?;

    if actual_role != expected_role {
        return Err(DbInitError::RoleCheck {
            pool_name,
            reason: format!("expected role {expected_role}, got {actual_role}"),
        });
    }
    if bypass_rls {
        return Err(DbInitError::RoleCheck {
            pool_name,
            reason: format!("role {actual_role} must not have BYPASSRLS"),
        });
    }
    if is_super {
        return Err(DbInitError::RoleCheck {
            pool_name,
            reason: format!("role {actual_role} must not be SUPERUSER"),
        });
    }
    Ok(())
}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        map_sqlx_error(err)
    }
}
