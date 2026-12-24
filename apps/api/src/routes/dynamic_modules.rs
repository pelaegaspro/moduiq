use std::collections::HashSet;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const ALLOWED_TOP_KEYS: &[&str] = &[
    "schema_version",
    "module_slug",
    "title",
    "description",
    "icon",
    "statuses",
    "fields",
    "widgets",
];
const ALLOWED_FIELD_TYPES: &[&str] = &[
    "text",
    "number",
    "date",
    "select",
    "currency_aed",
    "boolean",
];
const ALLOWED_WIDGET_TYPES: &[&str] = &[
    "kpi_card",
    "data_table",
    "kanban_board",
    "chart_bar",
    "status_summary",
];
const ALLOWED_ICONS: &[&str] = &[
    "shield_alert",
    "layers",
    "clipboard_check",
    "file_text",
    "activity",
    "briefcase",
    "package",
    "building",
    "sparkles",
];
const FORBIDDEN_PATTERNS: &[&str] = &[
    "<script",
    "</script",
    "javascript:",
    "data:text/html",
    "onerror=",
    "onload=",
    "eval(",
    "<iframe",
    "<svg",
];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ActiveManifestDto {
    pub module_id: Uuid,
    pub slug: String,
    pub visibility: String,
    pub display_name: String,
    pub description: String,
    pub version: String,
    pub manifest: Value,
}

#[derive(Debug, Deserialize)]
pub struct PublishManifestRequest {
    pub module_slug: String,
    pub display_name: String,
    pub description: String,
    #[serde(default = "default_version")]
    pub version: String,
    pub manifest: Value,
}

fn default_version() -> String {
    "1.0.0".to_string()
}

