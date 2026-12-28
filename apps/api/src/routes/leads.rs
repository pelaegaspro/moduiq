use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_STAGES: &[&str] = &[
    "new",
    "qualified",
    "proposal",
    "negotiation",
    "won",
    "lost",
];
const VALID_SOURCES: &[&str] = &["whatsapp", "meta_ads", "website", "manual", "referral"];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct LeadDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub full_name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub company_name: Option<String>,
    pub source: String,
    pub stage: String,
    pub position: i32,
    pub estimated_value_aed: f64,
    pub ai_score: Option<i16>,
    pub assigned_to: Option<Uuid>,
    pub notes: String,
    pub custom_data: Value,
    pub activity_log: Value,
    pub created_by: Option<Uuid>,
    pub pipeline_id: Option<Uuid>,
    pub stage_id: Option<Uuid>,
    pub expected_close_date: Option<NaiveDate>,
    pub lost_reason: Option<String>,
    pub score_breakdown: Value,
    pub last_contacted_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub deleted_at: Option<DateTime<Utc>>,
    pub deleted_by: Option<Uuid>,
    pub deleted_by_actor_type: Option<String>,
    pub delete_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ListLeadsQuery {
    pub stage: Option<String>,
    pub q: Option<String>,
    pub include_deleted: Option<bool>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Deserialize, Default)]
pub struct DeleteLeadQuery {
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateLeadRequest {
    pub full_name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub company_name: Option<String>,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default = "default_stage")]
    pub stage: String,
    #[serde(default)]
    pub estimated_value_aed: f64,
    pub ai_score: Option<i16>,
    pub assigned_to: Option<Uuid>,
    #[serde(default)]
    pub notes: String,
    #[serde(default = "default_custom_data")]
    pub custom_data: Value,
}

fn default_custom_data() -> Value {
    json!({})
}

fn default_source() -> String {
    "whatsapp".to_string()
}

