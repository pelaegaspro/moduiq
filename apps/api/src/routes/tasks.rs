use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_STATUSES: &[&str] = &["open", "in_progress", "done"];
const VALID_PRIORITIES: &[&str] = &["low", "medium", "high", "urgent"];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TaskDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub lead_id: Option<Uuid>,
    pub lead_name: Option<String>,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub due_date: Option<NaiveDate>,
    pub assigned_to: Option<Uuid>,
    pub created_by: Option<Uuid>,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub deleted_at: Option<DateTime<Utc>>,
    pub deleted_by: Option<Uuid>,
    pub deleted_by_actor_type: Option<String>,
    pub delete_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ListTasksQuery {
    pub lead_id: Option<Uuid>,
    pub status: Option<String>,
    pub assigned_to: Option<Uuid>,
    pub include_deleted: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
pub struct DeleteTaskQuery {
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateTaskRequest {
    pub lead_id: Option<Uuid>,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default = "default_priority")]
    pub priority: String,
    pub due_date: Option<NaiveDate>,
    pub assigned_to: Option<Uuid>,
}

fn default_status() -> String {
    "open".to_string()
}

fn default_priority() -> String {
    "medium".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpdateTaskRequest {
    pub lead_id: Option<Uuid>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub due_date: Option<NaiveDate>,
    pub assigned_to: Option<Uuid>,
}

fn validate_status(s: &str) -> Result<(), AppError> {
    if VALID_STATUSES.contains(&s) {
        Ok(())
    } else {
        Err(AppError::bad_request("Invalid task status."))
    }
}

fn validate_priority(p: &str) -> Result<(), AppError> {
    if VALID_PRIORITIES.contains(&p) {
        Ok(())
    } else {
        Err(AppError::bad_request("Invalid task priority."))
    }
}

const TASK_SELECT: &str = "\
    SELECT t.id, t.tenant_id, t.lead_id, l.full_name AS lead_name, \
           t.title, t.description, t.status, t.priority, t.due_date, \
           t.assigned_to, t.created_by, t.completed_at, t.created_at, t.updated_at, \
           t.deleted_at, t.deleted_by, t.deleted_by_actor_type, t.delete_reason \
    FROM crm.tasks t \
    LEFT JOIN crm.leads l ON l.tenant_id = t.tenant_id AND l.id = t.lead_id";

pub async fn list_tasks(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<ListTasksQuery>,
) -> Result<Json<Vec<TaskDto>>, AppError> {
    if let Some(ref s) = query.status {
        validate_status(s)?;
    }
    let include_deleted = query.include_deleted.unwrap_or(false);

    let sql = format!(
        "{TASK_SELECT} \
         WHERE ($1::bool OR t.deleted_at IS NULL) \
           AND ($2::uuid IS NULL OR t.lead_id = $2) \
           AND ($3::text IS NULL OR t.status = $3) \
           AND ($4::uuid IS NULL OR t.assigned_to = $4) \
         ORDER BY t.deleted_at NULLS FIRST, \
                  CASE WHEN t.status = 'done' THEN 1 ELSE 0 END ASC, \
                  t.due_date ASC NULLS LAST, \
                  t.created_at DESC"
    );

    let tasks = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tasks:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            if include_deleted {
                sqlx::query("SELECT security.require_permission('tasks:restore')")
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            let rows = sqlx::query_as::<_, TaskDto>(&sql)
                .bind(include_deleted)
                .bind(query.lead_id)
                .bind(query.status)
                .bind(query.assigned_to)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(tasks))
}

pub async fn create_task(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateTaskRequest>,
) -> Result<(StatusCode, Json<TaskDto>), AppError> {
    let title = req.title.trim().to_string();
    if title.is_empty() || title.len() > 200 {
        return Err(AppError::bad_request("Task title is required."));
    }
    validate_status(&req.status)?;
    validate_priority(&req.priority)?;

    let completed_at = (req.status == "done").then(Utc::now);
    let tid = user.tenant_id;
    let uid = user.user_id;

    let task = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tasks:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO crm.tasks \
                 (tenant_id, lead_id, title, description, status, priority, \
                  due_date, assigned_to, created_by, completed_at) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) \
                 RETURNING id",
            )
            .bind(tid)
            .bind(req.lead_id)
            .bind(&title)
            .bind(&req.description)
            .bind(&req.status)
            .bind(&req.priority)
            .bind(req.due_date)
            .bind(req.assigned_to.or(Some(uid)))
            .bind(uid)
            .bind(completed_at)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('task.create', 'task', $1, $2, NULL)")
                .bind(id.to_string())
                .bind(json!({ "title": title, "status": req.status, "priority": req.priority }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let sql = format!("{TASK_SELECT} WHERE t.id = $1");
            let row = sqlx::query_as::<_, TaskDto>(&sql)
                .bind(id)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(task)))
}