#[derive(Debug, Serialize)]
pub struct PublishManifestResponse {
    pub version_id: Uuid,
    pub slug: String,
    pub version: String,
    pub visibility: &'static str,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ModuleRecordDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub module_slug: String,
    pub title: String,
    pub status: String,
    pub data_json: Value,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub deleted_at: Option<DateTime<Utc>>,
    pub deleted_by: Option<Uuid>,
    pub deleted_by_actor_type: Option<String>,
    pub delete_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ListRecordsQuery {
    pub status: Option<String>,
    pub include_deleted: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
pub struct DeleteRecordQuery {
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateRecordRequest {
    pub title: String,
    pub status: Option<String>,
    #[serde(default = "default_obj")]
    pub data_json: Value,
}

#[derive(Debug, Deserialize)]
pub struct UpdateRecordRequest {
    pub title: Option<String>,
    pub status: Option<String>,
    pub data_json: Option<Value>,
}

fn default_obj() -> Value {
    json!({})
}

pub(crate) fn is_valid_key(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.is_empty() || bytes.len() > 41 || !bytes[0].is_ascii_lowercase() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

fn is_valid_semver(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()))
}

fn scan_forbidden(val: &Value) -> Result<(), AppError> {
    match val {
        Value::String(s) => {
            let low = s.to_lowercase();
            for pat in FORBIDDEN_PATTERNS {
                if low.contains(pat) {
                    return Err(AppError::bad_request(
                        "Manifest contains forbidden executable or HTML content.",
                    ));
                }
            }
            Ok(())
        }
        Value::Array(arr) => {
            for item in arr {
                scan_forbidden(item)?;
            }
            Ok(())
        }
        Value::Object(map) => {
            for (k, v) in map {
                let low = k.to_lowercase();
                for pat in FORBIDDEN_PATTERNS {
                    if low.contains(pat) {
                        return Err(AppError::bad_request(
                            "Manifest contains forbidden executable or HTML content.",
                        ));
                    }
                }
                scan_forbidden(v)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

/// Validates a declarative v2.0 screen manifest against a closed schema (no HTML/JS/CSS/SQL).
pub fn validate_manifest_v2(manifest: &Value, expected_slug: &str) -> Result<String, AppError> {
    let canonical = serde_json::to_string(manifest)
        .map_err(|_| AppError::bad_request("Manifest must be valid JSON."))?;
    if canonical.len() > 32_768 {
        return Err(AppError::bad_request("Manifest exceeds 32 KB limit."));
    }

    scan_forbidden(manifest)?;

    let obj = manifest
        .as_object()
        .ok_or_else(|| AppError::bad_request("Manifest must be a JSON object."))?;

    for key in obj.keys() {
        if !ALLOWED_TOP_KEYS.contains(&key.as_str()) {
            return Err(AppError::bad_request(format!(
                "Unknown manifest property '{key}' is not allowed."
            )));
        }
    }

    if obj.get("schema_version").and_then(Value::as_str) != Some("2.0") {
        return Err(AppError::bad_request("schema_version must be '2.0'."));
    }

    let slug = obj
        .get("module_slug")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::bad_request("module_slug is required."))?;
    if !is_valid_key(slug) || slug != expected_slug {
        return Err(AppError::bad_request(
            "module_slug must match request slug and use lowercase snake_case.",
        ));
    }

    let title = obj
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    if title.is_empty() || title.len() > 80 {
        return Err(AppError::bad_request("title must be 1..=80 characters."));
    }

    if let Some(icon) = obj.get("icon").and_then(Value::as_str) {
        if !ALLOWED_ICONS.contains(&icon) {
            return Err(AppError::bad_request("Unsupported module icon."));
        }
    }

    // Statuses (1..=8)
    let statuses = obj
        .get("statuses")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::bad_request("statuses array is required."))?;
    if statuses.is_empty() || statuses.len() > 8 {
        return Err(AppError::bad_request("statuses must contain 1..=8 items."));
    }
    let mut status_keys = HashSet::new();
    for st in statuses {
        let so = st
            .as_object()
            .ok_or_else(|| AppError::bad_request("Each status must be an object."))?;
        let key = so
            .get("key")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::bad_request("Status key is required."))?;
        let label = so
            .get("label")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if !is_valid_key(key) || label.is_empty() || label.len() > 40 {
            return Err(AppError::bad_request("Invalid status key or label."));
        }
        if !status_keys.insert(key.to_string()) {
            return Err(AppError::bad_request("Duplicate status key."));
        }
    }

    // Fields (1..=20)
    let fields = obj
        .get("fields")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::bad_request("fields array is required."))?;
    if fields.is_empty() || fields.len() > 20 {
        return Err(AppError::bad_request("fields must contain 1..=20 items."));
    }
    let mut field_keys = HashSet::new();
    for field in fields {
        let fo = field
            .as_object()
            .ok_or_else(|| AppError::bad_request("Each field must be an object."))?;
        for fk in fo.keys() {
            if !matches!(fk.as_str(), "key" | "label" | "type" | "required" | "options") {
                return Err(AppError::bad_request(format!(
                    "Unknown field property '{fk}'."
                )));
            }
        }
        let key = fo
            .get("key")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::bad_request("Field key is required."))?;
        let label = fo
            .get("label")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        let ftype = fo
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::bad_request("Field type is required."))?;
        if !is_valid_key(key) || label.is_empty() || label.len() > 60 {
            return Err(AppError::bad_request("Invalid field key or label."));
        }
        if !ALLOWED_FIELD_TYPES.contains(&ftype) {
            return Err(AppError::bad_request("Unsupported field type."));
        }
        if ftype == "select" {
            let opts = fo
                .get("options")
                .and_then(Value::as_array)
                .ok_or_else(|| AppError::bad_request("select field requires options array."))?;
            if opts.is_empty() || opts.len() > 25 {
                return Err(AppError::bad_request(
                    "select options must contain 1..=25 values.",
                ));
            }
        }
        if !field_keys.insert(key.to_string()) {
            return Err(AppError::bad_request("Duplicate field key."));
        }
    }

