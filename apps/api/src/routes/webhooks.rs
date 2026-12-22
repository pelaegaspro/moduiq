use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::routes::mcp::authenticate_mcp;

const VALID_SOURCES: &[&str] = &["whatsapp", "meta_ads", "website", "manual", "referral"];

#[derive(Debug, Deserialize)]
pub struct InboundWebhookRequest {
    pub full_name: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub company_name: Option<String>,
    #[serde(default = "default_source")]
    pub source: String,
    pub message: Option<String>,
    #[serde(default = "default_kind")]
    pub channel: String,
    pub estimated_value_aed: Option<f64>,
    pub ai_score: Option<i16>,
    #[serde(default = "default_obj")]
    pub custom_data: Value,
}

fn default_source() -> String {
    "whatsapp".to_string()
}

fn default_kind() -> String {
    "whatsapp".to_string()
}

fn default_obj() -> Value {
    json!({})
}

#[derive(Debug, Serialize)]
pub struct InboundWebhookResponse {
    pub action: &'static str,
    pub lead_id: Uuid,
    pub full_name: String,
    pub stage: String,
    pub message_appended: bool,
}

fn phone_digits(raw: &str) -> String {
    raw.chars().filter(|c| c.is_ascii_digit()).collect()
}

/// Real inbound WhatsApp / Meta Ads / n8n webhook receiver.
/// Authenticated strictly via a scoped ModuIQ Bearer token (`leads:write` scope)
/// verified on `auth_pool` (SHA-256 hash), then executed inside `with_tenant_tx_as_actor`
/// with `actor_type = 'mcp_client'` so FORCE RLS + full audit logging remain intact.
pub async fn inbound_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<InboundWebhookRequest>,
) -> Result<(StatusCode, Json<InboundWebhookResponse>), AppError> {
    let principal = authenticate_mcp(&state, &headers).await?;
    if !principal.scopes.iter().any(|s| s == "leads:write") {
        return Err(AppError::forbidden());
    }

    let email = req
        .email
        .map(|e| e.trim().to_lowercase())
        .filter(|e| !e.is_empty());
    let phone = req
        .phone
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty());
    let digits = phone
        .as_deref()
        .map(phone_digits)
        .filter(|d| d.len() >= 7);
    let raw_name = req
        .full_name
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty());

    if email.is_none() && phone.is_none() && raw_name.is_none() {
        return Err(AppError::bad_request(
            "Provide at least phone, email, or full_name.",
        ));
    }

    let source = if VALID_SOURCES.contains(&req.source.trim()) {
        req.source.trim().to_string()
    } else {
        "whatsapp".to_string()
    };
    let kind = if req.channel == "webhook" || req.channel == "meta_ads" || req.channel == "whatsapp"
    {
        req.channel.clone()
    } else {
        "whatsapp".to_string()
    };
    let message = req
        .message
        .map(|m| m.trim().chars().take(1200).collect::<String>())
        .filter(|m| !m.is_empty());
    let ai_score = req.ai_score.filter(|s| (0..=100).contains(s));
    let value_aed = req
        .estimated_value_aed
        .filter(|v| v.is_finite() && *v >= 0.0);
    let custom_data = if req.custom_data.is_object() {
        req.custom_data
    } else {
        json!({})
    };
    let company_name = req
        .company_name
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty());

    let tid = principal.tenant_id;
    let uid = principal.user_id;
    let mcp_id = principal.token_id.to_string();

    let (status_code, resp) = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            // Tag transaction so security.write_crm_audit attributes mutations to this MCP client
            sqlx::query("SELECT set_config('app.actor_type', 'mcp_client', true)")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            sqlx::query("SELECT set_config('app.mcp_client_id', $1, true)")
                .bind(&mcp_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            // Match existing active lead by email or normalized phone digits inside tenant RLS scope.
                let mut existing: Option<(Uuid, String, String, Value)> = None;
                if let Some(ref em) = email {
                    existing = sqlx::query_as(
                        "SELECT id, full_name, stage, activity_log \
                         FROM crm.leads \
                         WHERE tenant_id = $1 AND deleted_at IS NULL AND lower(email::text) = $2 \
                         LIMIT 1",
                    )
                    .bind(tid)
                    .bind(em)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                }
                if existing.is_none() {
                    if let Some(ref dig) = digits {
                        existing = sqlx::query_as(
                            "SELECT id, full_name, stage, activity_log \
                             FROM crm.leads \
                             WHERE tenant_id = $1 AND deleted_at IS NULL \
                               AND regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') = $2 \
                             LIMIT 1",
                        )
                        .bind(tid)
                        .bind(dig)
                        .fetch_optional(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    }
                }

                if let Some((lead_id, existing_name, existing_stage, log_val)) = existing {
                    let mut events = log_val.as_array().cloned().unwrap_or_default();
                    let appended = if let Some(ref msg) = message {
                        events.push(json!({
                            "id": Uuid::new_v4(),
                            "kind": kind,
                            "direction": "inbound",
                            "message": msg,
                            "actor_user_id": uid,
                            "at": Utc::now().to_rfc3339()
                        }));
                        if events.len() > 120 {
                            events.drain(0..(events.len() - 120));
                        }
                        true
                    } else {
                        false
                    };

                    sqlx::query(
                        "UPDATE crm.leads \
                         SET ai_score = COALESCE($2, ai_score), \
                             estimated_value_aed = COALESCE($3::float8::numeric(19,2), estimated_value_aed), \
                             custom_data = custom_data || $4, \
                             activity_log = $5 \
                         WHERE id = $1 AND tenant_id = $6 AND deleted_at IS NULL",
                    )
                    .bind(lead_id)
                    .bind(ai_score)
                    .bind(value_aed)
                    .bind(&custom_data)
                    .bind(Value::Array(events))
                    .bind(tid)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    return Ok((
                        StatusCode::OK,
                        InboundWebhookResponse {
                            action: "updated",
                            lead_id,
                            full_name: existing_name,
                            stage: existing_stage,
                            message_appended: appended,
                        },
                    ));
                }

                // Create new lead from inbound webhook
                let display_name = raw_name
                    .or_else(|| phone.clone())
                    .or_else(|| email.clone())
                    .unwrap_or_else(|| "WhatsApp Inquiry".to_string());
                let mut events = vec![json!({
                    "id": Uuid::new_v4(),
                    "kind": "created",
                    "message": format!("Inbound lead created via {source}"),
                    "actor_user_id": uid,
                    "at": Utc::now().to_rfc3339()
                })];
                let appended = if let Some(ref msg) = message {
                    events.push(json!({
                        "id": Uuid::new_v4(),
                        "kind": kind,
                        "direction": "inbound",
                        "message": msg,
                        "actor_user_id": uid,
                        "at": Utc::now().to_rfc3339()
                    }));
                    true
                } else {
                    false
                };
                let events_val = Value::Array(events);

                let lead_id: Uuid = sqlx::query_scalar(
                    "INSERT INTO crm.leads \
                     (tenant_id, full_name, phone, email, company_name, source, stage, position, \
                      estimated_value_aed, ai_score, notes, custom_data, activity_log, created_by) \
                     VALUES ($1, $2, $3, $4::text::extensions.citext, $5, $6, 'new', \
                             COALESCE((SELECT MAX(position) + 1 FROM crm.leads WHERE tenant_id = $1 AND stage = 'new' AND deleted_at IS NULL), 0), \
                             $7::float8::numeric(19,2), $8, '', $9, $10, $11) \
                     RETURNING id",
                )
                .bind(tid)
                .bind(&display_name)
                .bind(&phone)
                .bind(&email)
                .bind(&company_name)
                .bind(&source)
                .bind(value_aed.unwrap_or(0.0))
                .bind(ai_score)
                .bind(&custom_data)
                .bind(&events_val)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                sqlx::query("SELECT security.write_crm_audit('lead.create', 'lead', $1, $2, NULL)")
                    .bind(lead_id.to_string())
                    .bind(json!({ "source": source, "via": "inbound_webhook" }))
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                Ok((
                    StatusCode::CREATED,
                    InboundWebhookResponse {
                        action: "created",
                        lead_id,
                        full_name: display_name,
                        stage: "new".to_string(),
                        message_appended: appended,
                    },
                ))
            })
        },
    )
    .await?;

    Ok((status_code, Json(resp)))
}
