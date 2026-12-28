use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct DomainEventDto {
    pub id: Uuid,
    pub event_type: String,
    pub aggregate_type: String,
    pub aggregate_id: Uuid,
    pub payload: Value,
    pub status: String,
    pub attempts: i32,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub processed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct DeveloperUsageSummary {
    pub leads_count: i64,
    pub companies_count: i64,
    pub orders_count: i64,
    pub sequences_count: i64,
    pub events_pending: i64,
    pub events_processed: i64,
    pub events_failed: i64,
    pub events_total: i64,
}

pub async fn list_domain_events(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<DomainEventDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('audit:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, DomainEventDto>(
                "SELECT id, event_type, aggregate_type, aggregate_id, payload, status, \
                        attempts, last_error, created_at, processed_at \
                 FROM crm.domain_events \
                 ORDER BY created_at DESC LIMIT 100",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(rows))
}

pub async fn get_developer_usage(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<DeveloperUsageSummary>, AppError> {
    let summary = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tenant:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let leads_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.leads WHERE deleted_at IS NULL",
            )
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let companies_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.companies WHERE deleted_at IS NULL",
            )
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let orders_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.fulfillment_orders WHERE deleted_at IS NULL",
            )
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let sequences_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.sequences WHERE deleted_at IS NULL",
            )
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (events_pending, events_processed, events_failed): (i64, i64, i64) = sqlx::query_as(
                "SELECT \
                    COUNT(*) FILTER (WHERE status = 'pending'), \
                    COUNT(*) FILTER (WHERE status = 'processed'), \
                    COUNT(*) FILTER (WHERE status = 'failed') \
                 FROM crm.domain_events",
            )
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(DeveloperUsageSummary {
                leads_count,
                companies_count,
                orders_count,
                sequences_count,
                events_pending,
                events_processed,
                events_failed,
                events_total: events_pending + events_processed + events_failed,
            })
        })
    })
    .await?;

    Ok(Json(summary))
}