    // Widgets (1..=12)
    let widgets = obj
        .get("widgets")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::bad_request("widgets array is required."))?;
    if widgets.is_empty() || widgets.len() > 12 {
        return Err(AppError::bad_request("widgets must contain 1..=12 items."));
    }
    let mut widget_ids = HashSet::new();
    for widget in widgets {
        let wo = widget
            .as_object()
            .ok_or_else(|| AppError::bad_request("Each widget must be an object."))?;
        for wk in wo.keys() {
            if !matches!(
                wk.as_str(),
                "id" | "type" | "title" | "metric" | "field" | "value" | "group_by"
            ) {
                return Err(AppError::bad_request(format!(
                    "Unknown widget property '{wk}'."
                )));
            }
        }
        let wid = wo
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::bad_request("Widget id is required."))?;
        let wtype = wo
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::bad_request("Widget type is required."))?;
        let wtitle = wo
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");
        if !is_valid_key(wid) || wtitle.is_empty() || wtitle.len() > 60 {
            return Err(AppError::bad_request("Invalid widget id or title."));
        }
        if !ALLOWED_WIDGET_TYPES.contains(&wtype) {
            return Err(AppError::bad_request("Unsupported widget type."));
        }
        let metric = wo.get("metric").and_then(Value::as_str);
        if let Some(m) = metric {
            if !matches!(m, "count" | "field_equals" | "sum_currency") {
                return Err(AppError::bad_request("Unsupported KPI metric."));
            }
            if wtype != "kpi_card" {
                return Err(AppError::bad_request(
                    "Only kpi_card widgets can define a KPI metric.",
                ));
            }
        }
        if wtype == "kpi_card" {
            let effective_metric = metric.unwrap_or("count");
            if effective_metric != "count" && wo.get("field").and_then(Value::as_str).is_none() {
                return Err(AppError::bad_request(
                    "This KPI metric requires a field.",
                ));
            }
            if effective_metric == "field_equals" {
                let value = wo.get("value").and_then(Value::as_str).map(str::trim).unwrap_or("");
                if value.is_empty() || value.len() > 200 {
                    return Err(AppError::bad_request(
                        "field_equals KPI requires a non-empty value.",
                    ));
                }
            }
        }
        if let Some(ref_field) = wo.get("field").and_then(Value::as_str) {
            let allow_status = wtype == "kpi_card"
                && metric == Some("field_equals")
                && ref_field == "status";
            if !allow_status && !field_keys.contains(ref_field) {
                return Err(AppError::bad_request(format!(
                    "Widget references unknown field '{ref_field}'."
                )));
            }
        }
        if let Some(gb) = wo.get("group_by").and_then(Value::as_str) {
            if gb != "status" && !field_keys.contains(gb) {
                return Err(AppError::bad_request(format!(
                    "Widget groups by unknown field '{gb}'."
                )));
            }
        }
        if !widget_ids.insert(wid.to_string()) {
            return Err(AppError::bad_request("Duplicate widget id."));
        }
    }

    Ok(canonical)
}

