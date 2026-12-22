use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use uuid::Uuid;

use crate::db::AppState;
use crate::error::AppError;
use crate::security::verify_access_token;

/// Authenticated user extracted from `Authorization: Bearer <jwt>` (tenant optional).
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: Uuid,
    pub tenant_id: Option<Uuid>,
}

/// Authenticated user guaranteed to carry an active tenant claim (`tid`).
#[derive(Debug, Clone)]
pub struct TenantUser {
    pub user_id: Uuid,
    pub tenant_id: Uuid,
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let header = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(AppError::unauthorized)?;

        let token = header
            .strip_prefix("Bearer ")
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or_else(AppError::unauthorized)?;

        let claims = verify_access_token(&state.jwt_secret, token)
            .map_err(|_| AppError::unauthorized())?;

        Ok(Self {
            user_id: claims.sub,
            tenant_id: claims.tid,
        })
    }
}

impl FromRequestParts<AppState> for TenantUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let auth = AuthUser::from_request_parts(parts, state).await?;
        let tenant_id = auth.tenant_id.ok_or_else(AppError::forbidden)?;
        Ok(Self {
            user_id: auth.user_id,
            tenant_id,
        })
    }
}
