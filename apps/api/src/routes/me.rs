use axum::extract::State;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

#[derive(Debug, Serialize)]
pub struct MeResponse {
    pub user: MeUser,
    pub tenant: MeTenant,
    pub role: MeRole,
    pub permissions: Vec<String>,
    pub active_modules: Vec<ActiveModule>,
    pub blueprint: Option<BlueprintSummary>,
}

#[derive(Debug, Serialize)]
pub struct BlueprintSummary {
    pub slug: String,
    pub display_name: String,
    pub version: String,
    pub manifest: Value,
}

#[derive(Debug, Serialize)]
pub struct MeUser {
    pub id: Uuid,
    pub email: String,
    pub full_name: String,
    pub email_verified_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct MeTenant {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
    pub default_currency: String,
    pub timezone: String,
}

#[derive(Debug, Serialize)]
pub struct MeRole {
    pub id: Uuid,
    pub name: String,
    pub is_system_role: bool,
}

#[derive(Debug, Serialize)]
pub struct ActiveModule {
    pub id: Uuid,
    pub slug: String,
    pub module_type: String,
    pub display_name: String,
    pub is_primary_blueprint: bool,
}

/// Returns current user, tenant, role, effective permissions, active modules,
/// and the primary sector blueprint manifest inside a single `with_tenant_tx(...)`.
pub async fn get_me(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<MeResponse>, AppError> {
    let uid = user.user_id;
    let tid = user.tenant_id;

    let me = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            let (u_id, email, full_name, email_verified_at): (
                Uuid,
                String,
                String,
                Option<DateTime<Utc>>,
            ) = sqlx::query_as(
                "SELECT id, email::text, full_name, email_verified_at \
                 FROM platform.users WHERE id = $1",
            )
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (t_id, t_name, t_slug, default_currency, timezone): (
                Uuid,
                String,
                String,
                String,
                String,
            ) = sqlx::query_as(
                "SELECT id, name, slug::text, default_currency::text, timezone \
                 FROM platform.tenants WHERE id = $1",
            )
            .bind(tid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let (role_id, role_name, is_system_role): (Uuid, String, bool) = sqlx::query_as(
                "SELECT r.id, r.name, r.is_system_role \
                 FROM platform.tenant_memberships m \
                 JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id \
                 WHERE m.tenant_id = $1 AND m.user_id = $2 \
                   AND m.status = 'active' AND m.revoked_at IS NULL",
            )
            .bind(tid)
            .bind(uid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let permissions: Vec<String> = if is_system_role && role_name == "owner" {
                sqlx::query_scalar(
                    "SELECT code FROM platform.permissions \
                     WHERE is_platform_reserved = FALSE \
                     ORDER BY code",
                )
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
            } else {
                sqlx::query_scalar(
                    "SELECT p.code \
                     FROM platform.role_permissions rp \
                     JOIN platform.permissions p ON p.id = rp.permission_id \
                     WHERE rp.tenant_id = $1 AND rp.role_id = $2 \
                       AND p.is_platform_reserved = FALSE \
                     ORDER BY p.code",
                )
                .bind(tid)
                .bind(role_id)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
            };

            let module_rows: Vec<(Uuid, String, String, String, bool)> = sqlx::query_as(
                "SELECT m.id, m.slug::text, m.module_type, m.display_name, ti.is_primary_blueprint \
                 FROM application_engine.tenant_installations ti \
                 JOIN application_engine.modules m ON m.id = ti.module_id \
                 WHERE ti.tenant_id = $1 AND ti.status = 'active' \
                 ORDER BY ti.is_primary_blueprint DESC, m.slug ASC",
            )
            .bind(tid)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let active_modules = module_rows
                .into_iter()
                .map(
                    |(id, slug, module_type, display_name, is_primary_blueprint)| ActiveModule {
                        id,
                        slug,
                        module_type,
                        display_name,
                        is_primary_blueprint,
                    },
                )
                .collect();

            // Fetch latest published manifest for the tenant's active primary blueprint
            // so existing workspaces seamlessly receive enriched v2.0.0 sector manifests.
            let bp_row: Option<(String, String, String, Value)> = sqlx::query_as(
                "SELECT m.slug::text, m.display_name, mv.version, mv.manifest_json \
                 FROM application_engine.tenant_installations ti \
                 JOIN application_engine.modules m ON m.id = ti.module_id \
                 JOIN application_engine.module_versions mv ON mv.module_id = m.id \
                 WHERE ti.tenant_id = $1 \
                   AND ti.is_primary_blueprint = TRUE \
                   AND ti.status = 'active' \
                   AND mv.is_published = TRUE \
                   AND mv.deprecated_at IS NULL \
                 ORDER BY \
                     COALESCE(NULLIF(split_part(mv.version, '.', 1), ''), '0')::int DESC, \
                     COALESCE(NULLIF(split_part(mv.version, '.', 2), ''), '0')::int DESC, \
                     COALESCE(NULLIF(split_part(mv.version, '.', 3), ''), '0')::int DESC, \
                     mv.published_at DESC NULLS LAST \
                 LIMIT 1",
            )
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let blueprint = bp_row.map(|(slug, display_name, version, manifest)| BlueprintSummary {
                slug,
                display_name,
                version,
                manifest,
            });

            Ok(MeResponse {
                user: MeUser {
                    id: u_id,
                    email,
                    full_name,
                    email_verified_at,
                },
                tenant: MeTenant {
                    id: t_id,
                    name: t_name,
                    slug: t_slug,
                    default_currency,
                    timezone,
                },
                role: MeRole {
                    id: role_id,
                    name: role_name,
                    is_system_role,
                },
                permissions,
                active_modules,
                blueprint,
            })
        })
    })
    .await?;

    Ok(Json(me))
}