pub(crate) fn allowed_statuses(manifest: &Value) -> Vec<String> {
    manifest
        .get("statuses")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|s| s.get("key").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn validate_record_data(manifest: &Value, data: &Value, enforce_required: bool) -> Result<Value, AppError> {
    let data_obj = data
        .as_object()
        .ok_or_else(|| AppError::bad_request("data_json must be a JSON object."))?;
    let fields = manifest
        .get("fields")
        .and_then(Value::as_array)
        .ok_or_else(AppError::internal)?;

    let mut clean = Map::new();
    let mut allowed_keys = HashSet::new();

    for field in fields {
        let key = field.get("key").and_then(Value::as_str).unwrap_or("");
        let ftype = field.get("type").and_then(Value::as_str).unwrap_or("text");
        let required = field.get("required").and_then(Value::as_bool).unwrap_or(false);
        allowed_keys.insert(key.to_string());

        match data_obj.get(key) {
            None | Some(Value::Null) => {
                if enforce_required && required {
                    return Err(AppError::bad_request(format!(
                        "Field '{key}' is required."
                    )));
                }
            }
            Some(val) => {
                match ftype {
                    "text" | "date" => {
                        let s = val.as_str().ok_or_else(|| {
                            AppError::bad_request(format!("Field '{key}' must be a string."))
                        })?;
                        if enforce_required && required && s.trim().is_empty() {
                            return Err(AppError::bad_request(format!(
                                "Field '{key}' is required."
                            )));
                        }
                        if s.len() > 2000 {
                            return Err(AppError::bad_request(format!(
                                "Field '{key}' exceeds max length."
                            )));
                        }
                        clean.insert(key.to_string(), Value::String(s.trim().to_string()));
                    }
                    "select" => {
                        let s = val.as_str().ok_or_else(|| {
                            AppError::bad_request(format!("Field '{key}' must be a string."))
                        })?;
                        let opts: Vec<&str> = field
                            .get("options")
                            .and_then(Value::as_array)
                            .map(|a| a.iter().filter_map(Value::as_str).collect())
                            .unwrap_or_default();
                        if !opts.contains(&s) {
                            return Err(AppError::bad_request(format!(
                                "Invalid option for field '{key}'."
                            )));
                        }
                        clean.insert(key.to_string(), Value::String(s.to_string()));
                    }
                    "number" | "currency_aed" => {
                        let num = if let Some(n) = val.as_f64() {
                            n
                        } else if let Some(s) = val.as_str() {
                            if s.trim().is_empty() && !required {
                                continue;
                            }
                            s.trim().parse::<f64>().map_err(|_| {
                                AppError::bad_request(format!("Field '{key}' must be a number."))
                            })?
                        } else {
                            return Err(AppError::bad_request(format!(
                                "Field '{key}' must be a number."
                            )));
                        };
                        if !num.is_finite() {
                            return Err(AppError::bad_request(format!(
                                "Field '{key}' must be a finite number."
                            )));
                        }
                        clean.insert(key.to_string(), json!(num));
                    }
                    "boolean" => {
                        let b = val.as_bool().ok_or_else(|| {
                            AppError::bad_request(format!("Field '{key}' must be a boolean."))
                        })?;
                        clean.insert(key.to_string(), Value::Bool(b));
                    }
                    _ => {}
                }
            }
        }
    }

    for k in data_obj.keys() {
        if !allowed_keys.contains(k) {
            return Err(AppError::bad_request(format!(
                "Unknown field '{k}' for this module."
            )));
        }
    }

    Ok(Value::Object(clean))
}

pub(crate) async fn load_active_manifest(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    tenant_id: Uuid,
    slug: &str,
) -> Result<ActiveManifestDto, AppError> {
    let row = sqlx::query_as::<_, ActiveManifestDto>(
        "SELECT m.id AS module_id, m.slug::text AS slug, m.visibility, m.display_name, m.description, \
                mv.version, mv.manifest_json AS manifest \
         FROM application_engine.tenant_installations ti \
         JOIN application_engine.modules m ON m.id = ti.module_id \
         JOIN application_engine.module_versions mv ON mv.module_id = m.id \
         WHERE ti.tenant_id = $1 \
           AND ti.status = 'active' \
           AND m.module_type = 'addon' \
           AND m.slug = $2::text::extensions.citext \
           AND mv.manifest_schema_version = '2.0' \
           AND mv.is_published = TRUE \
           AND mv.deprecated_at IS NULL \
         ORDER BY \
           COALESCE(NULLIF(split_part(mv.version, '.', 1), ''), '0')::int DESC, \
           COALESCE(NULLIF(split_part(mv.version, '.', 2), ''), '0')::int DESC, \
           COALESCE(NULLIF(split_part(mv.version, '.', 3), ''), '0')::int DESC, \
           mv.published_at DESC NULLS LAST \
         LIMIT 1",
    )
    .bind(tenant_id)
    .bind(slug)
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_sqlx_error)?;

    row.ok_or_else(AppError::not_found)
}

