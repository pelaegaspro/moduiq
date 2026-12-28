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

const VALID_PLATFORMS: &[&str] = &["meta_ads", "google_ads", "tiktok_ads", "linkedin_ads", "seo_organic"];
const VALID_CAMPAIGN_STATUSES: &[&str] = &["draft", "active", "paused", "ended"];
const VALID_CURRENCIES: &[&str] = &["AED", "INR", "USD", "EUR", "SAR"];

#[derive(Debug, Serialize, sqlx::FromRow)]
struct CampaignRow {
    id: Uuid,
    tenant_id: Uuid,
    name: String,
    platform: String,
    utm_campaign: String,
    status: String,
    currency: String,
    budget_amount: f64,
    spend_amount: f64,
    impressions: i64,
    clicks: i64,
    landing_url: Option<String>,
    start_date: Option<NaiveDate>,
    end_date: Option<NaiveDate>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct AdCampaignDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub platform: String,
    pub utm_campaign: String,
    pub status: String,
    pub currency: String,
    pub budget_amount: f64,
    pub spend_amount: f64,
    pub impressions: i64,
    pub clicks: i64,
    pub ctr_pct: f64,
    pub cpc: f64,
    pub attributed_leads: i64,
    pub attributed_pipeline: f64,
    pub won_revenue: f64,
    pub cpl: f64,
    pub roas: f64,
    pub landing_url: Option<String>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateAdCampaignRequest {
    pub name: String,
    #[serde(default = "default_platform")]
    pub platform: String,
    #[serde(default)]
    pub utm_campaign: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default = "default_currency")]
    pub currency: String,
    #[serde(default)]
    pub budget_amount: f64,
    #[serde(default)]
    pub spend_amount: f64,
    #[serde(default)]
    pub impressions: i64,
    #[serde(default)]
    pub clicks: i64,
    pub landing_url: Option<String>,
    pub start_date: Option<NaiveDate>,
    pub end_date: Option<NaiveDate>,
}

fn default_platform() -> String { "meta_ads".into() }
fn default_status() -> String { "active".into() }
fn default_currency() -> String { "AED".into() }