fn default_stage() -> String {
    "new".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpdateLeadRequest {
    pub full_name: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub company_name: Option<String>,
    pub source: Option<String>,
    pub stage: Option<String>,
    pub position: Option<i32>,
    pub estimated_value_aed: Option<f64>,
    pub ai_score: Option<i16>,
    pub assigned_to: Option<Uuid>,
    pub notes: Option<String>,
    pub custom_data: Option<Value>,
    /// Optional note / automation log entry to append to `activity_log`.
    pub append_note: Option<String>,
    pub append_kind: Option<String>,
    pub pipeline_id: Option<Uuid>,
    pub stage_id: Option<Uuid>,
    pub expected_close_date: Option<NaiveDate>,
    pub lost_reason: Option<String>,
}

const LEAD_COLUMNS: &str = "\
    id, tenant_id, full_name, phone, email::text AS email, company_name, \
    source, stage, position, estimated_value_aed::float8 AS estimated_value_aed, \
    ai_score, assigned_to, notes, custom_data, activity_log, created_by, \
    pipeline_id, stage_id, expected_close_date, lost_reason, score_breakdown, last_contacted_at, \
    created_at, updated_at, \
    deleted_at, deleted_by, deleted_by_actor_type, delete_reason";

fn validate_stage(stage: &str) -> Result<(), AppError> {
    if VALID_STAGES.contains(&stage) {
        Ok(())
    } else {
        Err(AppError::bad_request("Invalid pipeline stage."))
    }
}

fn validate_source(source: &str) -> Result<(), AppError> {
    if VALID_SOURCES.contains(&source) {
        Ok(())
    } else {
        Err(AppError::bad_request("Invalid lead source."))
    }
}

pub async fn list_leads(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<ListLeadsQuery>,
) -> Result<Json<Vec<LeadDto>>, AppError> {
    if let Some(ref s) = query.stage {
        validate_stage(s)?;
    }
    let stage_filter = query.stage;
    let include_deleted = query.include_deleted.unwrap_or(false);
    let search = query
        .q
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let limit = query.limit.unwrap_or(500).clamp(1, 2000);
    let offset = query.offset.unwrap_or(0).max(0);
    let sql = format!(
        "SELECT {LEAD_COLUMNS} FROM crm.leads \
         WHERE ($1::bool OR deleted_at IS NULL) \
           AND ($2::text IS NULL OR stage = $2) \
           AND ($3::text IS NULL OR full_name ILIKE '%' || $3 || '%' \
                OR COALESCE(company_name, '') ILIKE '%' || $3 || '%' \
                OR COALESCE(phone, '') ILIKE '%' || $3 || '%' \
                OR COALESCE(email::text, '') ILIKE '%' || $3 || '%') \
         ORDER BY deleted_at NULLS FIRST, stage ASC, position ASC, created_at DESC \
         LIMIT $4 OFFSET $5"
    );

    let leads = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            if include_deleted {
                sqlx::query("SELECT security.require_permission('leads:restore')")
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            let rows = sqlx::query_as::<_, LeadDto>(&sql)
                .bind(include_deleted)
                .bind(stage_filter)
                .bind(search)
                .bind(limit)
                .bind(offset)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(leads))
}

pub async fn get_lead(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
) -> Result<Json<LeadDto>, AppError> {
    let sql = format!("SELECT {LEAD_COLUMNS} FROM crm.leads WHERE id = $1 AND deleted_at IS NULL");

    let lead = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, LeadDto>(&sql)
                .bind(lead_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            row.ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(lead))
}

pub async fn create_lead(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateLeadRequest>,
) -> Result<(StatusCode, Json<LeadDto>), AppError> {
    let full_name = req.full_name.trim().to_string();
    if full_name.is_empty() || full_name.len() > 160 {
        return Err(AppError::bad_request("Lead name is required."));
    }
    validate_source(&req.source)?;
    validate_stage(&req.stage)?;
    if !req.estimated_value_aed.is_finite() || req.estimated_value_aed < 0.0 {
        return Err(AppError::bad_request(
            "Estimated value must be a non-negative number.",
        ));
    }
    if let Some(score) = req.ai_score {
        if !(0..=100).contains(&score) {
            return Err(AppError::bad_request("AI score must be between 0 and 100."));
        }
    }

    let email = req
        .email
        .map(|e| e.trim().to_lowercase())
        .filter(|e| !e.is_empty());
    let phone = req
        .phone
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty());
    let company_name = req
        .company_name
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty());

    let initial_event = json!([{
        "id": Uuid::new_v4(),
        "kind": "created",
        "message": format!("Lead created via {} in stage '{}'", req.source, req.stage),
        "actor_user_id": user.user_id,
        "at": Utc::now().to_rfc3339()
    }]);

    let custom_data = if req.custom_data.is_object() {
        req.custom_data
    } else {
        json!({})
    };

    let sql = format!(
        "INSERT INTO crm.leads \
         (tenant_id, full_name, phone, email, company_name, source, stage, position, \
          estimated_value_aed, ai_score, assigned_to, notes, custom_data, activity_log, created_by) \
         VALUES ($1, $2, $3, $4::text::extensions.citext, $5, $6, $7, \
                 COALESCE((SELECT MAX(position) + 1 FROM crm.leads WHERE tenant_id = $1 AND stage = $7 AND deleted_at IS NULL), 0), \
                 $8::float8::numeric(19,2), $9, $10, $11, $12, $13, $14) \
         RETURNING {LEAD_COLUMNS}"
    );

    let tid = user.tenant_id;
    let uid = user.user_id;
    let lead = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, LeadDto>(&sql)
                .bind(tid)
                .bind(&full_name)
                .bind(phone)
                .bind(email)
                .bind(company_name)
                .bind(&req.source)
                .bind(&req.stage)
                .bind(req.estimated_value_aed)
                .bind(req.ai_score)
                .bind(req.assigned_to)
                .bind(&req.notes)
                .bind(&custom_data)
                .bind(&initial_event)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('lead.create', 'lead', $1, $2, NULL)")
                .bind(row.id.to_string())
                .bind(json!({
                    "full_name": row.full_name,
                    "source": row.source,
                    "stage": row.stage,
                    "estimated_value_aed": row.estimated_value_aed
                }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(lead)))
}