/// Lists all active v2.0 declarative module manifests visible to this tenant (public + granted private).
pub async fn list_active_manifests(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<ActiveManifestDto>>, AppError> {
    let tid = user.tenant_id;
    let items = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            let rows = sqlx::query_as::<_, ActiveManifestDto>(
                "SELECT DISTINCT ON (m.id) \
                        m.id AS module_id, m.slug::text AS slug, m.visibility, m.display_name, m.description, \
                        mv.version, mv.manifest_json AS manifest \
                 FROM application_engine.tenant_installations ti \
                 JOIN application_engine.modules m ON m.id = ti.module_id \
                 JOIN application_engine.module_versions mv ON mv.module_id = m.id \
                 WHERE ti.tenant_id = $1 \
                   AND ti.status = 'active' \
                   AND m.module_type = 'addon' \
                   AND mv.manifest_schema_version = '2.0' \
                   AND mv.is_published = TRUE \
                   AND mv.deprecated_at IS NULL \
                 ORDER BY m.id, \
                   COALESCE(NULLIF(split_part(mv.version, '.', 1), ''), '0')::int DESC, \
                   COALESCE(NULLIF(split_part(mv.version, '.', 2), ''), '0')::int DESC, \
                   COALESCE(NULLIF(split_part(mv.version, '.', 3), ''), '0')::int DESC, \
                   mv.published_at DESC NULLS LAST",
            )
            .bind(tid)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(items))
}

/// Validates and publishes a tenant-scoped private v2.0 declarative JSONB module (zero source mutation).
pub async fn publish_manifest(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<PublishManifestRequest>,
) -> Result<(StatusCode, Json<PublishManifestResponse>), AppError> {
    let slug = req.module_slug.trim().to_lowercase();
    if !is_valid_key(&slug) {
        return Err(AppError::bad_request(
            "module_slug must use lowercase snake_case (2..=41 chars).",
        ));
    }
    let display_name = req.display_name.trim().to_string();
    let description = req.description.trim().to_string();
    if display_name.is_empty() || display_name.len() > 80 {
        return Err(AppError::bad_request("display_name is required."));
    }
    let version = req.version.trim().to_string();
    if !is_valid_semver(&version) {
        return Err(AppError::bad_request("version must follow semver X.Y.Z."));
    }

    let manifest_text = validate_manifest_v2(&req.manifest, &slug)?;
    let slug_clone = slug.clone();
    let version_clone = version.clone();

    let version_id: Uuid = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let id: Uuid = sqlx::query_scalar(
                "SELECT security.publish_private_module_manifest($1::text::extensions.citext, $2, $3, $4, $5)",
            )
            .bind(&slug_clone)
            .bind(&display_name)
            .bind(&description)
            .bind(&version_clone)
            .bind(&manifest_text)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(id)
        })
    })
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(PublishManifestResponse {
            version_id,
            slug,
            version,
            visibility: "private",
        }),
    ))
}

const RECORD_COLUMNS: &str = "\
    id, tenant_id, module_slug::text AS module_slug, title, status, data_json, \
    created_by, created_at, updated_at, \
    deleted_at, deleted_by, deleted_by_actor_type, delete_reason";

pub async fn list_records(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
    Query(query): Query<ListRecordsQuery>,
) -> Result<Json<Vec<ModuleRecordDto>>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let include_deleted = query.include_deleted.unwrap_or(false);
    let tid = user.tenant_id;

    let records = with_tenant_tx(&state, user.user_id, tid, move |tx| {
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

            let _manifest = load_active_manifest(tx, tid, &clean_slug).await?;
            let sql = format!(
                "SELECT {RECORD_COLUMNS} FROM crm.module_records \
                 WHERE module_slug = $1::text::extensions.citext \
                   AND ($2::bool OR deleted_at IS NULL) \
                   AND ($3::text IS NULL OR status = $3) \
                 ORDER BY deleted_at NULLS FIRST, created_at DESC"
            );
            let rows = sqlx::query_as::<_, ModuleRecordDto>(&sql)
                .bind(&clean_slug)
                .bind(include_deleted)
                .bind(query.status)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(records))
}

