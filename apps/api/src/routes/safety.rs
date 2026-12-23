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
/// Enforces destructive-action RBAC (`leads:delete` baseline; `tasks:delete` for tasks)
/// and executes supported actions atomically on approval (fails with 400 on unsupported types).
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
    let tid = user.tenant_id;
    let action = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            let current: Option<(String, DateTime<Utc>, String, String, Option<String>, Option<String>)> =
                sqlx::query_as(
                    "SELECT status, expires_at, action_type, resource_type, resource_id, reason \
                     FROM security.pending_actions WHERE id = $1 FOR UPDATE",
                )
                .bind(action_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let (status, expires_at, action_type, resource_type, resource_id, reason) =
                current.ok_or_else(AppError::not_found)?;

            // Never allow read-only `audit:read` members to approve or reject destructive actions.
            // The required permission must match the target action type.
            let required_permission = match action_type.as_str() {
                "task.soft_delete" => "tasks:delete",
                _ => "leads:delete",
            };
            sqlx::query("SELECT security.require_permission($1)")
                .bind(required_permission)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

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
                // Return the conflict as an inner error so this transaction commits the
                // 'expired' status update before the handler replies 409 Conflict.
                return Ok(Err(AppError::conflict("Action approval window has expired.")));
            }

            if decision == "approved" {
                match action_type.as_str() {
                    "lead.soft_delete" => {
                        let lid_str = resource_id
                            .as_deref()
                            .ok_or_else(|| AppError::bad_request("Missing target lead ID."))?;
                        let lid = Uuid::parse_str(lid_str)
                            .map_err(|_| AppError::bad_request("Invalid target lead ID."))?;

                        let lead_row: Option<(String, String, Value)> = sqlx::query_as(
                            "SELECT full_name, stage, activity_log \
                             FROM crm.leads WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL FOR UPDATE",
                        )
                        .bind(lid)
                        .bind(tid)
                        .fetch_optional(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                        let (lead_name, stage, log_val) =
                            lead_row.ok_or_else(AppError::not_found)?;
                        let mut events = log_val.as_array().cloned().unwrap_or_default();
                        events.push(json!({
                            "id": Uuid::new_v4(),
                            "kind": "archived",
                            "message": reason
                                .as_deref()
                                .map(|r| format!("Lead archived via approved request: {r}"))
                                .unwrap_or_else(|| "Lead archived via approved request".to_string()),
                            "actor_user_id": uid,
                            "at": Utc::now().to_rfc3339()
                        }));
                        if events.len() > 100 {
                            events.drain(0..(events.len() - 100));
                        }

                        sqlx::query(
                            "UPDATE crm.leads \
                             SET deleted_at = NOW(), deleted_by = $2, deleted_by_actor_type = 'human', \
                                 delete_reason = $3, activity_log = $4 \
                             WHERE id = $1 AND tenant_id = $5 AND deleted_at IS NULL",
                        )
                        .bind(lid)
                        .bind(uid)
                        .bind(&reason)
                        .bind(Value::Array(events))
                        .bind(tid)
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                        sqlx::query(
                            "SELECT security.write_crm_audit('lead.soft_delete', 'lead', $1, $2, $3)",
                        )
                        .bind(lid.to_string())
                        .bind(json!({
                            "full_name": lead_name,
                            "stage": stage,
                            "via_pending_action": action_id.to_string()
                        }))
                        .bind(&reason)
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    }
                    "task.soft_delete" => {
                        let task_str = resource_id
                            .as_deref()
                            .ok_or_else(|| AppError::bad_request("Missing target task ID."))?;
                        let task_id = Uuid::parse_str(task_str)
                            .map_err(|_| AppError::bad_request("Invalid target task ID."))?;

                        let archived: Option<(String,)> = sqlx::query_as(
                            "UPDATE crm.tasks \
                             SET deleted_at = NOW(), deleted_by = $2, deleted_by_actor_type = 'human', \
                                 delete_reason = $3 \
                             WHERE id = $1 AND tenant_id = $4 AND deleted_at IS NULL \
                             RETURNING title",
                        )
                        .bind(task_id)
                        .bind(uid)
                        .bind(&reason)
                        .bind(tid)
                        .fetch_optional(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                        let (title,) = archived.ok_or_else(AppError::not_found)?;

                        sqlx::query(
                            "SELECT security.write_crm_audit('task.soft_delete', 'task', $1, $2, $3)",
                        )
                        .bind(task_id.to_string())
                        .bind(json!({
                            "title": title,
                            "via_pending_action": action_id.to_string()
                        }))
                        .bind(&reason)
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    }
                    _ => {
                        return Err(AppError::bad_request(
                            "Unsupported pending action type cannot be executed.",
                        ));
                    }
                }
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
                .bind(json!({
                    "action_type": action_type,
                    "resource_type": resource_type,
                    "resource_id": resource_id,
                    "decision": decision,
                    "executed": decision == "approved"
                }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(Ok(updated))
        })
    })
    .await?;

    Ok(Json(action?))
}