pub async fn update_lead(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
    Json(req): Json<UpdateLeadRequest>,
) -> Result<Json<LeadDto>, AppError> {
    if let Some(ref s) = req.stage {
        validate_stage(s)?;
    }
    if let Some(ref src) = req.source {
        validate_source(src)?;
    }
    if let Some(val) = req.estimated_value_aed {
        if !val.is_finite() || val < 0.0 {
            return Err(AppError::bad_request(
                "Estimated value must be a non-negative number.",
            ));
        }
    }
    if let Some(score) = req.ai_score {
        if !(0..=100).contains(&score) {
            return Err(AppError::bad_request("AI score must be between 0 and 100."));
        }
    }

    let full_name = req
        .full_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let email = req
        .email
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let phone = req.phone.map(|s| s.trim().to_string());
    let company_name = req.company_name.map(|s| s.trim().to_string());

    let uid = user.user_id;
    let tid = user.tenant_id;

    let lead = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let prev: Option<(String, Value)> = sqlx::query_as(
                "SELECT stage, activity_log FROM crm.leads WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
            )
            .bind(lead_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (prev_stage, mut log_val) = prev.ok_or_else(AppError::not_found)?;
            let mut events = log_val.as_array_mut().cloned().unwrap_or_default();

            let mut stage_changed_to: Option<String> = None;
            if let Some(ref next_stage) = req.stage {
                if next_stage != &prev_stage {
                    stage_changed_to = Some(next_stage.clone());
                    events.push(json!({
                        "id": Uuid::new_v4(),
                        "kind": "stage_change",
                        "message": format!("Moved from '{prev_stage}' to '{next_stage}'"),
                        "actor_user_id": uid,
                        "at": Utc::now().to_rfc3339()
                    }));
                }
            }
            if let Some(note_text) = req
                .append_note
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let kind = req
                    .append_kind
                    .as_deref()
                    .filter(|k| matches!(*k, "note" | "whatsapp" | "n8n" | "call"))
                    .unwrap_or("note");
                events.push(json!({
                    "id": Uuid::new_v4(),
                    "kind": kind,
                    "message": note_text,
                    "actor_user_id": uid,
                    "at": Utc::now().to_rfc3339()
                }));
            }
            if events.len() > 100 {
                let excess = events.len() - 100;
                events.drain(0..excess);
            }
            let updated_log = Value::Array(events);

            let custom_data_patch = req.custom_data.filter(|v| v.is_object());
            let sql = format!(
                "UPDATE crm.leads SET \
                    full_name = COALESCE($2, full_name), \
                    phone = COALESCE($3, phone), \
                    email = COALESCE($4::text::extensions.citext, email), \
                    company_name = COALESCE($5, company_name), \
                    source = COALESCE($6, source), \
                    stage = COALESCE($7, stage), \
                    position = COALESCE($8, position), \
                    estimated_value_aed = COALESCE($9::float8::numeric(19,2), estimated_value_aed), \
                    ai_score = COALESCE($10, ai_score), \
                    assigned_to = COALESCE($11, assigned_to), \
                    notes = COALESCE($12, notes), \
                    activity_log = $13, \
                    custom_data = CASE WHEN $14::jsonb IS NULL THEN custom_data ELSE custom_data || $14::jsonb END, \
                    pipeline_id = COALESCE($15, pipeline_id), \
                    stage_id = COALESCE($16, stage_id), \
                    expected_close_date = COALESCE($17, expected_close_date), \
                    lost_reason = COALESCE($18, lost_reason) \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING {LEAD_COLUMNS}"
            );

            let lost_reason = req
                .lost_reason
                .map(|s| s.trim().chars().take(300).collect::<String>())
                .filter(|s| !s.is_empty());

            let row = sqlx::query_as::<_, LeadDto>(&sql)
                .bind(lead_id)
                .bind(full_name)
                .bind(phone)
                .bind(email)
                .bind(company_name)
                .bind(req.source)
                .bind(req.stage)
                .bind(req.position)
                .bind(req.estimated_value_aed)
                .bind(req.ai_score)
                .bind(req.assigned_to)
                .bind(req.notes)
                .bind(updated_log)
                .bind(custom_data_patch)
                .bind(req.pipeline_id)
                .bind(req.stage_id)
                .bind(req.expected_close_date)
                .bind(lost_reason)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            if stage_changed_to.as_deref() == Some("won") {
                let already: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM crm.fulfillment_orders WHERE lead_id = $1 AND deleted_at IS NULL)",
                )
                .bind(row.id)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                if !already {
                    let ord_hex = Uuid::new_v4().simple().to_string();
                    let trk_hex = Uuid::new_v4().simple().to_string();
                    let ord_no = format!("ORD-{}", &ord_hex[..8].to_uppercase());
                    let trk_no = format!("TRK-{}", &trk_hex[..10].to_uppercase());
                    sqlx::query(
                        "INSERT INTO crm.fulfillment_orders \
                         (tenant_id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, \
                          items_count, order_value_aed, status, tracking_code, created_by) \
                         VALUES ($1, $2, $3, $4, 'Fast-Pick A', 'A-04', 1, $5::float8::numeric(19,2), 'queued', $6, $7)",
                    )
                    .bind(tid)
                    .bind(row.id)
                    .bind(&ord_no)
                    .bind(&row.full_name)
                    .bind(row.estimated_value_aed.max(0.0))
                    .bind(&trk_no)
                    .bind(uid)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                }

                sqlx::query(
                    "INSERT INTO crm.domain_events (tenant_id, event_type, aggregate_type, aggregate_id, payload) \
                     VALUES ($1, 'deal.won', 'lead', $2, $3)",
                )
                .bind(tid)
                .bind(row.id)
                .bind(json!({
                    "full_name": row.full_name,
                    "estimated_value_aed": row.estimated_value_aed,
                    "prev_stage": prev_stage
                }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            }

            let diff = json!({
                "prev_stage": prev_stage,
                "next_stage": stage_changed_to.unwrap_or_else(|| row.stage.clone()),
                "has_note": req.append_note.as_deref().map(str::trim).is_some_and(|s| !s.is_empty()),
            });
            sqlx::query("SELECT security.write_crm_audit('lead.update', 'lead', $1, $2, NULL)")
                .bind(row.id.to_string())
                .bind(diff)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(lead))
}