pub async fn create_record(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
    Json(req): Json<CreateRecordRequest>,
) -> Result<(StatusCode, Json<ModuleRecordDto>), AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let title = req.title.trim().to_string();
    if title.is_empty() || title.len() > 200 {
        return Err(AppError::bad_request("Record title is required."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;

    let record = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let manifest = load_active_manifest(tx, tid, &clean_slug).await?;
            let statuses = allowed_statuses(&manifest.manifest);
            let status = req
                .status
                .unwrap_or_else(|| statuses.first().cloned().unwrap_or_else(|| "open".to_string()));
            if !statuses.contains(&status) {
                return Err(AppError::bad_request("Invalid record status."));
            }
            let clean_data = validate_record_data(&manifest.manifest, &req.data_json, true)?;

            let sql = format!(
                "INSERT INTO crm.module_records (tenant_id, module_slug, title, status, data_json, created_by) \
                 VALUES ($1, $2::text::extensions.citext, $3, $4, $5, $6) \
                 RETURNING {RECORD_COLUMNS}"
            );
            let row = sqlx::query_as::<_, ModuleRecordDto>(&sql)
                .bind(tid)
                .bind(&clean_slug)
                .bind(&title)
                .bind(&status)
                .bind(&clean_data)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('module_record.create', $1, $2, $3, NULL)")
                .bind(format!("module:{clean_slug}"))
                .bind(row.id.to_string())
                .bind(json!({ "title": row.title, "status": row.status }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(record)))
}

pub async fn update_record(
    State(state): State<AppState>,
    user: TenantUser,
    Path((slug, record_id)): Path<(String, Uuid)>,
    Json(req): Json<UpdateRecordRequest>,
) -> Result<Json<ModuleRecordDto>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let tid = user.tenant_id;
    let uid = user.user_id;

    let record = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let manifest = load_active_manifest(tx, tid, &clean_slug).await?;
            if let Some(ref st) = req.status {
                if !allowed_statuses(&manifest.manifest).contains(st) {
                    return Err(AppError::bad_request("Invalid record status."));
                }
            }
            let data_patch = match req.data_json {
                Some(ref val) => Some(validate_record_data(&manifest.manifest, val, false)?),
                None => None,
            };
            let title = req
                .title
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty());

            let sql = format!(
                "UPDATE crm.module_records SET \
                    title = COALESCE($3, title), \
                    status = COALESCE($4, status), \
                    data_json = CASE WHEN $5::jsonb IS NULL THEN data_json ELSE data_json || $5::jsonb END \
                 WHERE id = $1 AND module_slug = $2::text::extensions.citext AND deleted_at IS NULL \
                 RETURNING {RECORD_COLUMNS}"
            );
            let row = sqlx::query_as::<_, ModuleRecordDto>(&sql)
                .bind(record_id)
                .bind(&clean_slug)
                .bind(title)
                .bind(req.status)
                .bind(data_patch)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)?;

            sqlx::query("SELECT security.write_crm_audit('module_record.update', $1, $2, $3, NULL)")
                .bind(format!("module:{clean_slug}"))
                .bind(row.id.to_string())
                .bind(json!({ "title": row.title, "status": row.status }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(record))
}

pub async fn delete_record(
    State(state): State<AppState>,
    user: TenantUser,
    Path((slug, record_id)): Path<(String, Uuid)>,
    Query(query): Query<DeleteRecordQuery>,
) -> Result<StatusCode, AppError> {
    let clean_slug = slug.trim().to_lowercase();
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

            let title: Option<String> = sqlx::query_scalar(
                "UPDATE crm.module_records \
                 SET deleted_at = NOW(), deleted_by = $3, deleted_by_actor_type = 'human', delete_reason = $4 \
                 WHERE id = $1 AND module_slug = $2::text::extensions.citext AND deleted_at IS NULL \
                 RETURNING title",
            )
            .bind(record_id)
            .bind(&clean_slug)
            .bind(uid)
            .bind(&reason)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let title = title.ok_or_else(AppError::not_found)?;

            sqlx::query(
                "SELECT security.write_crm_audit('module_record.soft_delete', $1, $2, $3, $4)",
            )
            .bind(format!("module:{clean_slug}"))
            .bind(record_id.to_string())
            .bind(json!({ "title": title }))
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

pub async fn restore_record(
    State(state): State<AppState>,
    user: TenantUser,
    Path((slug, record_id)): Path<(String, Uuid)>,
) -> Result<Json<ModuleRecordDto>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let uid = user.user_id;

    let record = with_tenant_tx(&state, uid, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:restore')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let sql = format!(
                "UPDATE crm.module_records \
                 SET deleted_at = NULL, deleted_by = NULL, deleted_by_actor_type = NULL, delete_reason = NULL \
                 WHERE id = $1 AND module_slug = $2::text::extensions.citext AND deleted_at IS NOT NULL \
                 RETURNING {RECORD_COLUMNS}"
            );
            let row = sqlx::query_as::<_, ModuleRecordDto>(&sql)
                .bind(record_id)
                .bind(&clean_slug)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)?;

            sqlx::query(
                "SELECT security.write_crm_audit('module_record.restore', $1, $2, $3, NULL)",
            )
            .bind(format!("module:{clean_slug}"))
            .bind(record_id.to_string())
            .bind(json!({ "title": row.title }))
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(record))
}

