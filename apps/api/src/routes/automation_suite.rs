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

// --- Message Templates & Snippets ---

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TemplateDto {
    pub id: Uuid,
    pub title: String,
    pub shortcut: String,
    pub channel: String,
    pub subject: String,
    pub body: String,
    pub usage_count: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateTemplateRequest {
    pub title: String,
    #[serde(default)]
    pub shortcut: String,
    #[serde(default = "default_tpl_channel")]
    pub channel: String,
    #[serde(default)]
    pub subject: String,
    pub body: String,
}

fn default_tpl_channel() -> String { "whatsapp".into() }

pub async fn list_templates(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<TemplateDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, TemplateDto>(
                "SELECT id, title, shortcut, channel, subject, body, usage_count, created_at \
                 FROM crm.message_templates WHERE deleted_at IS NULL ORDER BY created_at DESC",
            ).fetch_all(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok(Json(rows))
}

pub async fn create_template(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateTemplateRequest>,
) -> Result<(StatusCode, Json<TemplateDto>), AppError> {
    let title = req.title.trim().to_string();
    let body = req.body.trim().to_string();
    if title.is_empty() || body.is_empty() {
        return Err(AppError::bad_request("Title and body are required."));
    }
    if !matches!(req.channel.as_str(), "whatsapp" | "email" | "call_script" | "snippet") {
        return Err(AppError::bad_request("Invalid template channel."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;
    let row = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, TemplateDto>(
                "INSERT INTO crm.message_templates (tenant_id, title, shortcut, channel, subject, body, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7) \
                 RETURNING id, title, shortcut, channel, subject, body, usage_count, created_at",
            )
            .bind(tid).bind(&title).bind(req.shortcut.trim()).bind(&req.channel)
            .bind(req.subject.trim()).bind(&body).bind(uid)
            .fetch_one(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_template(
    State(state): State<AppState>,
    user: TenantUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query("UPDATE crm.message_templates SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL")
                .bind(id).execute(&mut **tx).await.map_err(map_sqlx_error)?;
            Ok(())
        })
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}

// --- Meeting Scheduler Links ---

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct MeetingLinkDto {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub duration_minutes: i32,
    pub location_type: String,
    pub is_active: bool,
    pub bookings_count: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateMeetingLinkRequest {
    pub slug: String,
    pub title: String,
    #[serde(default = "default_duration")]
    pub duration_minutes: i32,
    #[serde(default = "default_loc")]
    pub location_type: String,
}

fn default_duration() -> i32 { 30 }
fn default_loc() -> String { "video".into() }

pub async fn list_meeting_links(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<MeetingLinkDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, MeetingLinkDto>(
                "SELECT id, slug, title, duration_minutes, location_type, is_active, bookings_count, created_at \
                 FROM crm.meeting_links WHERE deleted_at IS NULL ORDER BY created_at DESC",
            ).fetch_all(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok(Json(rows))
}

pub async fn create_meeting_link(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateMeetingLinkRequest>,
) -> Result<(StatusCode, Json<MeetingLinkDto>), AppError> {
    let slug: String = req.slug.trim().to_lowercase().chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    let title = req.title.trim().to_string();
    if slug.len() < 2 || title.is_empty() {
        return Err(AppError::bad_request("Valid slug and title are required."));
    }
    if !matches!(req.location_type.as_str(), "video" | "phone" | "in_person") {
        return Err(AppError::bad_request("Invalid location type."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;
    let row = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, MeetingLinkDto>(
                "INSERT INTO crm.meeting_links (tenant_id, owner_id, slug, title, duration_minutes, location_type) \
                 VALUES ($1, $2, $3, $4, $5, $6) \
                 RETURNING id, slug, title, duration_minutes, location_type, is_active, bookings_count, created_at",
            )
            .bind(tid).bind(uid).bind(&slug).bind(&title)
            .bind(req.duration_minutes.clamp(10, 240)).bind(&req.location_type)
            .fetch_one(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_meeting_link(
    State(state): State<AppState>,
    user: TenantUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query("UPDATE crm.meeting_links SET deleted_at = NOW(), is_active = FALSE WHERE id = $1 AND deleted_at IS NULL")
                .bind(id).execute(&mut **tx).await.map_err(map_sqlx_error)?;
            Ok(())
        })
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}

// --- Workflows & Outbox Event Processor ---

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct WorkflowDto {
    pub id: Uuid,
    pub name: String,
    pub description: String,
    pub trigger_event: String,
    pub action_type: String,
    pub action_config: Value,
    pub is_active: bool,
    pub run_count: i32,
    pub last_run_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateWorkflowRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub trigger_event: String,
    pub action_type: String,
    #[serde(default = "default_obj")]
    pub action_config: Value,
}

fn default_obj() -> Value { json!({}) }

#[derive(Debug, Deserialize)]
pub struct ToggleWorkflowRequest {
    pub is_active: bool,
}

#[derive(Debug, Serialize)]
pub struct RunOutboxResponse {
    pub events_processed: usize,
    pub actions_executed: usize,
}

pub async fn list_workflows(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<WorkflowDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, WorkflowDto>(
                "SELECT id, name, description, trigger_event, action_type, action_config, \
                        is_active, run_count, last_run_at, created_at \
                 FROM crm.workflows WHERE deleted_at IS NULL ORDER BY created_at DESC",
            ).fetch_all(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok(Json(rows))
}

pub async fn create_workflow(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateWorkflowRequest>,
) -> Result<(StatusCode, Json<WorkflowDto>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::bad_request("Workflow name is required."));
    }
    if !matches!(req.action_type.as_str(), "create_task" | "create_ticket" | "log_activity") {
        return Err(AppError::bad_request("Invalid workflow action_type."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;
    let row = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, WorkflowDto>(
                "INSERT INTO crm.workflows (tenant_id, name, description, trigger_event, action_type, action_config, is_active, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7) \
                 RETURNING id, name, description, trigger_event, action_type, action_config, is_active, run_count, last_run_at, created_at",
            )
            .bind(tid).bind(&name).bind(req.description.trim())
            .bind(req.trigger_event.trim()).bind(&req.action_type)
            .bind(&req.action_config).bind(uid)
            .fetch_one(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn toggle_workflow(
    State(state): State<AppState>,
    user: TenantUser,
    Path(id): Path<Uuid>,
    Json(req): Json<ToggleWorkflowRequest>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query("UPDATE crm.workflows SET is_active = $2 WHERE id = $1 AND deleted_at IS NULL")
                .bind(id).bind(req.is_active).execute(&mut **tx).await.map_err(map_sqlx_error)?;
            Ok(())
        })
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn delete_workflow(
    State(state): State<AppState>,
    user: TenantUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query("UPDATE crm.workflows SET deleted_at = NOW(), is_active = FALSE WHERE id = $1 AND deleted_at IS NULL")
                .bind(id).execute(&mut **tx).await.map_err(map_sqlx_error)?;
            Ok(())
        })
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Processes pending `crm.domain_events` for the caller's tenant using `FOR UPDATE SKIP LOCKED`,
/// executing all matching active `crm.workflows` rules atomically.
pub async fn run_pending_outbox(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<RunOutboxResponse>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let res = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            let pending: Vec<(Uuid, String, String, Uuid, Value)> = sqlx::query_as(
                "SELECT id, event_type, aggregate_type, aggregate_id, payload \
                 FROM crm.domain_events \
                 WHERE status = 'pending' \
                 ORDER BY created_at ASC \
                 LIMIT 50 \
                 FOR UPDATE SKIP LOCKED",
            ).fetch_all(&mut **tx).await.map_err(map_sqlx_error)?;

            let mut events_processed = 0usize;
            let mut actions_executed = 0usize;

            for (ev_id, ev_type, agg_type, agg_id, _payload) in pending {
                let matching_wfs: Vec<(Uuid, String, String, Value)> = sqlx::query_as(
                    "SELECT id, name, action_type, action_config \
                     FROM crm.workflows \
                     WHERE deleted_at IS NULL AND is_active = TRUE AND trigger_event = $1",
                )
                .bind(&ev_type)
                .fetch_all(&mut **tx).await.map_err(map_sqlx_error)?;

                for (wf_id, wf_name, action_type, cfg) in matching_wfs {
                    let title = cfg.get("title").and_then(|v| v.as_str()).unwrap_or(&wf_name).to_string();
                    let lead_id = if agg_type == "lead" { Some(agg_id) } else { None };
                    match action_type.as_str() {
                        "create_task" => {
                            sqlx::query(
                                "INSERT INTO crm.tasks (tenant_id, lead_id, title, description, status, priority, created_by) \
                                 VALUES ($1, $2, $3, $4, 'open', 'high', $5)",
                            )
                            .bind(tid).bind(lead_id).bind(&title)
                            .bind(format!("Auto-created by workflow '{wf_name}' on {ev_type}"))
                            .bind(uid)
                            .execute(&mut **tx).await.map_err(map_sqlx_error)?;
                            actions_executed += 1;
                        }
                        "create_ticket" => {
                            let hex = Uuid::new_v4().simple().to_string();
                            let num = format!("TKT-{}", &hex[..8].to_uppercase());
                            sqlx::query(
                                "INSERT INTO crm.tickets (tenant_id, lead_id, ticket_number, subject, description, channel, priority, status, created_by) \
                                 VALUES ($1, $2, $3, $4, $5, 'manual', 'medium', 'open', $6)",
                            )
                            .bind(tid).bind(lead_id).bind(&num).bind(&title)
                            .bind(format!("Auto-opened by workflow '{wf_name}' on {ev_type}"))
                            .bind(uid)
                            .execute(&mut **tx).await.map_err(map_sqlx_error)?;
                            actions_executed += 1;
                        }
                        "log_activity" => {
                            if let Some(lid) = lead_id {
                                sqlx::query(
                                    "INSERT INTO crm.lead_activities (tenant_id, lead_id, kind, subject, body, created_by) \
                                     VALUES ($1, $2, 'system', $3, $4, $5)",
                                )
                                .bind(tid).bind(lid).bind(&title)
                                .bind(format!("Workflow '{wf_name}' executed for event {ev_type}"))
                                .bind(uid)
                                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
                                actions_executed += 1;
                            }
                        }
                        _ => {}
                    }
                    sqlx::query("UPDATE crm.workflows SET run_count = run_count + 1, last_run_at = NOW() WHERE id = $1")
                        .bind(wf_id).execute(&mut **tx).await.map_err(map_sqlx_error)?;
                }

                sqlx::query("UPDATE crm.domain_events SET status = 'processed', attempts = attempts + 1, processed_at = NOW() WHERE id = $1")
                    .bind(ev_id).execute(&mut **tx).await.map_err(map_sqlx_error)?;
                events_processed += 1;
            }

            Ok(RunOutboxResponse { events_processed, actions_executed })
        })
    }).await?;

    Ok(Json(res))
}
