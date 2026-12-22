use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::AppState;
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::AuthUser;
use crate::security::{mint_access_token, ACCESS_TOKEN_TTL_MINUTES};

#[derive(Debug, Deserialize)]
pub struct OnboardTenantRequest {
    pub name: String,
    pub slug: String,
    #[serde(default = "default_blueprint")]
    pub blueprint_slug: String,
}

fn default_blueprint() -> String {
    "fleet".to_string()
}

#[derive(Debug, Serialize)]
pub struct OnboardTenantResponse {
    pub tenant_id: Uuid,
    pub access_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
}

/// Uses `auth_pool` (`moduiq_auth`) to invoke `security.onboard_tenant(...)`.
/// User must already have a verified email.
pub async fn onboard_tenant(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<OnboardTenantRequest>,
) -> Result<(StatusCode, Json<OnboardTenantResponse>), AppError> {
    let name = req.name.trim();
    let slug = req.slug.trim().to_lowercase();
    let blueprint = req.blueprint_slug.trim().to_lowercase();

    if name.len() < 2 || name.len() > 120 {
        return Err(AppError::bad_request(
            "Workspace name must be between 2 and 120 characters.",
        ));
    }
    if slug.len() < 3 || slug.len() > 63 {
        return Err(AppError::bad_request(
            "Workspace slug must be between 3 and 63 characters.",
        ));
    }

    let tenant_id: Uuid = sqlx::query_scalar(
        "SELECT security.onboard_tenant($1, $2, $3::text::extensions.citext, $4::text::extensions.citext)",
    )
    .bind(auth.user_id)
    .bind(name)
    .bind(&slug)
    .bind(&blueprint)
    .fetch_one(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let access_token = mint_access_token(&state.jwt_secret, auth.user_id, Some(tenant_id))
        .map_err(|_| AppError::internal())?;

    Ok((
        StatusCode::CREATED,
        Json(OnboardTenantResponse {
            tenant_id,
            access_token,
            token_type: "Bearer",
            expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
        }),
    ))
}