// ---------------------------------------------------------------------------
// Screen builder drafts, publish, and rollback (REST helpers for Studio UI)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ScreenDraftRequest {
    pub display_name: String,
    pub description: String,
    pub manifest: Value,
    pub expected_updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PublishDraftRequest {
    pub expected_updated_at: String,
}

#[derive(Debug, Deserialize)]
pub struct RollbackScreenRequest {
    pub version: String,
}

#[derive(Debug, Serialize)]
pub struct ScreenBuilderDto {
    pub module_slug: String,
    pub title: String,
    pub visibility: String,
    pub version: Option<String>,
    pub manifest: Option<Value>,
    pub draft: Option<Value>,
    pub versions: Vec<Value>,
    pub updated_at: Option<DateTime<Utc>>,
}

pub async fn get_screen_builder(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
) -> Result<Json<ScreenBuilderDto>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let tid = user.tenant_id;
    let uid = user.user_id;

    let builder = with_tenant_tx(&state, tid, uid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let mod_row: Option<(Uuid, String, String)> = sqlx::query_as(
                "SELECT id, visibility, display_name
                 FROM application_engine.modules
                 WHERE slug = $1::text::extensions.citext
                   AND module_type = 'addon'",
            )
            .bind(&clean_slug)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let (mod_id, visibility, display_name) =
                mod_row.ok_or_else(AppError::not_found)?;

            if visibility == "private" {
                let granted: bool = sqlx::query_scalar(
                    "SELECT EXISTS (
                        SELECT 1 FROM application_engine.module_grants
                        WHERE module_id = $1 AND tenant_id = $2
                    )",
                )
                .bind(mod_id)
                .bind(tid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
                if !granted {
                    return Err(AppError::not_found());
                }
            }

            let current: Option<(Option<String>, Option<Value>, Option<DateTime<Utc>>)> =
                sqlx::query_as(
                    "SELECT mv.version, mv.manifest_json, mv.published_at
                     FROM application_engine.tenant_installations ti
                     JOIN application_engine.module_versions mv
                       ON mv.id = ti.module_version_id
                     WHERE ti.tenant_id = $1
                       AND ti.module_id = $2
                       AND ti.status = 'active'
                       AND mv.is_published = TRUE
                       AND mv.manifest_schema_version = '2.0'
                     LIMIT 1",
                )
                .bind(tid)
                .bind(mod_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let versions: Vec<(String, Uuid, bool, bool, DateTime<Utc>)> = sqlx::query_as(
                "SELECT mv.version,
                        mv.id,
                        (mv.id = ti.module_version_id) AS is_current,
                        (mv.deprecated_at IS NOT NULL) AS deprecated,
                        mv.published_at
                 FROM application_engine.tenant_installations ti
                 JOIN application_engine.module_versions mv
                   ON mv.module_id = ti.module_id
                 WHERE ti.tenant_id = $1
                   AND ti.module_id = $2
                   AND mv.is_published = TRUE
                   AND mv.manifest_schema_version = '2.0'
                 ORDER BY mv.published_at DESC",
            )
            .bind(tid)
            .bind(mod_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let draft: Option<(String, String, Value, DateTime<Utc>)> = sqlx::query_as(
                "SELECT display_name, description, manifest_json, updated_at
                 FROM application_engine.screen_drafts
                 WHERE tenant_id = $1 AND module_id = $2",
            )
            .bind(tid)
            .bind(mod_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let version_list: Vec<Value> = versions
                .into_iter()
                .map(|(v, id, is_current, deprecated, published_at)| {
                    json!({
                        "version": v,
                        "version_id": id,
                        "is_current": is_current,
                        "deprecated": deprecated,
                        "published_at": published_at,
                    })
                })
                .collect();

            let (version, manifest, updated_at) = match current {
                Some((v, m, p)) => (v, m, p),
                None => (None, None, None),
            };
            let draft_updated = draft.as_ref().map(|d| d.3);
            let draft_json = draft.map(|(dn, desc, m, ua)| {
                json!({
                    "display_name": dn,
                    "description": desc,
                    "manifest": m,
                    "updated_at": ua,
                })
            });

            Ok(ScreenBuilderDto {
                module_slug: clean_slug.clone(),
                title: display_name,
                visibility,
                version,
                manifest,
                draft: draft_json,
                versions: version_list,
                updated_at: draft_updated.or(updated_at),
            })
        })
    })
    .await?;

    Ok(Json(builder))
}

