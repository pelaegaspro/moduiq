use std::time::Duration;

use axum::extract::{Query, State};
use axum::Json;
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;
use crate::routes::connectors::validate_outbound_https_url;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Deserialize, Default)]
pub struct WeeklyBriefingQuery {
    pub lang: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
pub struct WeeklyBriefingMetrics {
    pub new_leads_7d: i64,
    pub won_leads_7d: i64,
    pub lost_leads_7d: i64,
    pub total_active_leads: i64,
    pub open_pipeline_aed: f64,
    pub won_value_aed: f64,
    pub calls_logged_7d: i64,
    pub open_tasks: i64,
    pub overdue_tasks: i64,
    pub completed_tasks_7d: i64,
}

#[derive(Debug, Serialize)]
pub struct WeeklyBriefingResponse {
    pub tenant_name: String,
    pub period_start: String,
    pub period_end: String,
    pub language: String,
    pub metrics: WeeklyBriefingMetrics,
    pub spoken_script: String,
}

#[derive(Debug, Deserialize)]
pub struct TriggerCallRequest {
    pub phone_number: String,
    pub webhook_url: String,
    #[serde(default = "default_lang")]
    pub language: String,
    pub recipient_name: Option<String>,
}

fn default_lang() -> String {
    "en".to_string()
}

#[derive(Debug, Serialize)]
pub struct TriggerCallResponse {
    pub dispatched: bool,
    pub webhook_status: u16,
    pub spoken_script: String,
    pub dispatched_at: String,
}

/// Derive a domain- and tenant-separated HMAC-SHA256 signing key for outbound
/// voice briefing webhooks so the master DB-context key is never exposed in signatures.
pub fn derive_briefing_webhook_key(master_hmac_secret: &[u8], tenant_id: Uuid) -> [u8; 32] {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(master_hmac_secret)
        .expect("HMAC accepts any key length");
    mac.update(b"moduiq:briefing-webhook:v1:");
    mac.update(tenant_id.as_bytes());
    let out = mac.finalize().into_bytes();
    let mut key = [0u8; 32];
    key.copy_from_slice(&out[..32]);
    key
}

pub fn sign_briefing_payload(master_hmac_secret: &[u8], tenant_id: Uuid, body: &[u8]) -> String {
    let derived = derive_briefing_webhook_key(master_hmac_secret, tenant_id);
    let mut mac = <HmacSha256 as Mac>::new_from_slice(&derived)
        .expect("HMAC accepts any key length");
    mac.update(body);
    hex::encode(mac.finalize().into_bytes())
}

fn format_spoken_aed(v: f64) -> String {
    let rounded = v.round() as i64;
    let s = rounded.to_string();
    let bytes = s.as_bytes();
    let mut out = String::new();
    for (i, b) in bytes.iter().enumerate() {
        if i > 0 && (bytes.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(*b as char);
    }
    out
}

fn build_spoken_script(tenant: &str, m: &WeeklyBriefingMetrics, lang: &str) -> String {
    let open_val = format_spoken_aed(m.open_pipeline_aed);
    let won_val = format_spoken_aed(m.won_value_aed);
    match lang {
        "ta" => format!(
            "Vanakkam. {tenant} varanthira CRM surukkam itho. Intha varam {new} puthiya padhivugal vanthullana. {won} deals vetrikaramaga mudinthana, mathippu {won_val} dirhams. {lost} deals izhakkappattana. {calls} phone call log seiyappattullana. Tharpothu moththa pipeline mathippu {open_val} dirhams. {open_t} tasks niluvaiyil ullana, athil {overdue} kaalavathiyagi ullana. Nalla vaara iruthi amaikattum.",
            new = m.new_leads_7d,
            won = m.won_leads_7d,
            lost = m.lost_leads_7d,
            calls = m.calls_logged_7d,
            open_t = m.open_tasks,
            overdue = m.overdue_tasks,
        ),
        "ar" => format!(
            "Marhaba. Hatha mulakhas {tenant} al-usbu'i. Khilal hatha al-usbu', tamma idafat {new} sijillat jadida, wa tamma ighlaq {won} safaqat bi-qimat {won_val} dirham, wa khasarat {lost}. Tamma tasjil {calls} mukalamat. Qimat al-masar al-mali al-hali {open_val} dirham. Ladaykum {open_t} maham maftuha minha {overdue} muta'akhira.",
            new = m.new_leads_7d,
            won = m.won_leads_7d,
            lost = m.lost_leads_7d,
            calls = m.calls_logged_7d,
            open_t = m.open_tasks,
            overdue = m.overdue_tasks,
        ),
        _ => format!(
            "Hello. Here is your weekly {tenant} update. Over the past 7 days, your team added {new} new records, closed {won} won worth {won_val} dirhams, and lost {lost}. {calls} phone calls were logged. Your active pipeline now stands at {open_val} dirhams, with {open_t} open tasks and {overdue} overdue. {done} tasks were completed this week. Have a great weekend.",
            new = m.new_leads_7d,
            won = m.won_leads_7d,
            lost = m.lost_leads_7d,
            calls = m.calls_logged_7d,
            open_t = m.open_tasks,
            overdue = m.overdue_tasks,
            done = m.completed_tasks_7d,
        ),
    }
}

async fn load_weekly_metrics(
    state: &AppState,
    user: &TenantUser,
) -> Result<(String, WeeklyBriefingMetrics), AppError> {
    let tid = user.tenant_id;
    with_tenant_tx(state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let tenant_name: String = sqlx::query_scalar(
                "SELECT name FROM platform.tenants WHERE id = $1",
            )
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .unwrap_or_else(|| "ModuIQ".to_string());

            let (new_leads_7d, won_leads_7d, lost_leads_7d, total_active_leads, open_pipeline_aed, won_value_aed): (i64, i64, i64, i64, f64, f64) =
                sqlx::query_as(
                    "SELECT \
                       COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::bigint, \
                       COUNT(*) FILTER (WHERE stage = 'won' AND updated_at >= NOW() - INTERVAL '7 days')::bigint, \
                       COUNT(*) FILTER (WHERE stage = 'lost' AND updated_at >= NOW() - INTERVAL '7 days')::bigint, \
                       COUNT(*)::bigint, \
                       COALESCE(SUM(estimated_value_aed) FILTER (WHERE stage <> 'lost'), 0)::float8, \
                       COALESCE(SUM(estimated_value_aed) FILTER (WHERE stage = 'won' AND updated_at >= NOW() - INTERVAL '7 days'), 0)::float8 \
                     FROM crm.leads \
                     WHERE tenant_id = $1 AND deleted_at IS NULL",
                )
                .bind(tid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let calls_logged_7d: i64 = sqlx::query_scalar(
                "SELECT COUNT(*)::bigint \
                 FROM crm.leads l, \
                      jsonb_array_elements(l.activity_log) AS ev \
                 WHERE l.tenant_id = $1 \
                   AND l.deleted_at IS NULL \
                   AND ev->>'kind' = 'call' \
                   AND (ev->>'at')::timestamptz >= NOW() - INTERVAL '7 days'",
            )
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .unwrap_or(0);

            let (open_tasks, overdue_tasks, completed_tasks_7d): (i64, i64, i64) = sqlx::query_as(
                "SELECT \
                   COUNT(*) FILTER (WHERE status <> 'done')::bigint, \
                   COUNT(*) FILTER (WHERE status <> 'done' AND due_date IS NOT NULL AND due_date < CURRENT_DATE)::bigint, \
                   COUNT(*) FILTER (WHERE status = 'done' AND completed_at >= NOW() - INTERVAL '7 days')::bigint \
                 FROM crm.tasks \
                 WHERE tenant_id = $1 AND deleted_at IS NULL",
            )
            .bind(tid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok((
                tenant_name,
                WeeklyBriefingMetrics {
                    new_leads_7d,
                    won_leads_7d,
                    lost_leads_7d,
                    total_active_leads,
                    open_pipeline_aed,
                    won_value_aed,
                    calls_logged_7d,
                    open_tasks,
                    overdue_tasks,
                    completed_tasks_7d,
                },
            ))
        })
    })
    .await
}

pub async fn get_weekly_briefing(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<WeeklyBriefingQuery>,
) -> Result<Json<WeeklyBriefingResponse>, AppError> {
    let lang = match query.lang.as_deref() {
        Some("ta") => "ta",
        Some("ar") => "ar",
        _ => "en",
    };
    let (tenant_name, metrics) = load_weekly_metrics(&state, &user).await?;
    let spoken_script = build_spoken_script(&tenant_name, &metrics, lang);
    let now = Utc::now();
    let start = now - chrono::Duration::days(7);

    Ok(Json(WeeklyBriefingResponse {
        tenant_name,
        period_start: start.to_rfc3339(),
        period_end: now.to_rfc3339(),
        language: lang.to_string(),
        metrics,
        spoken_script,
    }))
}

/// Dispatches an HMAC-signed JSON payload (metrics + spoken script + recipient phone)
/// to the tenant's HTTPS voice webhook (n8n / Twilio Voice / Vapi / Retell AI).
/// Protected by owner/admin permission (`tenant:update`) and the strict SSRF guard.
pub async fn trigger_weekly_call(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<TriggerCallRequest>,
) -> Result<Json<TriggerCallResponse>, AppError> {
    // Enforce owner/admin permission before reading metrics or sending any outbound webhook.
    let tid = user.tenant_id;
    with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tenant:update')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    let phone = req.phone_number.trim().to_string();
    let digits_len = phone.chars().filter(|c| c.is_ascii_digit()).count();
    if digits_len < 7 || digits_len > 16 {
        return Err(AppError::bad_request(
            "Enter a valid phone number with country code (e.g., +971 50 123 4567).",
        ));
    }

    let safe_url = validate_outbound_https_url(&req.webhook_url)?;
    let lang = match req.language.as_str() {
        "ta" => "ta",
        "ar" => "ar",
        _ => "en",
    };

    let (tenant_name, metrics) = load_weekly_metrics(&state, &user).await?;
    let spoken_script = build_spoken_script(&tenant_name, &metrics, lang);
    let now = Utc::now().to_rfc3339();

    let payload: Value = json!({
        "event": "moduiq.weekly_voice_briefing",
        "tenant_id": user.tenant_id,
        "tenant_name": tenant_name,
        "recipient_name": req.recipient_name.unwrap_or_else(|| "Workspace Owner".to_string()),
        "phone_number": phone,
        "language": lang,
        "spoken_script": spoken_script,
        "metrics": metrics,
        "triggered_at": now,
    });
    let body_bytes = serde_json::to_vec(&payload).map_err(|_| AppError::internal())?;

    let sig_hex = sign_briefing_payload(&state.config.hmac_secret_bytes, user.tenant_id, &body_bytes);

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| AppError::internal())?;

    let resp = client
        .post(&safe_url)
        .header("Content-Type", "application/json")
        .header("X-ModuIQ-Signature", format!("sha256={sig_hex}"))
        .body(body_bytes)
        .send()
        .await
        .map_err(|_| AppError::bad_request("Could not reach the configured voice webhook URL."))?;

    let status = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(AppError::bad_request(format!(
            "Voice webhook returned HTTP {status}. Check your n8n / Twilio / Vapi endpoint."
        )));
    }

    Ok(Json(TriggerCallResponse {
        dispatched: true,
        webhook_status: status,
        spoken_script,
        dispatched_at: now,
    }))
}
