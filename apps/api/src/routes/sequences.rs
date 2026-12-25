use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_SEQ_CHANNELS: &[&str] = &["email", "whatsapp", "mixed"];
const VALID_STEP_CHANNELS: &[&str] = &["email", "whatsapp", "task"];
const VALID_ENROLL_STATUSES: &[&str] = &["active", "paused", "completed", "unenrolled"];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SequenceStepDto {
    pub id: Uuid,
    pub sequence_id: Uuid,
    pub step_order: i32,
    pub delay_days: i32,
    pub channel: String,
    pub subject: String,
    pub body_template: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
struct SequenceRow {
    id: Uuid,
    tenant_id: Uuid,
    name: String,
    description: String,
    channel: String,
    is_active: bool,
    enrolled_count: i64,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct SequenceDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub description: String,
    pub channel: String,
    pub is_active: bool,
    pub enrolled_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub steps: Vec<SequenceStepDto>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct EnrollmentDto {
    pub id: Uuid,
    pub sequence_id: Uuid,
    pub sequence_name: String,
    pub lead_id: Uuid,
    pub status: String,
    pub current_step: i32,
    pub total_steps: i64,
    pub next_run_at: Option<DateTime<Utc>>,
    pub enrolled_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub struct SequenceStepInput {
    pub delay_days: i32,
    pub channel: String,
    #[serde(default)]
    pub subject: String,
    pub body_template: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateSequenceRequest {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_seq_channel")]
    pub channel: String,
    #[serde(default = "default_true")]
    pub is_active: bool,
    pub steps: Vec<SequenceStepInput>,
}

fn default_seq_channel() -> String {
    "mixed".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct UpdateSequenceRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub channel: Option<String>,
    pub is_active: Option<bool>,
    pub steps: Option<Vec<SequenceStepInput>>,
}

#[derive(Debug, Deserialize)]
pub struct EnrollLeadRequest {
    pub lead_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct UpdateEnrollmentRequest {
    pub status: String,
}

fn validate_steps(steps: &[SequenceStepInput]) -> Result<(), AppError> {
    if steps.is_empty() {
        return Err(AppError::bad_request("Sequence must contain at least one step."));
    }
    for s in steps {
        if !VALID_STEP_CHANNELS.contains(&s.channel.as_str()) {
            return Err(AppError::bad_request("Invalid step channel."));
        }
        if s.delay_days < 0 || s.delay_days > 365 {
            return Err(AppError::bad_request("Step delay_days must be 0–365."));
        }
        if s.body_template.trim().is_empty() {
            return Err(AppError::bad_request("Step template body cannot be empty."));
        }
    }
    Ok(())
}

pub async fn list_sequences(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<SequenceDto>>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let sequences = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, SequenceRow>(
                "SELECT s.id, s.tenant_id, s.name, s.description, s.channel, s.is_active, \
                        (SELECT COUNT(*) FROM crm.sequence_enrollments e \
                         WHERE e.sequence_id = s.id AND e.status = 'active') AS enrolled_count, \
                        s.created_at, s.updated_at \
                 FROM crm.sequences s \
                 WHERE s.deleted_at IS NULL \
                 ORDER BY s.is_active DESC, s.created_at DESC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let steps = sqlx::query_as::<_, SequenceStepDto>(
                "SELECT id, sequence_id, step_order, delay_days, channel, subject, body_template \
                 FROM crm.sequence_steps ORDER BY step_order ASC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let out = rows
                .into_iter()
                .map(|s| SequenceDto {
                    steps: steps
                        .iter()
                        .filter(|st| st.sequence_id == s.id)
                        .map(|st| SequenceStepDto {
                            id: st.id,
                            sequence_id: st.sequence_id,
                            step_order: st.step_order,
                            delay_days: st.delay_days,
                            channel: st.channel.clone(),
                            subject: st.subject.clone(),
                            body_template: st.body_template.clone(),
                        })
                        .collect(),
                    id: s.id,
                    tenant_id: s.tenant_id,
                    name: s.name,
                    description: s.description,
                    channel: s.channel,
                    is_active: s.is_active,
                    enrolled_count: s.enrolled_count,
                    created_at: s.created_at,
                    updated_at: s.updated_at,
                })
                .collect::<Vec<_>>();

            Ok(out)
        })
    })
    .await?;

    Ok(Json(sequences))
}

pub async fn create_sequence(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateSequenceRequest>,
) -> Result<(StatusCode, Json<SequenceDto>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::bad_request("Sequence name must be 1–120 characters."));
    }
    if !VALID_SEQ_CHANNELS.contains(&req.channel.as_str()) {
        return Err(AppError::bad_request("Invalid sequence channel."));
    }
    validate_steps(&req.steps)?;

    let tid = user.tenant_id;
    let uid = user.user_id;

    let created = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let seq = sqlx::query_as::<_, SequenceRow>(
                "INSERT INTO crm.sequences (tenant_id, name, description, channel, is_active, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6) \
                 RETURNING id, tenant_id, name, description, channel, is_active, 0::bigint AS enrolled_count, created_at, updated_at",
            )
            .bind(tid)
            .bind(&name)
            .bind(req.description.trim())
            .bind(&req.channel)
            .bind(req.is_active)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut steps = Vec::with_capacity(req.steps.len());
            for (idx, st) in req.steps.into_iter().enumerate() {
                let row = sqlx::query_as::<_, SequenceStepDto>(
                    "INSERT INTO crm.sequence_steps \
                     (tenant_id, sequence_id, step_order, delay_days, channel, subject, body_template) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7) \
                     RETURNING id, sequence_id, step_order, delay_days, channel, subject, body_template",
                )
                .bind(tid)
                .bind(seq.id)
                .bind((idx + 1) as i32)
                .bind(st.delay_days)
                .bind(&st.channel)
                .bind(st.subject.trim())
                .bind(st.body_template.trim())
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
                steps.push(row);
            }

            sqlx::query("SELECT security.write_crm_audit('sequence.create', 'sequence', $1, $2, NULL)")
                .bind(seq.id.to_string())
                .bind(json!({ "name": seq.name, "steps": steps.len() }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(SequenceDto {
                id: seq.id,
                tenant_id: seq.tenant_id,
                name: seq.name,
                description: seq.description,
                channel: seq.channel,
                is_active: seq.is_active,
                enrolled_count: 0,
                created_at: seq.created_at,
                updated_at: seq.updated_at,
                steps,
            })
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_sequence(
    State(state): State<AppState>,
    user: TenantUser,
    Path(sequence_id): Path<Uuid>,
    Json(req): Json<UpdateSequenceRequest>,
) -> Result<Json<SequenceDto>, AppError> {
    if let Some(ref ch) = req.channel {
        if !VALID_SEQ_CHANNELS.contains(&ch.as_str()) {
            return Err(AppError::bad_request("Invalid sequence channel."));
        }
    }
    if let Some(ref steps) = req.steps {
        validate_steps(steps)?;
    }

    let tid = user.tenant_id;
    let uid = user.user_id;

    let updated = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let seq = sqlx::query_as::<_, SequenceRow>(
                "UPDATE crm.sequences SET \
                    name = COALESCE($2, name), \
                    description = COALESCE($3, description), \
                    channel = COALESCE($4, channel), \
                    is_active = COALESCE($5, is_active) \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING id, tenant_id, name, description, channel, is_active, \
                           (SELECT COUNT(*) FROM crm.sequence_enrollments e WHERE e.sequence_id = id AND e.status = 'active') AS enrolled_count, \
                           created_at, updated_at",
            )
            .bind(sequence_id)
            .bind(req.name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .bind(req.description.map(|s| s.trim().to_string()))
            .bind(req.channel)
            .bind(req.is_active)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .ok_or_else(AppError::not_found)?;

            if let Some(steps_in) = req.steps {
                sqlx::query("DELETE FROM crm.sequence_steps WHERE sequence_id = $1")
                    .bind(sequence_id)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                for (idx, st) in steps_in.into_iter().enumerate() {
                    sqlx::query(
                        "INSERT INTO crm.sequence_steps \
                         (tenant_id, sequence_id, step_order, delay_days, channel, subject, body_template) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7)",
                    )
                    .bind(tid)
                    .bind(sequence_id)
                    .bind((idx + 1) as i32)
                    .bind(st.delay_days)
                    .bind(&st.channel)
                    .bind(st.subject.trim())
                    .bind(st.body_template.trim())
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                }
            }

            let steps = sqlx::query_as::<_, SequenceStepDto>(
                "SELECT id, sequence_id, step_order, delay_days, channel, subject, body_template \
                 FROM crm.sequence_steps WHERE sequence_id = $1 ORDER BY step_order ASC",
            )
            .bind(sequence_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(SequenceDto {
                id: seq.id,
                tenant_id: seq.tenant_id,
                name: seq.name,
                description: seq.description,
                channel: seq.channel,
                is_active: seq.is_active,
                enrolled_count: seq.enrolled_count,
                created_at: seq.created_at,
                updated_at: seq.updated_at,
                steps,
            })
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn delete_sequence(
    State(state): State<AppState>,
    user: TenantUser,
    Path(sequence_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let res = sqlx::query(
                "UPDATE crm.sequences SET deleted_at = NOW(), is_active = FALSE \
                 WHERE id = $1 AND deleted_at IS NULL",
            )
            .bind(sequence_id)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            if res.rows_affected() == 0 {
                return Err(AppError::not_found());
            }

            sqlx::query("SELECT security.write_crm_audit('sequence.soft_delete', 'sequence', $1, '{}'::jsonb, NULL)")
                .bind(sequence_id.to_string())
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(())
        })
    })
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn enroll_lead(
    State(state): State<AppState>,
    user: TenantUser,
    Path(sequence_id): Path<Uuid>,
    Json(req): Json<EnrollLeadRequest>,
) -> Result<(StatusCode, Json<EnrollmentDto>), AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let enrolled = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let seq: Option<(String, bool)> = sqlx::query_as(
                "SELECT name, is_active FROM crm.sequences WHERE id = $1 AND deleted_at IS NULL",
            )
            .bind(sequence_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (seq_name, is_active) = seq.ok_or_else(AppError::not_found)?;
            if !is_active {
                return Err(AppError::bad_request("Sequence is paused and cannot enroll leads."));
            }

            let first_delay: Option<i32> = sqlx::query_scalar(
                "SELECT delay_days FROM crm.sequence_steps WHERE sequence_id = $1 ORDER BY step_order ASC LIMIT 1",
            )
            .bind(sequence_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let next_run = Utc::now() + Duration::days(i64::from(first_delay.unwrap_or(0)));

            let total_steps: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.sequence_steps WHERE sequence_id = $1",
            )
            .bind(sequence_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, (Uuid, DateTime<Utc>)>(
                "INSERT INTO crm.sequence_enrollments \
                 (tenant_id, sequence_id, lead_id, status, current_step, next_run_at, enrolled_by) \
                 VALUES ($1, $2, $3, 'active', 1, $4, $5) \
                 RETURNING id, enrolled_at",
            )
            .bind(tid)
            .bind(sequence_id)
            .bind(req.lead_id)
            .bind(next_run)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.lead_activities (tenant_id, lead_id, kind, subject, body, created_by) \
                 VALUES ($1, $2, 'sequence', $3, $4, $5)",
            )
            .bind(tid)
            .bind(req.lead_id)
            .bind(format!("Enrolled in sequence: {seq_name}"))
            .bind("Step 1 scheduled automatically.")
            .bind(uid)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('enrollment.create', 'sequence_enrollment', $1, $2, NULL)")
                .bind(row.0.to_string())
                .bind(json!({ "sequence_id": sequence_id, "lead_id": req.lead_id }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(EnrollmentDto {
                id: row.0,
                sequence_id,
                sequence_name: seq_name,
                lead_id: req.lead_id,
                status: "active".to_string(),
                current_step: 1,
                total_steps,
                next_run_at: Some(next_run),
                enrolled_at: row.1,
                completed_at: None,
            })
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(enrolled)))
}

pub async fn update_enrollment(
    State(state): State<AppState>,
    user: TenantUser,
    Path(enrollment_id): Path<Uuid>,
    Json(req): Json<UpdateEnrollmentRequest>,
) -> Result<Json<EnrollmentDto>, AppError> {
    if !VALID_ENROLL_STATUSES.contains(&req.status.as_str()) {
        return Err(AppError::bad_request("Invalid enrollment status."));
    }

    let tid = user.tenant_id;
    let uid = user.user_id;

    let updated = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let completed_at = if req.status == "completed" {
                Some(Utc::now())
            } else {
                None
            };

            let row = sqlx::query_as::<_, EnrollmentDto>(
                "UPDATE crm.sequence_enrollments e SET \
                    status = $2, \
                    completed_at = COALESCE($3, completed_at) \
                 FROM crm.sequences s \
                 WHERE e.id = $1 AND e.sequence_id = s.id \
                 RETURNING e.id, e.sequence_id, s.name AS sequence_name, e.lead_id, e.status, \
                           e.current_step, \
                           (SELECT COUNT(*) FROM crm.sequence_steps st WHERE st.sequence_id = e.sequence_id) AS total_steps, \
                           e.next_run_at, e.enrolled_at, e.completed_at",
            )
            .bind(enrollment_id)
            .bind(&req.status)
            .bind(completed_at)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .ok_or_else(AppError::not_found)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn advance_enrollment(
    State(state): State<AppState>,
    user: TenantUser,
    Path(enrollment_id): Path<Uuid>,
) -> Result<Json<EnrollmentDto>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let updated = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let cur: Option<(Uuid, Uuid, i32, String)> = sqlx::query_as(
                "SELECT sequence_id, lead_id, current_step, status \
                 FROM crm.sequence_enrollments WHERE id = $1 FOR UPDATE",
            )
            .bind(enrollment_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (seq_id, lead_id, cur_step, status) = cur.ok_or_else(AppError::not_found)?;
            if status != "active" {
                return Err(AppError::bad_request("Only active enrollments can be advanced."));
            }

            let step_info: Option<(String, String, String)> = sqlx::query_as(
                "SELECT channel, subject, body_template FROM crm.sequence_steps \
                 WHERE sequence_id = $1 AND step_order = $2",
            )
            .bind(seq_id)
            .bind(cur_step)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let lead_meta: Option<(String, Option<String>)> = sqlx::query_as(
                "SELECT full_name, company_name FROM crm.leads WHERE id = $1 AND deleted_at IS NULL",
            )
            .bind(lead_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (lead_name, lead_company) = lead_meta.unwrap_or_else(|| ("there".into(), None));
            let company_str = lead_company.unwrap_or_else(|| "your company".into());

            if let Some((ch, subj, body)) = step_info {
                let kind = if ch == "whatsapp" { "whatsapp" } else if ch == "email" { "email" } else { "sequence" };
                let rendered_subj = subj
                    .replace("{{full_name}}", &lead_name)
                    .replace("{{company_name}}", &company_str);
                let rendered_body = body
                    .replace("{{full_name}}", &lead_name)
                    .replace("{{company_name}}", &company_str);
                sqlx::query(
                    "INSERT INTO crm.lead_activities (tenant_id, lead_id, kind, subject, body, created_by) \
                     VALUES ($1, $2, $3, $4, $5, $6)",
                )
                .bind(tid)
                .bind(lead_id)
                .bind(kind)
                .bind(if rendered_subj.is_empty() { format!("Sequence Step {cur_step}") } else { rendered_subj })
                .bind(rendered_body)
                .bind(uid)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            }

            let total_steps: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.sequence_steps WHERE sequence_id = $1",
            )
            .bind(seq_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let next_step = cur_step + 1;
            let is_done = i64::from(next_step) > total_steps;
            let next_status = if is_done { "completed" } else { "active" };
            let next_delay_days: i32 = if is_done {
                0
            } else {
                sqlx::query_scalar(
                    "SELECT delay_days FROM crm.sequence_steps WHERE sequence_id = $1 AND step_order = $2",
                )
                .bind(seq_id)
                .bind(next_step)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .unwrap_or(1)
                .max(0)
            };
            let next_run = if is_done { None } else { Some(Utc::now() + Duration::days(i64::from(next_delay_days))) };
            let completed_at = if is_done { Some(Utc::now()) } else { None };

            let row = sqlx::query_as::<_, EnrollmentDto>(
                "UPDATE crm.sequence_enrollments e SET \
                    status = $2, \
                    current_step = $3, \
                    next_run_at = $4, \
                    completed_at = COALESCE($5, completed_at) \
                 FROM crm.sequences s \
                 WHERE e.id = $1 AND e.sequence_id = s.id \
                 RETURNING e.id, e.sequence_id, s.name AS sequence_name, e.lead_id, e.status, \
                           e.current_step, $6::bigint AS total_steps, \
                           e.next_run_at, e.enrolled_at, e.completed_at",
            )
            .bind(enrollment_id)
            .bind(next_status)
            .bind(if is_done { cur_step } else { next_step })
            .bind(next_run)
            .bind(completed_at)
            .bind(total_steps)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(updated))
}
