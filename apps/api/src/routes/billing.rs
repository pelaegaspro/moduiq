use axum::extract::{Query, State};
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize)]
pub struct BillingResponse {
    pub plan_code: String,
    pub status: String,
    pub currency: String,
    pub monthly_price_amount: f64,
    pub current_period_end: Option<DateTime<Utc>>,
    pub seats: QuotaItem,
    pub ai_tokens: QuotaItem,
    pub workflow_executions: QuotaItem,
    pub storage: QuotaItem,
    pub storage_bytes_used: i64,
}

#[derive(Debug, Serialize)]
pub struct QuotaItem {
    pub used: i64,
    pub limit: i64,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct AuditLogDto {
    pub id: i64,
    pub actor_user_id: Option<Uuid>,
    pub actor_type: String,
    pub mcp_client_id: Option<String>,
    pub request_id: Option<Uuid>,
    pub action: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub reason: Option<String>,
    pub diff_json: Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct AuditLogsQuery {
    pub limit: Option<i32>,
    pub offset: Option<i32>,
}

/// Returns current subscription plan, seat usage, AI/workflow/R2 storage quotas.
pub async fn get_billing(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<BillingResponse>, AppError> {
    let tid = user.tenant_id;

    let response = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            let (
                plan_code,
                status,
                currency,
                monthly_price_amount,
                seat_limit,
                ai_token_quota,
                workflow_exec_quota,
                storage_quota_bytes,
                current_period_end,
            ): (
                String,
                String,
                String,
                f64,
                i32,
                i64,
                i32,
                i64,
                Option<DateTime<Utc>>,
            ) = sqlx::query_as(
                "SELECT plan_code, status, currency::text, monthly_price_amount::float8, \
                        seat_limit, ai_token_quota, workflow_exec_quota, storage_quota_bytes, \
                        current_period_end \
                 FROM platform.subscriptions \
                 WHERE tenant_id = $1",
            )
            .bind(tid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let active_members: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM platform.tenant_memberships \
                 WHERE tenant_id = $1 AND status = 'active' AND revoked_at IS NULL",
            )
            .bind(tid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let usage_rows: Vec<(String, i64)> = sqlx::query_as(
                "SELECT metric, COALESCE(SUM(quantity), 0)::bigint AS total \
                 FROM platform.usage_events \
                 WHERE tenant_id = $1 \
                 GROUP BY metric",
            )
            .bind(tid)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut ai_used = 0i64;
            let mut wf_used = 0i64;
            let mut storage_used = 0i64;
            for (metric, total) in usage_rows {
                match metric.as_str() {
                    "ai_tokens" => ai_used = total,
                    "workflow_executions" => wf_used = total,
                    "storage_bytes" => storage_used = total,
                    _ => {}
                }
            }

            Ok(BillingResponse {
                plan_code,
                status,
                currency,
                monthly_price_amount,
                current_period_end,
                seats: QuotaItem {
                    used: active_members,
                    limit: seat_limit as i64,
                },
                ai_tokens: QuotaItem {
                    used: ai_used,
                    limit: ai_token_quota,
                },
                workflow_executions: QuotaItem {
                    used: wf_used,
                    limit: workflow_exec_quota as i64,
                },
                storage: QuotaItem {
                    used: storage_used,
                    limit: storage_quota_bytes,
                },
                storage_bytes_used: storage_used,
            })
        })
    })
    .await?;

    Ok(Json(response))
}

/// Owner/admin-only tenant audit logs via `security.list_audit_logs(...)`.
pub async fn list_audit_logs(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<AuditLogsQuery>,
) -> Result<Json<Vec<AuditLogDto>>, AppError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0).max(0);

    let logs = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let rows = sqlx::query_as::<_, AuditLogDto>(
                "SELECT id, actor_user_id, actor_type, mcp_client_id, request_id, \
                        action, resource_type, resource_id, reason, diff_json, created_at \
                 FROM security.list_audit_logs($1, $2)",
            )
            .bind(limit)
            .bind(offset)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(logs))
}