pub async fn update_task(
    State(state): State<AppState>,
    user: TenantUser,
    Path(task_id): Path<Uuid>,
    Json(req): Json<UpdateTaskRequest>,
) -> Result<Json<TaskDto>, AppError> {
    if let Some(ref s) = req.status {
        validate_status(s)?;
    }
    if let Some(ref p) = req.priority {
        validate_priority(p)?;
    }
    let title = req
        .title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty());

    let task = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tasks:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let status_clone = req.status.clone();
            let updated: Option<(Uuid, String, String)> = sqlx::query_as(
                "UPDATE crm.tasks SET \
                    lead_id = COALESCE($2, lead_id), \
                    title = COALESCE($3, title), \
                    description = COALESCE($4, description), \
                    status = COALESCE($5, status), \
                    priority = COALESCE($6, priority), \
                    due_date = COALESCE($7, due_date), \
                    assigned_to = COALESCE($8, assigned_to), \
                    completed_at = CASE \
                        WHEN $9::text = 'done' THEN COALESCE(completed_at, NOW()) \
                        WHEN $9::text IN ('open', 'in_progress') THEN NULL \
                        ELSE completed_at \
                    END \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING id, title, status",
            )
            .bind(task_id)
            .bind(req.lead_id)
            .bind(title)
            .bind(req.description)
            .bind(req.status)
            .bind(req.priority)
            .bind(req.due_date)
            .bind(req.assigned_to)
            .bind(status_clone)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (_, updated_title, updated_status) = updated.ok_or_else(AppError::not_found)?;

            sqlx::query("SELECT security.write_crm_audit('task.update', 'task', $1, $2, NULL)")
                .bind(task_id.to_string())
                .bind(json!({ "title": updated_title, "status": updated_status }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let sql = format!("{TASK_SELECT} WHERE t.id = $1");
            let row = sqlx::query_as::<_, TaskDto>(&sql)
                .bind(task_id)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(row)
        })
    })
    .await?;

    Ok(Json(task))
}

/// Soft-deletes (archives) a task. Hard DELETE is revoked from `moduiq_runtime`.
pub async fn delete_task(
    State(state): State<AppState>,
    user: TenantUser,
    Path(task_id): Path<Uuid>,
    Query(query): Query<DeleteTaskQuery>,
) -> Result<StatusCode, AppError> {
    let reason = query
        .reason
        .map(|s| s.trim().chars().take(300).collect::<String>())
        .filter(|s| !s.is_empty());
    let uid = user.user_id;

    with_tenant_tx(&state, uid, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tasks:delete')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let archived: Option<(String,)> = sqlx::query_as(
                "UPDATE crm.tasks \
                 SET deleted_at = NOW(), deleted_by = $2, deleted_by_actor_type = 'human', \
                     delete_reason = $3 \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING title",
            )
            .bind(task_id)
            .bind(uid)
            .bind(&reason)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (title,) = archived.ok_or_else(AppError::not_found)?;

            sqlx::query("SELECT security.write_crm_audit('task.soft_delete', 'task', $1, $2, $3)")
                .bind(task_id.to_string())
                .bind(json!({ "title": title }))
                .bind(&reason)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(())
        })
    })
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

/// Restores a previously soft-deleted (archived) task.
pub async fn restore_task(
    State(state): State<AppState>,
    user: TenantUser,
    Path(task_id): Path<Uuid>,
) -> Result<Json<TaskDto>, AppError> {
    let uid = user.user_id;
    let task = with_tenant_tx(&state, uid, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tasks:restore')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let restored: Option<(String,)> = sqlx::query_as(
                "UPDATE crm.tasks \
                 SET deleted_at = NULL, deleted_by = NULL, deleted_by_actor_type = NULL, \
                     delete_reason = NULL \
                 WHERE id = $1 AND deleted_at IS NOT NULL \
                 RETURNING title",
            )
            .bind(task_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (title,) = restored.ok_or_else(AppError::not_found)?;

            sqlx::query("SELECT security.write_crm_audit('task.restore', 'task', $1, $2, NULL)")
                .bind(task_id.to_string())
                .bind(json!({ "title": title }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let sql = format!("{TASK_SELECT} WHERE t.id = $1");
            let row = sqlx::query_as::<_, TaskDto>(&sql)
                .bind(task_id)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(row)
        })
    })
    .await?;

    Ok(Json(task))
}
