use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::{AuthUser, TenantUser};
use crate::security::{
    generate_opaque_token, hash_opaque_token, mint_access_token, ACCESS_TOKEN_TTL_MINUTES,
    INVITE_TTL_DAYS,
};

#[derive(Debug, Deserialize)]
pub struct CreateInvitationRequest {
    pub email: String,
    pub role_id: Uuid,
    #[serde(default)]
    pub expires_in_days: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct CreateInvitationResponse {
    pub invitation_id: Uuid,
    pub expires_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_invite_token: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct InvitationSummary {
    pub id: Uuid,
    pub email: String,
    pub role_id: Uuid,
    pub role_name: String,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct AcceptInvitationRequest {
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct AcceptInvitationResponse {
    pub tenant_id: Uuid,
    pub role_id: Uuid,
    pub access_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
}

fn include_dev_tokens() -> bool {
    std::env::var("MODUIQ_ENV").unwrap_or_else(|_| "dev".to_string()) != "production"
}

pub async fn create_invitation(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateInvitationRequest>,
) -> Result<(StatusCode, Json<CreateInvitationResponse>), AppError> {
    let email = req.email.trim().to_lowercase();
    if email.is_empty() || !email.contains('@') {
        return Err(AppError::bad_request("A valid email address is required."));
    }
    let days = req.expires_in_days.unwrap_or(INVITE_TTL_DAYS);
    if !(1..=14).contains(&days) {
        return Err(AppError::bad_request(
            "Invitation expiry must be between 1 and 14 days.",
        ));
    }

    let raw_token = generate_opaque_token();
    let token_hash = hash_opaque_token(&raw_token);
    let expires_at = Utc::now() + Duration::days(days);
    let role_id = req.role_id;

    let invitation_id = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let id: Uuid = sqlx::query_scalar(
                "SELECT security.create_invitation($1::text::extensions.citext, $2, $3, $4)",
            )
            .bind(&email)
            .bind(role_id)
            .bind(&token_hash)
            .bind(expires_at)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(id)
        })
    })
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(CreateInvitationResponse {
            invitation_id,
            expires_at,
            dev_invite_token: include_dev_tokens().then_some(raw_token),
        }),
    ))
}

pub async fn list_invitations(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<InvitationSummary>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, |tx| {
        Box::pin(async move {
            let rows: Vec<(Uuid, String, Uuid, String, DateTime<Utc>, DateTime<Utc>)> =
                sqlx::query_as(
                    "SELECT id, email, role_id, role_name, expires_at, created_at \
                     FROM security.list_invitations()",
                )
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(
                |(id, email, role_id, role_name, expires_at, created_at)| InvitationSummary {
                    id,
                    email,
                    role_id,
                    role_name,
                    expires_at,
                    created_at,
                },
            )
            .collect(),
    ))
}

pub async fn revoke_invitation(
    State(state): State<AppState>,
    user: TenantUser,
    Path(invitation_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.revoke_invitation($1)")
                .bind(invitation_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

/// Runs on `auth_pool` (`moduiq_auth`) to invoke `security.accept_invitation(...)`.
pub async fn accept_invitation(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AcceptInvitationRequest>,
) -> Result<Json<AcceptInvitationResponse>, AppError> {
    let token = req.token.trim();
    if token.is_empty() {
        return Err(AppError::bad_request("Invitation token is required."));
    }

    let token_hash = hash_opaque_token(token);
    let (tenant_id, role_id): (Uuid, Uuid) = sqlx::query_as(
        "SELECT tenant_id, role_id FROM security.accept_invitation($1, $2)",
    )
    .bind(&token_hash)
    .bind(auth.user_id)
    .fetch_one(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let access_token = mint_access_token(&state.jwt_secret, auth.user_id, Some(tenant_id))
        .map_err(|_| AppError::internal())?;

    Ok(Json(AcceptInvitationResponse {
        tenant_id,
        role_id,
        access_token,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
    }))
}