pub async fn save_screen_draft(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
    Json(req): Json<ScreenDraftRequest>,
) -> Result<Json<Value>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let tid = user.tenant_id;
    let uid = user.user_id;

    let manifest_text = validate_manifest_v2(&req.manifest, &clean_slug)?;
    let expected = parse_expected_updated_at(req.expected_updated_at.as_deref());
    let slug_for_closure = clean_slug.clone();

    let result = with_tenant_tx(&state, tid, uid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('modules:manage')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row: (Uuid, DateTime<Utc>, String) = sqlx::query_as(
                "SELECT module_id, draft_updated_at, status
                 FROM security.save_screen_draft($1::citext, $2, $3, $4, $5::timestamptz)",
            )
            .bind(&slug_for_closure)
            .bind(req.display_name.trim())
            .bind(req.description.trim())
            .bind(&manifest_text)
            .bind(expected)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(json!({
        "module_slug": clean_slug,
        "module_id": result.0,
        "updated_at": result.1,
        "status": result.2,
    })))
}

pub async fn publish_screen_draft(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
    Json(req): Json<PublishDraftRequest>,
) -> Result<Json<Value>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let tid = user.tenant_id;
    let uid = user.user_id;

    let expected = parse_required_updated_at(&req.expected_updated_at)?;
    let slug_for_closure = clean_slug.clone();

    let result = with_tenant_tx(&state, tid, uid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('modules:manage')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row: (Uuid, String, DateTime<Utc>) = sqlx::query_as(
                "SELECT version_id, version, published_at
                 FROM security.publish_screen_draft($1::citext, $2::timestamptz)",
            )
            .bind(&slug_for_closure)
            .bind(expected)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(json!({
        "slug": clean_slug,
        "version": result.1,
        "version_id": result.0,
        "published_at": result.2,
    })))
}

pub async fn rollback_screen(
    State(state): State<AppState>,
    user: TenantUser,
    Path(slug): Path<String>,
    Json(req): Json<RollbackScreenRequest>,
) -> Result<Json<Value>, AppError> {
    let clean_slug = slug.trim().to_lowercase();
    let tid = user.tenant_id;
    let uid = user.user_id;
    let slug_for_closure = clean_slug.clone();

    let result = with_tenant_tx(&state, tid, uid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('modules:manage')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row: (String, Uuid, String, String) = sqlx::query_as(
                "SELECT version, version_id, previous_version, status
                 FROM security.rollback_screen_version($1::citext, $2)",
            )
            .bind(&slug_for_closure)
            .bind(req.version.trim())
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok(Json(json!({
        "slug": clean_slug,
        "version": result.0,
        "version_id": result.1,
        "previous_version": result.2,
        "status": result.3,
    })))
}

fn parse_expected_updated_at(raw: Option<&str>) -> Option<DateTime<Utc>> {
    match raw {
        Some(s) if !s.trim().is_empty() => DateTime::parse_from_rfc3339(s.trim())
            .ok()
            .map(|dt| dt.with_timezone(&Utc)),
        _ => None,
    }
}

fn parse_required_updated_at(raw: &str) -> Result<DateTime<Utc>, AppError> {
    DateTime::parse_from_rfc3339(raw.trim())
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| AppError::bad_request("expected_updated_at must be a valid RFC3339 timestamp"))
}