#[derive(Debug, Deserialize)]
pub struct UpdateAdCampaignRequest {
    pub status: Option<String>,
    pub spend_amount: Option<f64>,
    pub impressions: Option<i64>,
    pub clicks: Option<i64>,
    pub budget_amount: Option<f64>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SeoPageDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub url: String,
    pub title: String,
    pub meta_description: String,
    pub primary_keyword: String,
    pub current_rank: Option<i32>,
    pub target_rank: Option<i32>,
    pub monthly_traffic: i32,
    pub seo_score: i16,
    pub indexed: bool,
    pub status: String,
    pub audit_issues: Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSeoPageRequest {
    pub url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub meta_description: String,
    #[serde(default)]
    pub primary_keyword: String,
    pub current_rank: Option<i32>,
    pub target_rank: Option<i32>,
    #[serde(default)]
    pub monthly_traffic: i32,
    #[serde(default = "default_true")]
    pub indexed: bool,
}

fn default_true() -> bool { true }

#[derive(Debug, Deserialize)]
pub struct UpdateSeoPageRequest {
    pub title: Option<String>,
    pub meta_description: Option<String>,
    pub primary_keyword: Option<String>,
    pub current_rank: Option<i32>,
    pub target_rank: Option<i32>,
    pub monthly_traffic: Option<i32>,
    pub indexed: Option<bool>,
}

fn audit_seo_page(url: &str, title: &str, meta_desc: &str, keyword: &str, indexed: bool) -> (i16, String, Value) {
    let mut score: i32 = 0;
    let mut issues: Vec<String> = Vec::new();
    let title_len = title.trim().chars().count();
    let meta_len = meta_desc.trim().chars().count();
    let kw = keyword.trim().to_lowercase();

    if (30..=60).contains(&title_len) {
        score += 25;
    } else if title_len > 0 {
        score += 12;
        issues.push(format!("Title length is {title_len} chars (ideal: 30–60)."));
    } else {
        issues.push("Missing page title.".into());
    }

    if (120..=160).contains(&meta_len) {
        score += 25;
    } else if meta_len > 0 {
        score += 12;
        issues.push(format!("Meta description is {meta_len} chars (ideal: 120–160)."));
    } else {
        issues.push("Missing meta description.".into());
    }

    if !kw.is_empty() && title.to_lowercase().contains(&kw) {
        score += 20;
    } else if !kw.is_empty() {
        issues.push(format!("Primary keyword '{keyword}' not found in title."));
    } else {
        issues.push("No primary keyword set.".into());
    }

    let slug_kw = kw.replace(' ', "-");
    if !kw.is_empty() && (url.to_lowercase().contains(&slug_kw) || url.to_lowercase().contains(&kw)) {
        score += 15;
    } else if !kw.is_empty() {
        issues.push("Primary keyword missing from URL slug.".into());
    }

    if indexed {
        score += 15;
    } else {
        issues.push("Page is marked non-indexed (hidden from search).".into());
    }

    let final_score = score.clamp(0, 100) as i16;
    let status = if final_score >= 80 {
        "optimized"
    } else if final_score >= 45 {
        "needs_work"
    } else {
        "draft"
    };
    (final_score, status.to_string(), json!(issues))
}

pub async fn list_campaigns(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<AdCampaignDto>>, AppError> {
    let out = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, CampaignRow>(
                "SELECT id, tenant_id, name, platform, utm_campaign, status, currency, \
                        budget_amount::float8 AS budget_amount, spend_amount::float8 AS spend_amount, \
                        impressions, clicks, landing_url, start_date, end_date, created_at, updated_at \
                 FROM crm.ad_campaigns WHERE deleted_at IS NULL ORDER BY created_at DESC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let mut results = Vec::with_capacity(rows.len());
            for r in rows {
                let utm_opt = if r.utm_campaign.trim().is_empty() { None } else { Some(r.utm_campaign.trim().to_string()) };
                let (leads_cnt, pipeline_val, won_val): (i64, f64, f64) = sqlx::query_as(
                    "SELECT \
                        COUNT(*)::bigint, \
                        COALESCE(SUM(estimated_value_aed), 0)::float8, \
                        COALESCE(SUM(estimated_value_aed) FILTER (WHERE stage = 'won'), 0)::float8 \
                     FROM crm.leads \
                     WHERE deleted_at IS NULL \
                       AND ( ($1::text IS NOT NULL AND lower(COALESCE(custom_data->>'utm_campaign', '')) = lower($1)) \
                             OR ($1::text IS NULL AND source = $2) )",
                )
                .bind(&utm_opt)
                .bind(&r.platform)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

                let ctr_pct = if r.impressions > 0 { (r.clicks as f64 / r.impressions as f64) * 100.0 } else { 0.0 };
                let cpc = if r.clicks > 0 { r.spend_amount / r.clicks as f64 } else { 0.0 };
                let cpl = if leads_cnt > 0 { r.spend_amount / leads_cnt as f64 } else { 0.0 };
                let roas = if r.spend_amount > 0.0 { won_val / r.spend_amount } else { 0.0 };

                results.push(AdCampaignDto {
                    id: r.id,
                    tenant_id: r.tenant_id,
                    name: r.name,
                    platform: r.platform,
                    utm_campaign: r.utm_campaign,
                    status: r.status,
                    currency: r.currency,
                    budget_amount: r.budget_amount,
                    spend_amount: r.spend_amount,
                    impressions: r.impressions,
                    clicks: r.clicks,
                    ctr_pct,
                    cpc,
                    attributed_leads: leads_cnt,
                    attributed_pipeline: pipeline_val,
                    won_revenue: won_val,
                    cpl,
                    roas,
                    landing_url: r.landing_url,
                    start_date: r.start_date,
                    end_date: r.end_date,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                });
            }
            Ok(results)
        })
    })
    .await?;

    Ok(Json(out))
}

