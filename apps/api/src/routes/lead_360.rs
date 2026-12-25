use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;
use crate::routes::leads::LeadDto;
use crate::routes::sequences::EnrollmentDto;

const VALID_ACTIVITY_KINDS: &[&str] = &[
    "note",
    "call",
    "email",
    "meeting",
    "whatsapp",
    "stage_change",
    "sequence",
    "system",
];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct LeadActivityDto {
    pub id: Uuid,
    pub lead_id: Uuid,
    pub kind: String,
    pub subject: String,
    pub body: String,
    pub outcome: Option<String>,
    pub duration_minutes: Option<i32>,
    pub metadata: Value,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Lead360TaskDto {
    pub id: Uuid,
    pub title: String,
    pub status: String,
    pub priority: String,
    pub due_date: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Lead360QuotationDto {
    pub id: Uuid,
    pub quote_number: String,
    pub currency: String,
    pub total_amount: f64,
    pub status: String,
    pub valid_until: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Lead360DocumentDto {
    pub id: Uuid,
    pub file_name: String,
    pub doc_type: String,
    pub is_verified: bool,
    pub expiry_date: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct Lead360Response {
    pub lead: LeadDto,
    pub activities: Vec<LeadActivityDto>,
    pub tasks: Vec<Lead360TaskDto>,
    pub quotations: Vec<Lead360QuotationDto>,
    pub documents: Vec<Lead360DocumentDto>,
    pub enrollments: Vec<EnrollmentDto>,
}

#[derive(Debug, Deserialize)]
pub struct CreateActivityRequest {
    pub kind: String,
    #[serde(default)]
    pub subject: String,
    pub body: String,
    pub outcome: Option<String>,
    pub duration_minutes: Option<i32>,
}

#[derive(Debug, Serialize)]
pub struct LeadScoreResponse {
    pub lead_id: Uuid,
    pub ai_score: i16,
    pub score_breakdown: Value,
}

const LEAD_COLUMNS: &str = "\
    id, tenant_id, full_name, phone, email::text AS email, company_name, \
    source, stage, position, estimated_value_aed::float8 AS estimated_value_aed, \
    ai_score, assigned_to, notes, custom_data, activity_log, created_by, \
    pipeline_id, stage_id, expected_close_date, lost_reason, score_breakdown, last_contacted_at, \
    created_at, updated_at, \
    deleted_at, deleted_by, deleted_by_actor_type, delete_reason";

fn compute_lead_score(
    has_email: bool,
    has_phone: bool,
    has_company: bool,
    value_aed: f64,
    stage: &str,
    activity_count: i64,
    quote_count: i64,
    task_count: i64,
) -> (i16, Value) {
    let profile_pts: i32 = (if has_email { 10 } else { 0 })
        + (if has_phone { 10 } else { 0 })
        + (if has_company { 10 } else { 0 });
    let value_pts: i32 = if value_aed >= 50_000.0 {
        25
    } else if value_aed >= 15_000.0 {
        18
    } else if value_aed > 0.0 {
        10
    } else {
        0
    };
    let stage_pts: i32 = match stage {
        "won" => 25,
        "negotiation" => 22,
        "proposal" => 16,
        "qualified" => 12,
        "new" => 5,
        _ => 0,
    };
    let engagement_pts: i32 = ((activity_count.min(5) * 3) + (quote_count.min(2) * 5) + (task_count.min(2) * 2)) as i32;
    let total = (profile_pts + value_pts + stage_pts + engagement_pts).clamp(0, 100) as i16;
    let breakdown = json!({
        "profile": profile_pts,
        "deal_value": value_pts,
        "stage": stage_pts,
        "engagement": engagement_pts,
        "total": total,
        "computed_at": Utc::now().to_rfc3339()
    });
    (total, breakdown)
}

pub async fn get_lead_360(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
) -> Result<Json<Lead360Response>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let res = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let lead_sql = format!(
                "SELECT {LEAD_COLUMNS} FROM crm.leads WHERE id = $1 AND deleted_at IS NULL"
            );
            let lead = sqlx::query_as::<_, LeadDto>(&lead_sql)
                .bind(lead_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)?;

            let activities = sqlx::query_as::<_, LeadActivityDto>(
                "SELECT id, lead_id, kind, subject, body, outcome, duration_minutes, metadata, created_by, created_at \
                 FROM crm.lead_activities WHERE lead_id = $1 AND deleted_at IS NULL \
                 ORDER BY created_at DESC LIMIT 100",
            )
            .bind(lead_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let tasks = sqlx::query_as::<_, Lead360TaskDto>(
                "SELECT id, title, status, priority, due_date, created_at \
                 FROM crm.tasks WHERE lead_id = $1 AND deleted_at IS NULL \
                 ORDER BY created_at DESC LIMIT 50",
            )
            .bind(lead_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let quotations = sqlx::query_as::<_, Lead360QuotationDto>(
                "SELECT id, quote_number, currency, total_amount::float8 AS total_amount, status, valid_until, created_at \
                 FROM crm.quotations WHERE lead_id = $1 AND deleted_at IS NULL \
                 ORDER BY created_at DESC LIMIT 50",
            )
            .bind(lead_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let documents = sqlx::query_as::<_, Lead360DocumentDto>(
                "SELECT id, file_name, doc_type, is_verified, expiry_date, created_at \
                 FROM crm.documents WHERE lead_id = $1 AND deleted_at IS NULL \
                 ORDER BY created_at DESC LIMIT 50",
            )
            .bind(lead_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let enrollments = sqlx::query_as::<_, EnrollmentDto>(
                "SELECT e.id, e.sequence_id, s.name AS sequence_name, e.lead_id, e.status, \
                        e.current_step, \
                        (SELECT COUNT(*) FROM crm.sequence_steps st WHERE st.sequence_id = e.sequence_id) AS total_steps, \
                        e.next_run_at, e.enrolled_at, e.completed_at \
                 FROM crm.sequence_enrollments e \
                 JOIN crm.sequences s ON s.id = e.sequence_id \
                 WHERE e.lead_id = $1 \
                 ORDER BY e.enrolled_at DESC",
            )
            .bind(lead_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(Lead360Response {
                lead,
                activities,
                tasks,
                quotations,
                documents,
                enrollments,
            })
        })
    })
    .await?;

    Ok(Json(res))
}

pub async fn create_lead_activity(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
    Json(req): Json<CreateActivityRequest>,
) -> Result<(StatusCode, Json<LeadActivityDto>), AppError> {
    if !VALID_ACTIVITY_KINDS.contains(&req.kind.as_str()) {
        return Err(AppError::bad_request("Invalid activity kind."));
    }
    let body = req.body.trim().to_string();
    if body.is_empty() {
        return Err(AppError::bad_request("Activity details cannot be empty."));
    }

    let tid = user.tenant_id;
    let uid = user.user_id;

    let activity = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, LeadActivityDto>(
                "INSERT INTO crm.lead_activities \
                 (tenant_id, lead_id, kind, subject, body, outcome, duration_minutes, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) \
                 RETURNING id, lead_id, kind, subject, body, outcome, duration_minutes, metadata, created_by, created_at",
            )
            .bind(tid)
            .bind(lead_id)
            .bind(&req.kind)
            .bind(req.subject.trim())
            .bind(&body)
            .bind(req.outcome.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .bind(req.duration_minutes)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let upd = sqlx::query("UPDATE crm.leads SET last_contacted_at = NOW() WHERE id = $1 AND deleted_at IS NULL")
                .bind(lead_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            if upd.rows_affected() == 0 {
                return Err(AppError::not_found());
            }

            sqlx::query("SELECT security.write_crm_audit('activity.create', 'lead_activity', $1, $2, NULL)")
                .bind(row.id.to_string())
                .bind(json!({ "lead_id": lead_id, "kind": row.kind }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(activity)))
}

pub async fn recalculate_lead_score(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
) -> Result<Json<LeadScoreResponse>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let res = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let info: Option<(bool, bool, bool, f64, String)> = sqlx::query_as(
                "SELECT (email IS NOT NULL), (phone IS NOT NULL), (company_name IS NOT NULL), \
                        estimated_value_aed::float8, stage \
                 FROM crm.leads WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
            )
            .bind(lead_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (has_email, has_phone, has_company, value_aed, stage) =
                info.ok_or_else(AppError::not_found)?;

            let activity_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.lead_activities WHERE lead_id = $1 AND deleted_at IS NULL",
            )
            .bind(lead_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let quote_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.quotations WHERE lead_id = $1 AND deleted_at IS NULL",
            )
            .bind(lead_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let task_count: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.tasks WHERE lead_id = $1 AND deleted_at IS NULL",
            )
            .bind(lead_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (score, breakdown) = compute_lead_score(
                has_email,
                has_phone,
                has_company,
                value_aed,
                &stage,
                activity_count,
                quote_count,
                task_count,
            );

            sqlx::query("UPDATE crm.leads SET ai_score = $2, score_breakdown = $3 WHERE id = $1")
                .bind(lead_id)
                .bind(score)
                .bind(&breakdown)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('lead.score', 'lead', $1, $2, NULL)")
                .bind(lead_id.to_string())
                .bind(&breakdown)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(LeadScoreResponse {
                lead_id,
                ai_score: score,
                score_breakdown: breakdown,
            })
        })
    })
    .await?;

    Ok(Json(res))
}
