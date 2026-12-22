use axum::extract::{Path, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PendingActionDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub requested_by: Option<Uuid>,
    pub actor_type: String,
    pub mcp_client_id: Option<String>,
    pub action_type: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub payload_json: Value,
    pub payload_hash: String,
    pub reason: Option<String>,
    pub status: String,
    pub approved_by: Option<Uuid>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ResolvePendingActionRequest {
    /// Must be `"approved"` or `"rejected"`.
    pub decision: String,
}

const PENDING_ACTION_COLUMNS: &str = "\
    id, tenant_id, requested_by, actor_type, mcp_client_id, \
    action_type, resource_type, resource_id, payload_json, payload_hash, \
    reason, status, approved_by, resolved_at, expires_at, created_at";

/// Owner/admin view of pending HITL approvals for AI/MCP destructive or external actions.
pub async fn list_pending_actions(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<PendingActionDto>>, AppError> {
    let sql = format!(
        "SELECT {PENDING_ACTION_COLUMNS} \
         FROM security.pending_actions \
         ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END ASC, created_at DESC \
         LIMIT 100"
    );

    let items = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('audit:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, PendingActionDto>(&sql)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(items))
}

/// Approves or rejects a pending HITL action inside `with_tenant_tx(...)`.
pub async fn resolve_pending_action(
    State(state): State<AppState>,
    user: TenantUser,
    Path(action_id): Path<Uuid>,
    Json(req): Json<ResolvePendingActionRequest>,
) -> Result<Json<PendingActionDto>, AppError> {
    let decision = req.decision.trim().to_lowercase();
    if decision != "approved" && decision != "rejected" {
        return Err(AppError::bad_request(
            "Decision must be 'approved' or 'rejected'.",
        ));
    }

    let uid = user.user_id;
    let action = with_tenant_tx(&state, uid, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('audit:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let current: Option<(String, DateTime<Utc>, String, String)> = sqlx::query_as(
                "SELECT status, expires_at, action_type, resource_type \
                 FROM security.pending_actions WHERE id = $1 FOR UPDATE",
            )
            .bind(action_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (status, expires_at, action_type, resource_type) =
                current.ok_or_else(AppError::not_found)?;

            if status != "pending" {
                return Err(AppError::conflict("Action has already been resolved."));
            }
            if expires_at <= Utc::now() {
                sqlx::query(
                    "UPDATE security.pending_actions \
                     SET status = 'expired', resolved_at = NOW() WHERE id = $1",
                )
                .bind(action_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
                return Err(AppError::conflict("Action approval window has expired."));
            }

            let sql = format!(
                "UPDATE security.pending_actions \
                 SET status = $2, approved_by = $3, resolved_at = NOW() \
                 WHERE id = $1 AND status = 'pending' \
                 RETURNING {PENDING_ACTION_COLUMNS}"
            );
            let updated = sqlx::query_as::<_, PendingActionDto>(&sql)
                .bind(action_id)
                .bind(&decision)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let audit_action = if decision == "approved" {
                "pending_action.approve"
            } else {
                "pending_action.reject"
            };
            sqlx::query("SELECT security.write_crm_audit($1, 'pending_action', $2, $3, NULL)")
                .bind(audit_action)
                .bind(action_id.to_string())
                .bind(json!({ "action_type": action_type, "resource_type": resource_type, "decision": decision }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(updated)
        })
    })
    .await?;

    Ok(Json(action))
}
