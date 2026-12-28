use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_STATUSES: &[&str] = &["open", "in_progress", "waiting", "resolved", "closed"];
const VALID_PRIORITIES: &[&str] = &["low", "medium", "high", "urgent"];
const VALID_CHANNELS: &[&str] = &["whatsapp", "email", "phone", "web_chat", "manual"];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TicketDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub lead_id: Option<Uuid>,
    pub company_id: Option<Uuid>,
    pub ticket_number: String,
    pub subject: String,
    pub description: String,
    pub channel: String,
    pub priority: String,
    pub status: String,
    pub assigned_to: Option<Uuid>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListTicketsQuery {
    pub status: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct CreateTicketRequest {
    pub lead_id: Option<Uuid>,
    pub company_id: Option<Uuid>,
    pub subject: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_channel")]
    pub channel: String,
    #[serde(default = "default_priority")]
    pub priority: String,
}

fn default_channel() -> String {
    "whatsapp".to_string()
}

fn default_priority() -> String {
    "medium".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpdateTicketRequest {
    pub status: Option<String>,
    pub priority: Option<String>,
    pub assigned_to: Option<Uuid>,
}

pub async fn list_tickets(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<ListTicketsQuery>,
) -> Result<Json<Vec<TicketDto>>, AppError> {
    let limit = query.limit.unwrap_or(100).clamp(1, 500);
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, TicketDto>(
                "SELECT id, tenant_id, lead_id, company_id, ticket_number, subject, description, \
                        channel, priority, status, assigned_to, resolved_at, created_at, updated_at \
                 FROM crm.tickets \
                 WHERE deleted_at IS NULL \
                   AND ($1::text IS NULL OR status = $1) \
                 ORDER BY created_at DESC \
                 LIMIT $2",
            )
            .bind(query.status)
            .bind(limit)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;
    Ok(Json(rows))
}

pub async fn create_ticket(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateTicketRequest>,
) -> Result<(StatusCode, Json<TicketDto>), AppError> {
    let subject = req.subject.trim().to_string();
    if subject.is_empty() || subject.len() > 200 {
        return Err(AppError::bad_request("Ticket subject is required."));
    }
    if !VALID_CHANNELS.contains(&req.channel.as_str()) {
        return Err(AppError::bad_request("Invalid ticket channel."));
    }
    if !VALID_PRIORITIES.contains(&req.priority.as_str()) {
        return Err(AppError::bad_request("Invalid ticket priority."));
    }

    let tid = user.tenant_id;
    let uid = user.user_id;
    let tkt_hex = Uuid::new_v4().simple().to_string();
    let ticket_number = format!("TKT-{}", &tkt_hex[..8].to_uppercase());

    let created = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, TicketDto>(
                "INSERT INTO crm.tickets \
                 (tenant_id, lead_id, company_id, ticket_number, subject, description, channel, priority, status, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9) \
                 RETURNING id, tenant_id, lead_id, company_id, ticket_number, subject, description, \
                           channel, priority, status, assigned_to, resolved_at, created_at, updated_at",
            )
            .bind(tid)
            .bind(req.lead_id)
            .bind(req.company_id)
            .bind(&ticket_number)
            .bind(&subject)
            .bind(req.description.trim())
            .bind(&req.channel)
            .bind(&req.priority)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.domain_events (tenant_id, event_type, aggregate_type, aggregate_id, payload) \
                 VALUES ($1, 'ticket.created', 'ticket', $2, $3)",
            )
            .bind(tid)
            .bind(row.id)
            .bind(json!({ "ticket_number": row.ticket_number, "priority": row.priority }))
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_ticket(
    State(state): State<AppState>,
    user: TenantUser,
    Path(ticket_id): Path<Uuid>,
    Json(req): Json<UpdateTicketRequest>,
) -> Result<Json<TicketDto>, AppError> {
    if let Some(ref s) = req.status {
        if !VALID_STATUSES.contains(&s.as_str()) {
            return Err(AppError::bad_request("Invalid ticket status."));
        }
    }
    if let Some(ref p) = req.priority {
        if !VALID_PRIORITIES.contains(&p.as_str()) {
            return Err(AppError::bad_request("Invalid ticket priority."));
        }
    }

    let is_resolved = matches!(req.status.as_deref(), Some("resolved" | "closed"));

    let updated = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, TicketDto>(
                "UPDATE crm.tickets SET \
                    status = COALESCE($2, status), \
                    priority = COALESCE($3, priority), \
                    assigned_to = COALESCE($4, assigned_to), \
                    resolved_at = CASE WHEN $5 THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING id, tenant_id, lead_id, company_id, ticket_number, subject, description, \
                           channel, priority, status, assigned_to, resolved_at, created_at, updated_at",
            )
            .bind(ticket_id)
            .bind(req.status)
            .bind(req.priority)
            .bind(req.assigned_to)
            .bind(is_resolved)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(updated))
}
