use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const MAX_LAYOUT_BYTES: usize = 65_536;

#[derive(Debug, Serialize)]
pub struct UserViewResponse {
    pub view_key: String,
    pub layout_json: Value,
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub struct SaveUserViewRequest {
    pub layout_json: Value,
}

fn validate_view_key(view_key: &str) -> Result<(), AppError> {
    let bytes = view_key.as_bytes();
    if bytes.len() < 2 || bytes.len() > 64 {
        return Err(AppError::bad_request("Invalid view key."));
    }
    let first_ok = bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit();
    let rest_ok = bytes.iter().all(|b| {
        b.is_ascii_lowercase()
            || b.is_ascii_digit()
            || matches!(b, b'_' | b'.' | b':' | b'-')
    });
    if !first_ok || !rest_ok {
        return Err(AppError::bad_request("Invalid view key format."));
    }
    Ok(())
}

/// Fetch per-(tenant_id, user_id) JSONB layout preferences (Kanban stage order,
/// dashboard widget order, or table column order).
pub async fn get_user_view(
    State(state): State<AppState>,
    user: TenantUser,
    Path(view_key): Path<String>,
) -> Result<Json<UserViewResponse>, AppError> {
    validate_view_key(&view_key)?;
    let key_clone = view_key.clone();

    let row = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let row: Option<(Value, DateTime<Utc>)> = sqlx::query_as(
                "SELECT layout_json, updated_at \
                 FROM application_engine.user_views \
                 WHERE tenant_id = $1 AND user_id = $2 AND view_key = $3",
            )
            .bind(user.tenant_id)
            .bind(user.user_id)
            .bind(&key_clone)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(row)
        })
    })
    .await?;

    let (layout_json, updated_at) = match row {
        Some((layout, ts)) => (layout, Some(ts)),
        None => (json!({}), None),
    };

    Ok(Json(UserViewResponse {
        view_key,
        layout_json,
        updated_at,
    }))
}

/// Persist user-customizable layout as JSONB inside `application_engine.user_views`.
/// Source files are NEVER mutated.
pub async fn put_user_view(
    State(state): State<AppState>,
    user: TenantUser,
    Path(view_key): Path<String>,
    Json(req): Json<SaveUserViewRequest>,
) -> Result<Json<UserViewResponse>, AppError> {
    validate_view_key(&view_key)?;
    if !req.layout_json.is_object() {
        return Err(AppError::bad_request("layout_json must be a JSON object."));
    }
    let serialized = serde_json::to_vec(&req.layout_json).map_err(|_| AppError::bad_request("Invalid JSON."))?;
    if serialized.len() > MAX_LAYOUT_BYTES {
        return Err(AppError::bad_request("layout_json exceeds 64 KB limit."));
    }

    let key_clone = view_key.clone();
    let layout = req.layout_json;

    let (saved_layout, updated_at) =
        with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
            Box::pin(async move {
                let row: (Value, DateTime<Utc>) = sqlx::query_as(
                    "INSERT INTO application_engine.user_views (tenant_id, user_id, view_key, layout_json) \
                     VALUES ($1, $2, $3, $4) \
                     ON CONFLICT (tenant_id, user_id, view_key) DO UPDATE \
                       SET layout_json = EXCLUDED.layout_json, updated_at = NOW() \
                     RETURNING layout_json, updated_at",
                )
                .bind(user.tenant_id)
                .bind(user.user_id)
                .bind(&key_clone)
                .bind(&layout)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
                Ok(row)
            })
        })
        .await?;

    Ok(Json(UserViewResponse {
        view_key,
        layout_json: saved_layout,
        updated_at: Some(updated_at),
    }))
}
