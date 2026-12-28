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

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct EmailCampaignDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub segment_id: Option<Uuid>,
    pub segment_name: Option<String>,
    pub name: String,
    pub subject: String,
    pub preview_text: String,
    pub body_text: String,
    pub status: String,
    pub recipient_count: i32,
    pub sent_count: i32,
    pub open_count: i32,
    pub click_count: i32,
    pub scheduled_at: Option<DateTime<Utc>>,
    pub sent_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateEmailCampaignRequest {
    pub segment_id: Option<Uuid>,
    pub name: String,
    pub subject: String,
    #[serde(default)]
    pub preview_text: String,
    pub body_text: String,
}

#[derive(Debug, Serialize)]
pub struct SendCampaignResponse {
    pub id: Uuid,
    pub status: String,
    pub recipient_count: i32,
    pub sent_count: i32,
}

pub async fn list_email_campaigns(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<EmailCampaignDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, EmailCampaignDto>(
                "SELECT c.id, c.tenant_id, c.segment_id, s.name AS segment_name, \
                        c.name, c.subject, c.preview_text, c.body_text, c.status, \
                        c.recipient_count, c.sent_count, c.open_count, c.click_count, \
                        c.scheduled_at, c.sent_at, c.created_at, c.updated_at \
                 FROM crm.email_campaigns c \
                 LEFT JOIN crm.segments s ON s.id = c.segment_id AND s.deleted_at IS NULL \
                 WHERE c.deleted_at IS NULL \
                 ORDER BY c.created_at DESC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(rows))
}

pub async fn create_email_campaign(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateEmailCampaignRequest>,
) -> Result<(StatusCode, Json<EmailCampaignDto>), AppError> {
    let name = req.name.trim().to_string();
    let subject = req.subject.trim().to_string();
    let body_text = req.body_text.trim().to_string();
    if name.is_empty() || subject.is_empty() || body_text.is_empty() {
        return Err(AppError::bad_request("Campaign name, subject, and body are required."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;

    let created = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let seg_name: Option<String> = if let Some(sid) = req.segment_id {
                sqlx::query_scalar("SELECT name FROM crm.segments WHERE id = $1 AND deleted_at IS NULL")
                    .bind(sid)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?
            } else {
                None
            };

            let row = sqlx::query_as::<_, EmailCampaignDto>(
                "INSERT INTO crm.email_campaigns \
                 (tenant_id, segment_id, name, subject, preview_text, body_text, status, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, 'draft', $7) \
                 RETURNING id, tenant_id, segment_id, $8::text AS segment_name, \
                           name, subject, preview_text, body_text, status, \
                           recipient_count, sent_count, open_count, click_count, \
                           scheduled_at, sent_at, created_at, updated_at",
            )
            .bind(tid)
            .bind(req.segment_id)
            .bind(&name)
            .bind(&subject)
            .bind(req.preview_text.trim())
            .bind(&body_text)
            .bind(uid)
            .bind(seg_name)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn send_email_campaign(
    State(state): State<AppState>,
    user: TenantUser,
    Path(campaign_id): Path<Uuid>,
) -> Result<Json<SendCampaignResponse>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let res = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let camp: Option<(Option<Uuid>, String, String, String)> = sqlx::query_as(
                "SELECT segment_id, name, subject, body_text \
                 FROM crm.email_campaigns WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
            )
            .bind(campaign_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (segment_id, camp_name, subject, body_text) = camp.ok_or_else(AppError::not_found)?;

            let filter_json: Value = if let Some(sid) = segment_id {
                sqlx::query_scalar("SELECT filter_json FROM crm.segments WHERE id = $1 AND deleted_at IS NULL")
                    .bind(sid)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?
                    .unwrap_or_else(|| json!({}))
            } else {
                json!({})
            };

            let stage = filter_json.get("stage").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
            let source = filter_json.get("source").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
            let min_score = filter_json.get("min_score").and_then(|v| v.as_i64()).map(|n| n as i16);
            let min_val = filter_json.get("min_value_aed").and_then(|v| v.as_f64());

            let recipients: Vec<(Uuid, String, Option<String>)> = sqlx::query_as(
                "SELECT id, full_name, company_name FROM crm.leads \
                 WHERE deleted_at IS NULL AND email IS NOT NULL \
                   AND ($1::text IS NULL OR stage = $1) \
                   AND ($2::text IS NULL OR source = $2) \
                   AND ($3::smallint IS NULL OR COALESCE(ai_score, 0) >= $3) \
                   AND ($4::float8 IS NULL OR estimated_value_aed >= $4::float8::numeric(19,2)) \
                 LIMIT 500",
            )
            .bind(stage)
            .bind(source)
            .bind(min_score)
            .bind(min_val)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let count = recipients.len() as i32;
            for (lead_id, full_name, company_name) in &recipients {
                let comp = company_name.as_deref().unwrap_or("your company");
                let rendered_subj = subject
                    .replace("{{full_name}}", full_name)
                    .replace("{{company_name}}", comp);
                let rendered_body = body_text
                    .replace("{{full_name}}", full_name)
                    .replace("{{company_name}}", comp);

                sqlx::query(
                    "INSERT INTO crm.lead_activities (tenant_id, lead_id, kind, subject, body, created_by) \
                     VALUES ($1, $2, 'email', $3, $4, $5)",
                )
                .bind(tid)
                .bind(lead_id)
                .bind(rendered_subj)
                .bind(rendered_body)
                .bind(uid)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            }

            sqlx::query(
                "UPDATE crm.email_campaigns SET \
                    status = 'sent', recipient_count = $2, sent_count = $2, sent_at = NOW() \
                 WHERE id = $1",
            )
            .bind(campaign_id)
            .bind(count)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.domain_events (tenant_id, event_type, aggregate_type, aggregate_id, payload) \
                 VALUES ($1, 'marketing.email_sent', 'email_campaign', $2, $3)",
            )
            .bind(tid)
            .bind(campaign_id)
            .bind(json!({ "name": camp_name, "recipient_count": count, "segment_id": segment_id }))
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(SendCampaignResponse {
                id: campaign_id,
                status: "sent".to_string(),
                recipient_count: count,
                sent_count: count,
            })
        })
    })
    .await?;

    Ok(Json(res))
}

pub async fn delete_email_campaign(
    State(state): State<AppState>,
    user: TenantUser,
    Path(campaign_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            let res = sqlx::query("UPDATE crm.email_campaigns SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL")
                .bind(campaign_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            if res.rows_affected() == 0 {
                return Err(AppError::not_found());
            }
            Ok(())
        })
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
