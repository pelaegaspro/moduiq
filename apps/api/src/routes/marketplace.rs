use axum::extract::{Path, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct MarketplaceModuleDto {
    pub id: Uuid,
    pub slug: String,
    pub module_type: String,
    pub display_name: String,
    pub description: String,
    pub is_paid: bool,
    pub monthly_price_amount: f64,
    pub currency: String,
    pub latest_version: Option<String>,
    pub install_status: Option<String>,
    pub is_primary_blueprint: bool,
    pub can_enable_on_plan: bool,
}

#[derive(Debug, Serialize)]
pub struct MarketplaceResponse {
    pub plan_code: String,
    pub modules: Vec<MarketplaceModuleDto>,
}

#[derive(Debug, Deserialize)]
pub struct ToggleModuleRequest {
    pub enable: bool,
}

#[derive(Debug, Serialize)]
pub struct ToggleModuleResponse {
    pub slug: String,
    pub status: String,
}

/// Lists all published modules visible to the tenant (RLS-enforced) with install status.
pub async fn list_marketplace(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<MarketplaceResponse>, AppError> {
    let tid = user.tenant_id;

    let (plan_code, modules) = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            let plan_code: String = sqlx::query_scalar(
                "SELECT plan_code FROM platform.subscriptions WHERE tenant_id = $1",
            )
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .unwrap_or_else(|| "starter".to_string());

            let rows = sqlx::query_as::<_, MarketplaceModuleDto>(
                "SELECT m.id, m.slug::text AS slug, m.module_type, m.display_name, m.description, \
                        m.is_paid, m.monthly_price_amount::float8 AS monthly_price_amount, \
                        m.currency::text AS currency, \
                        (SELECT mv.version FROM application_engine.module_versions mv \
                         WHERE mv.module_id = m.id AND mv.is_published = TRUE AND mv.deprecated_at IS NULL \
                         ORDER BY \
                           COALESCE(NULLIF(split_part(mv.version, '.', 1), ''), '0')::int DESC, \
                           COALESCE(NULLIF(split_part(mv.version, '.', 2), ''), '0')::int DESC, \
                           COALESCE(NULLIF(split_part(mv.version, '.', 3), ''), '0')::int DESC, \
                           mv.published_at DESC NULLS LAST \
                         LIMIT 1) AS latest_version, \
                        ti.status AS install_status, \
                        COALESCE(ti.is_primary_blueprint, FALSE) AS is_primary_blueprint, \
                        (NOT m.is_paid OR $2 <> 'starter') AS can_enable_on_plan \
                 FROM application_engine.modules m \
                 LEFT JOIN application_engine.tenant_installations ti \
                   ON ti.tenant_id = $1 AND ti.module_id = m.id \
                 WHERE m.slug::text NOT IN ( \
                   'cod_ndr_tracker', 'retainer_renewals', 'guest_bookings', 'amc_job_cards', 'kyc_compliance' \
                 ) \
                 ORDER BY COALESCE(ti.is_primary_blueprint, FALSE) DESC, \
                          m.module_type ASC, m.is_paid ASC, m.display_name ASC",
            )
            .bind(tid)
            .bind(&plan_code)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok((plan_code, rows))
        })
    })
    .await?;

    Ok(Json(MarketplaceResponse { plan_code, modules }))
}

/// Enable or disable a published module for the active tenant via `security.toggle_tenant_module`.
pub async fn toggle_module(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
    Json(req): Json<ToggleModuleRequest>,
) -> Result<Json<ToggleModuleResponse>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    if clean_slug.is_empty() || clean_slug.len() > 63 {
        return Err(AppError::bad_request("Invalid module slug."));
    }
    let slug_clone = clean_slug.clone();

    let status: String = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let status: String = sqlx::query_scalar(
                "SELECT security.toggle_tenant_module($1::text::extensions.citext, $2)",
            )
            .bind(&slug_clone)
            .bind(req.enable)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(status)
        })
    })
    .await?;

    Ok(Json(ToggleModuleResponse {
        slug: clean_slug,
        status,
    }))
}
