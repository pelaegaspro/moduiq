use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::AppState;
use crate::error::{map_sqlx_error, AppError};
use crate::security::{
    generate_opaque_token, hash_opaque_token, hash_password, mint_access_token, verify_password,
    ACCESS_TOKEN_TTL_MINUTES, EMAIL_VERIFY_TTL_HOURS, REFRESH_TOKEN_TTL_DAYS,
};

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub email: String,
    pub password: String,
    pub full_name: String,
}

#[derive(Debug, Serialize)]
pub struct RegisterResponse {
    pub user_id: Uuid,
    pub email_verification_required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_verification_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct VerifyEmailRequest {
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct VerifyEmailResponse {
    pub verified: bool,
    pub user_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub tenant_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MembershipSummary {
    pub tenant_id: Uuid,
    pub tenant_name: String,
    pub tenant_slug: String,
    pub role_id: Uuid,
    pub role_name: String,
}

#[derive(Debug, Serialize)]
pub struct AuthTokenResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub user_id: Uuid,
    pub active_tenant_id: Option<Uuid>,
    pub memberships: Vec<MembershipSummary>,
}

#[derive(Debug, Deserialize)]
pub struct RefreshRequest {
    pub refresh_token: String,
    #[serde(default)]
    pub tenant_id: Option<Uuid>,
}

fn include_dev_tokens() -> bool {
    matches!(
        std::env::var("MODUIQ_ENV").as_deref(),
        Ok("dev") | Ok("development") | Ok("test")
    )
}

pub async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<RegisterResponse>), AppError> {
    let email = req.email.trim().to_lowercase();
    let full_name = req.full_name.trim().to_string();

    if email.is_empty() || !email.contains('@') {
        return Err(AppError::bad_request("A valid email address is required."));
    }
    if req.password.len() < 12 {
        return Err(AppError::bad_request(
            "Password must be at least 12 characters long.",
        ));
    }
    if full_name.is_empty() || full_name.len() > 120 {
        return Err(AppError::bad_request("Full name is required."));
    }

    let password_hash = tokio::task::spawn_blocking(move || hash_password(&req.password))
        .await
        .map_err(|_| AppError::internal())?
        .map_err(|_| AppError::internal())?;

    let user_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT security.register_user($1::text::extensions.citext, $2, $3)",
    )
    .bind(&email)
    .bind(&password_hash)
    .bind(&full_name)
    .fetch_one(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let user_id = user_id.ok_or_else(|| AppError::conflict("An account with this email already exists."))?;

    let raw_token = generate_opaque_token();
    let token_hash = hash_opaque_token(&raw_token);
    let expires_at = Utc::now() + Duration::hours(EMAIL_VERIFY_TTL_HOURS);

    sqlx::query_scalar::<_, Uuid>(
        "SELECT security.create_email_verification_token($1, $2, $3)",
    )
    .bind(user_id)
    .bind(&token_hash)
    .bind(expires_at)
    .fetch_one(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    Ok((
        StatusCode::CREATED,
        Json(RegisterResponse {
            user_id,
            email_verification_required: true,
            dev_verification_token: include_dev_tokens().then_some(raw_token),
        }),
    ))
}

pub async fn verify_email(
    State(state): State<AppState>,
    Json(req): Json<VerifyEmailRequest>,
) -> Result<Json<VerifyEmailResponse>, AppError> {
    let token = req.token.trim();
    if token.is_empty() {
        return Err(AppError::bad_request("Verification token is required."));
    }

    let token_hash = hash_opaque_token(token);
    let user_id: Option<Uuid> =
        sqlx::query_scalar("SELECT security.consume_email_verification($1)")
            .bind(&token_hash)
            .fetch_one(&state.auth_pool)
            .await
            .map_err(map_sqlx_error)?;

    let user_id =
        user_id.ok_or_else(|| AppError::bad_request("Invalid or expired verification token."))?;

    Ok(Json(VerifyEmailResponse {
        verified: true,
        user_id,
    }))
}

pub async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> Result<Json<AuthTokenResponse>, AppError> {
    let email = req.email.trim().to_lowercase();
    if email.is_empty() || req.password.is_empty() {
        return Err(AppError::unauthorized());
    }

    let row: Option<(Uuid, String, bool, String, Option<chrono::DateTime<Utc>>)> =
        sqlx::query_as(
            "SELECT id, password_hash, is_super_admin, status, email_verified_at \
             FROM security.lookup_user_for_login($1::text::extensions.citext)",
        )
        .bind(&email)
        .fetch_optional(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let (user_id, password_hash, _is_super_admin, _status, _verified_at) =
        row.ok_or_else(AppError::unauthorized)?;

    let pw = req.password;
    let hash_clone = password_hash;
    let ok = tokio::task::spawn_blocking(move || verify_password(&pw, &hash_clone))
        .await
        .map_err(|_| AppError::internal())?;
    if !ok {
        return Err(AppError::unauthorized());
    }

    let memberships = list_memberships(&state, user_id).await?;
    let active_tenant_id = select_active_tenant(&memberships, req.tenant_id)?;

    let family_id = Uuid::new_v4();
    let refresh_token = generate_opaque_token();
    let refresh_hash = hash_opaque_token(&refresh_token);
    let refresh_exp = Utc::now() + Duration::days(REFRESH_TOKEN_TTL_DAYS);

    sqlx::query_scalar::<_, Uuid>("SELECT security.issue_refresh_token($1, $2, $3, $4)")
        .bind(user_id)
        .bind(family_id)
        .bind(&refresh_hash)
        .bind(refresh_exp)
        .fetch_one(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let access_token = mint_access_token(&state.jwt_secret, user_id, active_tenant_id)
        .map_err(|_| AppError::internal())?;

    Ok(Json(AuthTokenResponse {
        access_token,
        refresh_token,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
        user_id,
        active_tenant_id,
        memberships,
    }))
}

pub async fn refresh(
    State(state): State<AppState>,
    Json(req): Json<RefreshRequest>,
) -> Result<Json<AuthTokenResponse>, AppError> {
    let old_token = req.refresh_token.trim();
    if old_token.is_empty() {
        return Err(AppError::unauthorized());
    }

    let old_hash = hash_opaque_token(old_token);
    let new_refresh_token = generate_opaque_token();
    let new_hash = hash_opaque_token(&new_refresh_token);
    let new_exp = Utc::now() + Duration::days(REFRESH_TOKEN_TTL_DAYS);

    // Returns 0 rows on unknown, expired, revoked, or reused tokens (and revokes family on reuse).
    let rotated: Option<(Uuid, Uuid, Uuid)> = sqlx::query_as(
        "SELECT new_id, user_id, family_id \
         FROM security.rotate_refresh_token($1, $2, $3)",
    )
    .bind(&old_hash)
    .bind(&new_hash)
    .bind(new_exp)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let (_new_id, user_id, _family_id) = rotated.ok_or_else(AppError::unauthorized)?;

    let memberships = list_memberships(&state, user_id).await?;
    let active_tenant_id = select_active_tenant(&memberships, req.tenant_id)?;

    let access_token = mint_access_token(&state.jwt_secret, user_id, active_tenant_id)
        .map_err(|_| AppError::internal())?;

    Ok(Json(AuthTokenResponse {
        access_token,
        refresh_token: new_refresh_token,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
        user_id,
        active_tenant_id,
        memberships,
    }))
}

async fn list_memberships(
    state: &AppState,
    user_id: Uuid,
) -> Result<Vec<MembershipSummary>, AppError> {
    let rows: Vec<(Uuid, String, String, Uuid, String)> = sqlx::query_as(
        "SELECT tenant_id, tenant_name, tenant_slug, role_id, role_name \
         FROM security.list_my_memberships($1)",
    )
    .bind(user_id)
    .fetch_all(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    Ok(rows
        .into_iter()
        .map(
            |(tenant_id, tenant_name, tenant_slug, role_id, role_name)| MembershipSummary {
                tenant_id,
                tenant_name,
                tenant_slug,
                role_id,
                role_name,
            },
        )
        .collect())
}

fn select_active_tenant(
    memberships: &[MembershipSummary],
    requested: Option<Uuid>,
) -> Result<Option<Uuid>, AppError> {
    if let Some(tid) = requested {
        if memberships.iter().any(|m| m.tenant_id == tid) {
            return Ok(Some(tid));
        }
        return Err(AppError::forbidden());
    }
    Ok(memberships.first().map(|m| m.tenant_id))
}
