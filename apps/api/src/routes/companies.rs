use axum::extract::{Path, Query, State};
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
pub struct CompanyDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub name: String,
    pub domain: Option<String>,
    pub industry: Option<String>,
    pub country: String,
    pub phone: Option<String>,
    pub annual_revenue_aed: f64,
    pub owner_id: Option<Uuid>,
    pub custom_data: Value,
    pub lead_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListCompaniesQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct CreateCompanyRequest {
    pub name: String,
    pub domain: Option<String>,
    pub industry: Option<String>,
    #[serde(default = "default_country")]
    pub country: String,
    pub phone: Option<String>,
    #[serde(default)]
    pub annual_revenue_aed: f64,
}

fn default_country() -> String {
    "UAE".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpdateCompanyRequest {
    pub name: Option<String>,
    pub domain: Option<String>,
    pub industry: Option<String>,
    pub country: Option<String>,
    pub phone: Option<String>,
    pub annual_revenue_aed: Option<f64>,
}

pub async fn list_companies(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<ListCompaniesQuery>,
) -> Result<Json<Vec<CompanyDto>>, AppError> {
    let search = query.q.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let limit = query.limit.unwrap_or(100).clamp(1, 500);

    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, CompanyDto>(
                "SELECT c.id, c.tenant_id, c.name, c.domain, c.industry, c.country, c.phone, \
                        c.annual_revenue_aed::float8 AS annual_revenue_aed, c.owner_id, c.custom_data, \
                        (SELECT COUNT(*) FROM crm.leads l WHERE l.company_id = c.id AND l.deleted_at IS NULL) AS lead_count, \
                        c.created_at, c.updated_at \
                 FROM crm.companies c \
                 WHERE c.deleted_at IS NULL \
                   AND ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR COALESCE(c.domain, '') ILIKE '%' || $1 || '%') \
                 ORDER BY c.name ASC \
                 LIMIT $2",
            )
            .bind(search)
            .bind(limit)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(rows))
}

pub async fn create_company(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateCompanyRequest>,
) -> Result<(StatusCode, Json<CompanyDto>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() || name.len() > 160 {
        return Err(AppError::bad_request("Company name is required."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;

    let created = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, CompanyDto>(
                "INSERT INTO crm.companies \
                 (tenant_id, name, domain, industry, country, phone, annual_revenue_aed, owner_id, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric(19,2), $8, $8) \
                 RETURNING id, tenant_id, name, domain, industry, country, phone, \
                           annual_revenue_aed::float8 AS annual_revenue_aed, owner_id, custom_data, \
                           0::bigint AS lead_count, created_at, updated_at",
            )
            .bind(tid)
            .bind(&name)
            .bind(req.domain.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()))
            .bind(req.industry.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .bind(req.country.trim())
            .bind(req.phone.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .bind(req.annual_revenue_aed.max(0.0))
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.domain_events (tenant_id, event_type, aggregate_type, aggregate_id, payload) \
                 VALUES ($1, 'company.created', 'company', $2, $3)",
            )
            .bind(tid)
            .bind(row.id)
            .bind(json!({ "name": row.name, "domain": row.domain }))
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_company(
    State(state): State<AppState>,
    user: TenantUser,
    Path(company_id): Path<Uuid>,
    Json(req): Json<UpdateCompanyRequest>,
) -> Result<Json<CompanyDto>, AppError> {
    let updated = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, CompanyDto>(
                "UPDATE crm.companies c SET \
                    name = COALESCE($2, name), \
                    domain = COALESCE($3, domain), \
                    industry = COALESCE($4, industry), \
                    country = COALESCE($5, country), \
                    phone = COALESCE($6, phone), \
                    annual_revenue_aed = COALESCE($7::float8::numeric(19,2), annual_revenue_aed) \
                 WHERE c.id = $1 AND c.deleted_at IS NULL \
                 RETURNING c.id, c.tenant_id, c.name, c.domain, c.industry, c.country, c.phone, \
                           c.annual_revenue_aed::float8 AS annual_revenue_aed, c.owner_id, c.custom_data, \
                           (SELECT COUNT(*) FROM crm.leads l WHERE l.company_id = c.id AND l.deleted_at IS NULL) AS lead_count, \
                           c.created_at, c.updated_at",
            )
            .bind(company_id)
            .bind(req.name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .bind(req.domain.map(|s| s.trim().to_lowercase()))
            .bind(req.industry.map(|s| s.trim().to_string()))
            .bind(req.country.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
            .bind(req.phone.map(|s| s.trim().to_string()))
            .bind(req.annual_revenue_aed.map(|v| v.max(0.0)))
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(updated))
}