pub async fn create_campaign(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateAdCampaignRequest>,
) -> Result<(StatusCode, Json<AdCampaignDto>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::bad_request("Campaign name is required."));
    }
    if !VALID_PLATFORMS.contains(&req.platform.as_str()) {
        return Err(AppError::bad_request("Invalid ad platform."));
    }
    if !VALID_CAMPAIGN_STATUSES.contains(&req.status.as_str()) {
        return Err(AppError::bad_request("Invalid campaign status."));
    }
    if !VALID_CURRENCIES.contains(&req.currency.as_str()) {
        return Err(AppError::bad_request("Invalid currency."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;

    let r = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, CampaignRow>(
                "INSERT INTO crm.ad_campaigns \
                 (tenant_id, name, platform, utm_campaign, status, currency, budget_amount, spend_amount, \
                  impressions, clicks, landing_url, start_date, end_date, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric(19,2), $8::float8::numeric(19,2), \
                         $9, $10, $11, $12, $13, $14) \
                 RETURNING id, tenant_id, name, platform, utm_campaign, status, currency, \
                           budget_amount::float8 AS budget_amount, spend_amount::float8 AS spend_amount, \
                           impressions, clicks, landing_url, start_date, end_date, created_at, updated_at",
            )
            .bind(tid)
            .bind(&name)
            .bind(&req.platform)
            .bind(req.utm_campaign.trim())
            .bind(&req.status)
            .bind(&req.currency)
            .bind(req.budget_amount.max(0.0))
            .bind(req.spend_amount.max(0.0))
            .bind(req.impressions.max(0))
            .bind(req.clicks.max(0))
            .bind(req.landing_url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()))
            .bind(req.start_date)
            .bind(req.end_date)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    let ctr_pct = if r.impressions > 0 { (r.clicks as f64 / r.impressions as f64) * 100.0 } else { 0.0 };
    let cpc = if r.clicks > 0 { r.spend_amount / r.clicks as f64 } else { 0.0 };
    Ok((StatusCode::CREATED, Json(AdCampaignDto {
        id: r.id, tenant_id: r.tenant_id, name: r.name, platform: r.platform,
        utm_campaign: r.utm_campaign, status: r.status, currency: r.currency,
        budget_amount: r.budget_amount, spend_amount: r.spend_amount,
        impressions: r.impressions, clicks: r.clicks, ctr_pct, cpc,
        attributed_leads: 0, attributed_pipeline: 0.0, won_revenue: 0.0, cpl: 0.0, roas: 0.0,
        landing_url: r.landing_url, start_date: r.start_date, end_date: r.end_date,
        created_at: r.created_at, updated_at: r.updated_at,
    })))
}

pub async fn update_campaign(
    State(state): State<AppState>,
    user: TenantUser,
    Path(campaign_id): Path<Uuid>,
    Json(req): Json<UpdateAdCampaignRequest>,
) -> Result<StatusCode, AppError> {
    if let Some(ref st) = req.status {
        if !VALID_CAMPAIGN_STATUSES.contains(&st.as_str()) {
            return Err(AppError::bad_request("Invalid campaign status."));
        }
    }
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let res = sqlx::query(
                "UPDATE crm.ad_campaigns SET \
                    status = COALESCE($2, status), \
                    spend_amount = COALESCE($3::float8::numeric(19,2), spend_amount), \
                    impressions = COALESCE($4, impressions), \
                    clicks = COALESCE($5, clicks), \
                    budget_amount = COALESCE($6::float8::numeric(19,2), budget_amount) \
                 WHERE id = $1 AND deleted_at IS NULL",
            )
            .bind(campaign_id)
            .bind(req.status)
            .bind(req.spend_amount.map(|v| v.max(0.0)))
            .bind(req.impressions.map(|v| v.max(0)))
            .bind(req.clicks.map(|v| v.max(0)))
            .bind(req.budget_amount.map(|v| v.max(0.0)))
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

pub async fn delete_campaign(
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
            let res = sqlx::query("UPDATE crm.ad_campaigns SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL")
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

pub async fn list_seo_pages(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<SeoPageDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            sqlx::query_as::<_, SeoPageDto>(
                "SELECT id, tenant_id, url, title, meta_description, primary_keyword, current_rank, \
                        target_rank, monthly_traffic, seo_score, indexed, status, audit_issues, \
                        created_at, updated_at \
                 FROM crm.seo_pages WHERE deleted_at IS NULL ORDER BY seo_score ASC, created_at DESC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;
    Ok(Json(rows))
}

pub async fn create_seo_page(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateSeoPageRequest>,
) -> Result<(StatusCode, Json<SeoPageDto>), AppError> {
    let url = req.url.trim().to_string();
    if url.is_empty() {
        return Err(AppError::bad_request("Page URL is required."));
    }
    let (score, status, issues) = audit_seo_page(&url, &req.title, &req.meta_description, &req.primary_keyword, req.indexed);
    let tid = user.tenant_id;
    let uid = user.user_id;

    let row = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, SeoPageDto>(
                "INSERT INTO crm.seo_pages \
                 (tenant_id, url, title, meta_description, primary_keyword, current_rank, target_rank, \
                  monthly_traffic, seo_score, indexed, status, audit_issues, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) \
                 RETURNING id, tenant_id, url, title, meta_description, primary_keyword, current_rank, \
                           target_rank, monthly_traffic, seo_score, indexed, status, audit_issues, \
                           created_at, updated_at",
            )
            .bind(tid)
            .bind(&url)
            .bind(req.title.trim())
            .bind(req.meta_description.trim())
            .bind(req.primary_keyword.trim())
            .bind(req.current_rank)
            .bind(req.target_rank)
            .bind(req.monthly_traffic.max(0))
            .bind(score)
            .bind(req.indexed)
            .bind(&status)
            .bind(&issues)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_seo_page(
    State(state): State<AppState>,
    user: TenantUser,
    Path(page_id): Path<Uuid>,
    Json(req): Json<UpdateSeoPageRequest>,
) -> Result<Json<SeoPageDto>, AppError> {
    let row = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let cur: Option<(String, String, String, String, bool)> = sqlx::query_as(
                "SELECT url, title, meta_description, primary_keyword, indexed \
                 FROM crm.seo_pages WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
            )
            .bind(page_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (url, cur_title, cur_meta, cur_kw, cur_idx) = cur.ok_or_else(AppError::not_found)?;

            let next_title = req.title.unwrap_or(cur_title);
            let next_meta = req.meta_description.unwrap_or(cur_meta);
            let next_kw = req.primary_keyword.unwrap_or(cur_kw);
            let next_idx = req.indexed.unwrap_or(cur_idx);
            let (score, status, issues) = audit_seo_page(&url, &next_title, &next_meta, &next_kw, next_idx);

            sqlx::query_as::<_, SeoPageDto>(
                "UPDATE crm.seo_pages SET \
                    title = $2, meta_description = $3, primary_keyword = $4, \
                    current_rank = COALESCE($5, current_rank), target_rank = COALESCE($6, target_rank), \
                    monthly_traffic = COALESCE($7, monthly_traffic), indexed = $8, \
                    seo_score = $9, status = $10, audit_issues = $11 \
                 WHERE id = $1 \
                 RETURNING id, tenant_id, url, title, meta_description, primary_keyword, current_rank, \
                           target_rank, monthly_traffic, seo_score, indexed, status, audit_issues, \
                           created_at, updated_at",
            )
            .bind(page_id)
            .bind(next_title.trim())
            .bind(next_meta.trim())
            .bind(next_kw.trim())
            .bind(req.current_rank)
            .bind(req.target_rank)
            .bind(req.monthly_traffic.map(|v| v.max(0)))
            .bind(next_idx)
            .bind(score)
            .bind(&status)
            .bind(&issues)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(row))
}

pub async fn delete_seo_page(
    State(state): State<AppState>,
    user: TenantUser,
    Path(page_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            let res = sqlx::query("UPDATE crm.seo_pages SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL")
                .bind(page_id)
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