/// Soft-deletes (archives) a lead. Hard DELETE is revoked from `moduiq_runtime`.
pub async fn delete_lead(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
    Query(query): Query<DeleteLeadQuery>,
) -> Result<StatusCode, AppError> {
    let reason = query
        .reason
        .map(|s| s.trim().chars().take(300).collect::<String>())
        .filter(|s| !s.is_empty());
    let uid = user.user_id;

    with_tenant_tx(&state, uid, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:delete')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let prev: Option<(String, String, Value)> = sqlx::query_as(
                "SELECT full_name, stage, activity_log \
                 FROM crm.leads WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
            )
            .bind(lead_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (name, stage, mut log_val) = prev.ok_or_else(AppError::not_found)?;
            let mut events = log_val.as_array_mut().cloned().unwrap_or_default();
            events.push(json!({
                "id": Uuid::new_v4(),
                "kind": "archived",
                "message": reason.as_deref().map(|r| format!("Lead archived: {r}")).unwrap_or_else(|| "Lead archived (recoverable)".to_string()),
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
                 WHERE id = $1 AND deleted_at IS NULL",
            )
            .bind(lead_id)
            .bind(uid)
            .bind(&reason)
            .bind(Value::Array(events))
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('lead.soft_delete', 'lead', $1, $2, $3)")
                .bind(lead_id.to_string())
                .bind(json!({ "full_name": name, "stage": stage }))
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

/// Restores a previously soft-deleted (archived) lead.
#[derive(Debug, Deserialize)]
pub struct ImportLeadsRequest {
    pub rows: Vec<CreateLeadRequest>,
    /// Duplicate strategy: "skip" (default), "update", or "create".
    #[serde(default = "default_duplicate_mode")]
    pub duplicate_mode: String,
}

fn default_duplicate_mode() -> String {
    "skip".to_string()
}

#[derive(Debug, Serialize)]
pub struct ImportRowError {
    pub row: usize,
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct ImportLeadsResponse {
    pub created: usize,
    pub updated: usize,
    pub skipped: usize,
    pub errors: Vec<ImportRowError>,
}

fn normalize_phone_digits(raw: &str) -> String {
    raw.chars().filter(|c| c.is_ascii_digit()).collect()
}

/// Bulk CSV/Excel import inside a single tenant transaction with duplicate matching
/// by normalized email OR digits-only phone (`skip` | `update` | `create`).
pub async fn import_leads(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<ImportLeadsRequest>,
) -> Result<Json<ImportLeadsResponse>, AppError> {
    if req.rows.is_empty() {
        return Err(AppError::bad_request("No rows provided to import."));
    }
    if req.rows.len() > 500 {
        return Err(AppError::bad_request(
            "Maximum 500 rows per import batch. Split larger files into smaller chunks.",
        ));
    }
    let dup_mode = req.duplicate_mode.trim().to_lowercase();
    if dup_mode != "skip" && dup_mode != "update" && dup_mode != "create" {
        return Err(AppError::bad_request(
            "duplicate_mode must be 'skip', 'update', or 'create'.",
        ));
    }

    let tid = user.tenant_id;
    let uid = user.user_id;
    let rows = req.rows;

    let result = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            // Load existing active emails and normalized phones once for fast duplicate detection.
            let existing: Vec<(Uuid, Option<String>, Option<String>)> = sqlx::query_as(
                "SELECT id, email::text, phone FROM crm.leads WHERE tenant_id = $1 AND deleted_at IS NULL",
            )
            .bind(tid)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut by_email: std::collections::HashMap<String, Uuid> =
                std::collections::HashMap::new();
            let mut by_phone: std::collections::HashMap<String, Uuid> =
                std::collections::HashMap::new();

            for (id, em, ph) in existing {
                if let Some(e) = em {
                    let norm = e.trim().to_lowercase();
                    if !norm.is_empty() {
                        by_email.insert(norm, id);
                    }
                }
                if let Some(p) = ph {
                    let digits = normalize_phone_digits(&p);
                    if digits.len() >= 7 {
                        by_phone.insert(digits, id);
                    }
                }
            }

            let mut created = 0usize;
            let mut updated = 0usize;
            let mut skipped = 0usize;
            let mut errors: Vec<ImportRowError> = Vec::new();

            for (idx, row) in rows.into_iter().enumerate() {
                let row_num = idx + 1;
                let full_name = row.full_name.trim().to_string();
                if full_name.is_empty() || full_name.len() > 160 {
                    errors.push(ImportRowError {
                        row: row_num,
                        reason: "Full name is required (max 160 chars).".to_string(),
                    });
                    continue;
                }
                let stage = if VALID_STAGES.contains(&row.stage.trim()) {
                    row.stage.trim().to_string()
                } else {
                    "new".to_string()
                };
                let source = if VALID_SOURCES.contains(&row.source.trim()) {
                    row.source.trim().to_string()
                } else {
                    "manual".to_string()
                };
                let value = if row.estimated_value_aed.is_finite() && row.estimated_value_aed >= 0.0
                {
                    row.estimated_value_aed
                } else {
                    0.0
                };
                let ai_score = row.ai_score.filter(|s| (0..=100).contains(s));
                let email = row
                    .email
                    .map(|e| e.trim().to_lowercase())
                    .filter(|e| !e.is_empty());
                let phone = row
                    .phone
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty());
                let phone_digits = phone.as_deref().map(normalize_phone_digits).filter(|d| d.len() >= 7);
                let company_name = row
                    .company_name
                    .map(|c| c.trim().to_string())
                    .filter(|c| !c.is_empty());
                let custom_data = if row.custom_data.is_object() {
                    row.custom_data
                } else {
                    json!({})
                };

                let dup_id = email
                    .as_ref()
                    .and_then(|e| by_email.get(e).copied())
                    .or_else(|| phone_digits.as_ref().and_then(|d| by_phone.get(d).copied()));

                if let Some(existing_id) = dup_id {
                    if dup_mode == "skip" {
                        skipped += 1;
                        continue;
                    } else if dup_mode == "update" {
                        sqlx::query(
                            "UPDATE crm.leads \
                             SET full_name = $2, \
                                 phone = COALESCE($3, phone), \
                                 email = COALESCE($4::text::extensions.citext, email), \
                                 company_name = COALESCE($5, company_name), \
                                 estimated_value_aed = CASE WHEN $6::float8 > 0 THEN $6::float8::numeric(19,2) ELSE estimated_value_aed END, \
                                 notes = CASE WHEN length($7) > 0 THEN $7 ELSE notes END, \
                                 custom_data = custom_data || $8 \
                             WHERE id = $1 AND tenant_id = $9 AND deleted_at IS NULL",
                        )
                        .bind(existing_id)
                        .bind(&full_name)
                        .bind(&phone)
                        .bind(&email)
                        .bind(&company_name)
                        .bind(value)
                        .bind(&row.notes)
                        .bind(&custom_data)
                        .bind(tid)
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                        if let Some(ref e) = email {
                            by_email.insert(e.clone(), existing_id);
                        }
                        if let Some(ref d) = phone_digits {
                            by_phone.insert(d.clone(), existing_id);
                        }
                        updated += 1;
                        continue;
                    }
                }

                let initial_event = json!([{
                    "id": Uuid::new_v4(),
                    "kind": "imported",
                    "message": format!("Imported from spreadsheet ({source})"),
                    "actor_user_id": uid,
                    "at": Utc::now().to_rfc3339()
                }]);

                let new_id: Uuid = sqlx::query_scalar(
                    "INSERT INTO crm.leads \
                     (tenant_id, full_name, phone, email, company_name, source, stage, position, \
                      estimated_value_aed, ai_score, assigned_to, notes, custom_data, activity_log, created_by) \
                     VALUES ($1, $2, $3, $4::text::extensions.citext, $5, $6, $7, \
                             COALESCE((SELECT MAX(position) + 1 FROM crm.leads WHERE tenant_id = $1 AND stage = $7 AND deleted_at IS NULL), 0), \
                             $8::float8::numeric(19,2), $9, $10, $11, $12, $13, $14) \
                     RETURNING id",
                )
                .bind(tid)
                .bind(&full_name)
                .bind(&phone)
                .bind(&email)
                .bind(&company_name)
                .bind(&source)
                .bind(&stage)
                .bind(value)
                .bind(ai_score)
                .bind(row.assigned_to)
                .bind(&row.notes)
                .bind(&custom_data)
                .bind(&initial_event)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                if let Some(ref e) = email {
                    by_email.insert(e.clone(), new_id);
                }
                if let Some(ref d) = phone_digits {
                    by_phone.insert(d.clone(), new_id);
                }
                created += 1;
            }

            if created > 0 || updated > 0 {
                sqlx::query("SELECT security.write_crm_audit('lead.create', 'lead', 'bulk_import', $1, NULL)")
                    .bind(json!({
                        "created": created,
                        "updated": updated,
                        "skipped": skipped,
                        "duplicate_mode": dup_mode
                    }))
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            Ok(ImportLeadsResponse {
                created,
                updated,
                skipped,
                errors,
            })
        })
    })
    .await?;

    Ok(Json(result))
}

pub async fn restore_lead(
    State(state): State<AppState>,
    user: TenantUser,
    Path(lead_id): Path<Uuid>,
) -> Result<Json<LeadDto>, AppError> {
    let uid = user.user_id;
    let lead = with_tenant_tx(&state, uid, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:restore')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let prev: Option<(String, Value)> = sqlx::query_as(
                "SELECT full_name, activity_log \
                 FROM crm.leads WHERE id = $1 AND deleted_at IS NOT NULL FOR UPDATE",
            )
            .bind(lead_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (name, mut log_val) = prev.ok_or_else(AppError::not_found)?;
            let mut events = log_val.as_array_mut().cloned().unwrap_or_default();
            events.push(json!({
                "id": Uuid::new_v4(),
                "kind": "restored",
                "message": "Lead restored from archive",
                "actor_user_id": uid,
                "at": Utc::now().to_rfc3339()
            }));
            if events.len() > 100 {
                events.drain(0..(events.len() - 100));
            }

            let sql = format!(
                "UPDATE crm.leads \
                 SET deleted_at = NULL, deleted_by = NULL, deleted_by_actor_type = NULL, \
                     delete_reason = NULL, activity_log = $2 \
                 WHERE id = $1 AND deleted_at IS NOT NULL \
                 RETURNING {LEAD_COLUMNS}"
            );
            let row = sqlx::query_as::<_, LeadDto>(&sql)
                .bind(lead_id)
                .bind(Value::Array(events))
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('lead.restore', 'lead', $1, $2, NULL)")
                .bind(lead_id.to_string())
                .bind(json!({ "full_name": name, "stage": row.stage }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(lead))
}
