use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize, sqlx::FromRow)]
struct SegmentRow {
    id: Uuid,
    tenant_id: Uuid,
    name: String,
    description: String,
    filter_json: Value,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct SegmentDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub description: String,
    pub filter_json: Value,
    pub match_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSegmentRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_filter")]
    pub filter_json: Value,
}

fn default_filter() -> Value {
    json!({})
}

pub async fn list_segments(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<SegmentDto>>, AppError> {
    let out = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, SegmentRow>(
                "SELECT id, tenant_id, name, description, filter_json, created_at, updated_at \
                 FROM crm.segments WHERE deleted_at IS NULL ORDER BY created_at DESC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut results = Vec::with_capacity(rows.len());
            for row in rows {
                let stage = row.filter_json.get("stage").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
                let source = row.filter_json.get("source").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
                let min_score = row.filter_json.get("min_score").and_then(|v| v.as_i64()).map(|n| n as i16);
                let min_val = row.filter_json.get("min_value_aed").and_then(|v| v.as_f64());

                let match_count: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM crm.leads \
                     WHERE deleted_at IS NULL \
                       AND ($1::text IS NULL OR stage = $1) \
                       AND ($2::text IS NULL OR source = $2) \
                       AND ($3::smallint IS NULL OR COALESCE(ai_score, 0) >= $3) \
                       AND ($4::float8 IS NULL OR estimated_value_aed >= $4::float8::numeric(19,2))",
                )
                .bind(stage)
                .bind(source)
                .bind(min_score)
                .bind(min_val)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                results.push(SegmentDto {
                    id: row.id,
                    tenant_id: row.tenant_id,
                    name: row.name,
                    description: row.description,
                    filter_json: row.filter_json,
                    match_count,
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                });
            }
            Ok(results)
        })
    })
    .await?;

    Ok(Json(out))
}

pub async fn create_segment(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateSegmentRequest>,
) -> Result<(StatusCode, Json<SegmentDto>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::bad_request("Segment name is required."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;

    let row = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let s = sqlx::query_as::<_, SegmentRow>(
                "INSERT INTO crm.segments (tenant_id, name, description, filter_json, created_by) \
                 VALUES ($1, $2, $3, $4, $5) \
                 RETURNING id, tenant_id, name, description, filter_json, created_at, updated_at",
            )
            .bind(tid)
            .bind(&name)
            .bind(req.description.trim())
            .bind(&req.filter_json)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(SegmentDto {
                id: s.id,
                tenant_id: s.tenant_id,
                name: s.name,
                description: s.description,
                filter_json: s.filter_json,
                match_count: 0,
                created_at: s.created_at,
                updated_at: s.updated_at,
            })
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_segment(
    State(state): State<AppState>,
    user: TenantUser,
    Path(segment_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let res = sqlx::query("UPDATE crm.segments SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL")
                .bind(segment_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            if res.rows_affected() == 0 {
                return Err(AppError::not_found());
            }
            Ok(())
        })
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
