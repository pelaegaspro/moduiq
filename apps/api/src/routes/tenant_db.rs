use std::net::IpAddr;
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::postgres::PgPoolOptions;
use sqlx::PgPool;
use url::Url;
use uuid::Uuid;

use crate::db::{encrypt_tenant_db_url, with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;
use crate::security::{sign_user_context, DB_CTX_TTL_SECS};

#[derive(Debug, Serialize, Default)]
pub struct CopiedCounts {
    pub leads: usize,
    pub tasks: usize,
    pub quotations: usize,
    pub fulfillment_orders: usize,
    pub lead_activities: usize,
}

#[derive(Debug, Serialize)]
pub struct TenantDatabaseDto {
    pub db_mode: String,
    pub dedicated_db_status: String,
    pub dedicated_db_updated_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub copied: Option<CopiedCounts>,
}

#[derive(Debug, sqlx::FromRow)]
struct TenantDatabaseRow {
    db_mode: String,
    dedicated_db_status: String,
    dedicated_db_updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateTenantDatabaseRequest {
    /// "shared" | "dedicated"
    pub db_mode: String,
    pub database_url: Option<String>,
    #[serde(default)]
    pub copy_existing_data: bool,
}

#[derive(Debug, Deserialize)]
pub struct ReadOnlySqlRequest {
    pub sql: String,
}

#[derive(Debug, Serialize)]
pub struct ReadOnlySqlResponse {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
    pub row_count: usize,
}

fn dedicated_mode_enabled() -> bool {
    // Disabled until the full tenant data copy and cutover path is tested.
    false
}

fn sql_explorer_enabled() -> bool {
    // Disabled until query isolation and statement limits are hardened.
    false
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1])
        }
        IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified() || v6.is_unique_local() || v6.is_unicast_link_local(),
    }
}

fn validate_postgres_url(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|_| AppError::bad_request("Invalid PostgreSQL URL."))?;
    if !matches!(parsed.scheme(), "postgres" | "postgresql") {
        return Err(AppError::bad_request("Database URL must start with postgres:// or postgresql://"));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::bad_request("Database URL must include a host."))?;
    let host_lower = host.trim_matches(|c| c == '[' || c == ']').to_lowercase();
    if host_lower == "localhost"
        || host_lower.ends_with(".local")
        || host_lower.ends_with(".internal")
    {
        return Err(AppError::bad_request("Private or loopback database hosts are not allowed."));
    }
    if let Ok(ip) = host_lower.parse::<IpAddr>() {
        if is_disallowed_ip(ip) {
            return Err(AppError::bad_request("Private or loopback IP database hosts are not allowed."));
        }
    }
    let sslmode = parsed
        .query_pairs()
        .find(|(k, _)| k == "sslmode")
        .map(|(_, v)| v.to_lowercase());
    if !matches!(sslmode.as_deref(), Some("require" | "verify-ca" | "verify-full")) {
        return Err(AppError::bad_request(
            "Dedicated database URL must enforce TLS (sslmode=require, verify-ca, or verify-full).",
        ));
    }
    Ok(trimmed.to_string())
}

fn strip_sql_comments(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let chars: Vec<char> = raw.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if i + 1 < chars.len() && chars[i] == '-' && chars[i + 1] == '-' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if i + 1 < chars.len() && chars[i] == '/' && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i += 2;
            out.push(' ');
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn validate_readonly_sql(raw: &str) -> Result<String, AppError> {
    let stripped = strip_sql_comments(raw);
    let trimmed = stripped.trim().trim_end_matches(';').trim();
    if trimmed.is_empty() {
        return Err(AppError::bad_request("SQL query cannot be empty."));
    }
    if trimmed.contains(';') {
        return Err(AppError::bad_request("Only a single SELECT statement is allowed."));
    }
    // Collapse whitespace so newline/tab bypasses like "DELETE\nFROM" are always caught.
    let normalized = trimmed
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_uppercase();
    if !(normalized.starts_with("SELECT ") || normalized.starts_with("WITH ")) {
        return Err(AppError::bad_request("Only read-only SELECT or WITH queries are allowed."));
    }
    const BLOCKED: &[&str] = &[
        "INSERT ", "UPDATE ", "DELETE ", "DROP ", "ALTER ", "TRUNCATE ",
        "CREATE ", "GRANT ", "REVOKE ", "COPY ", "EXECUTE ", "CALL ",
        "PG_SLEEP", "PG_CATALOG", "INFORMATION_SCHEMA", "PG_AUTHID", "PG_SHADOW",
        "DBLINK", "LO_IMPORT", "LO_EXPORT", "SET ", "RESET ", "VACUUM ",
    ];
    for kw in BLOCKED {
        if normalized.contains(kw) {
            return Err(AppError::bad_request(
                "Disallowed keyword or system catalog reference in Read-Only SQL Explorer.",
            ));
        }
    }
    Ok(trimmed.to_string())
}

async fn require_tenant_permission(
    state: &AppState,
    user_id: Uuid,
    tenant_id: Uuid,
    perm: &str,
) -> Result<(), AppError> {
    let exp = Utc::now().timestamp() + DB_CTX_TTL_SECS;
    let sig = sign_user_context(&state.config.hmac_secret_bytes, user_id, tenant_id, exp);
    let mut tx = state.runtime_pool.begin().await.map_err(map_sqlx_error)?;
    sqlx::query("SELECT security.begin_context($1, $2, $3, $4, $5)")
        .bind(&state.config.hmac_key_id)
        .bind(user_id)
        .bind(tenant_id)
        .bind(exp)
        .bind(&sig)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
    sqlx::query("SELECT security.require_permission($1)")
        .bind(perm)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
    tx.commit().await.map_err(map_sqlx_error)?;
    Ok(())
}

async fn copy_tenant_data_to_dedicated(
    state: &AppState,
    user_id: Uuid,
    tenant_id: Uuid,
    target_pool: &PgPool,
) -> Result<CopiedCounts, AppError> {
    let has_leads: Option<String> = sqlx::query_scalar("SELECT to_regclass('crm.leads')::text")
        .fetch_one(target_pool)
        .await
        .map_err(|_| AppError::bad_request("Could not inspect target database schema."))?;

    if has_leads.is_none() {
        return Err(AppError::bad_request(
            "Target database does not have ModuIQ tables yet. Run all migrations through 026 on it first.",
        ));
    }

    let exp = Utc::now().timestamp() + DB_CTX_TTL_SECS;
    let sig = sign_user_context(&state.config.hmac_secret_bytes, user_id, tenant_id, exp);

    let mut src_tx = state.runtime_pool.begin().await.map_err(map_sqlx_error)?;
    sqlx::query("SELECT security.begin_context($1, $2, $3, $4, $5)")
        .bind(&state.config.hmac_key_id)
        .bind(user_id)
        .bind(tenant_id)
        .bind(exp)
        .bind(&sig)
        .execute(&mut *src_tx)
        .await
        .map_err(map_sqlx_error)?;

    type LeadTuple = (Uuid, String, Option<String>, Option<String>, Option<String>, String, String, i32, f64, Option<i16>, String, Value, Value);
    let leads: Vec<LeadTuple> = sqlx::query_as(
        "SELECT id, full_name, phone, email::text, company_name, source, stage, position, \
                estimated_value_aed::float8, ai_score, notes, custom_data, activity_log \
         FROM crm.leads WHERE deleted_at IS NULL",
    )
    .fetch_all(&mut *src_tx)
    .await
    .map_err(map_sqlx_error)?;

    type TaskTuple = (Uuid, Option<Uuid>, String, String, String, String, Option<NaiveDate>);
    let tasks: Vec<TaskTuple> = sqlx::query_as(
        "SELECT id, lead_id, title, description, status, priority, due_date \
         FROM crm.tasks WHERE deleted_at IS NULL",
    )
    .fetch_all(&mut *src_tx)
    .await
    .map_err(map_sqlx_error)?;

    type QuoteTuple = (Uuid, Option<Uuid>, String, String, String, String, f64, f64, f64, f64, Value, String, Option<NaiveDate>, String);
    let quotes: Vec<QuoteTuple> = sqlx::query_as(
        "SELECT id, lead_id, quote_number, customer_name, currency, tax_label, tax_rate_pct::float8, \
                subtotal::float8, tax_amount::float8, total_amount::float8, line_items, status, valid_until, notes \
         FROM crm.quotations WHERE deleted_at IS NULL",
    )
    .fetch_all(&mut *src_tx)
    .await
    .map_err(map_sqlx_error)?;

    type OrderTuple = (Uuid, Option<Uuid>, String, String, String, String, i32, f64, String, String, Option<String>, Option<String>, Option<String>, Option<i32>, Option<i32>);
    let orders: Vec<OrderTuple> = sqlx::query_as(
        "SELECT id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, items_count, \
                order_value_aed::float8, status, tracking_code, vehicle_code, driver_name, route_name, \
                eta_minutes, speed_kmh \
         FROM crm.fulfillment_orders WHERE deleted_at IS NULL",
    )
    .fetch_all(&mut *src_tx)
    .await
    .map_err(map_sqlx_error)?;

    type ActivityTuple = (Uuid, Uuid, String, String, String, Option<String>, Option<i32>, Value);
    let activities: Vec<ActivityTuple> = sqlx::query_as(
        "SELECT id, lead_id, kind, subject, body, outcome, duration_minutes, metadata \
         FROM crm.lead_activities WHERE deleted_at IS NULL",
    )
    .fetch_all(&mut *src_tx)
    .await
    .map_err(map_sqlx_error)?;

    src_tx.commit().await.map_err(map_sqlx_error)?;

    let mut dst_tx = target_pool.begin().await.map_err(map_sqlx_error)?;
    sqlx::query("SELECT security.begin_context($1, $2, $3, $4, $5)")
        .bind(&state.config.hmac_key_id)
        .bind(user_id)
        .bind(tenant_id)
        .bind(exp)
        .bind(&sig)
        .execute(&mut *dst_tx)
        .await
        .map_err(|_| AppError::bad_request("Target database rejected signed tenant context (security.begin_context)."))?;

    let mut counts = CopiedCounts::default();

    for (id, full_name, phone, email, company_name, source, stage, position, val, ai_score, notes, custom_data, activity_log) in leads {
        let res = sqlx::query(
            "INSERT INTO crm.leads \
             (id, tenant_id, full_name, phone, email, company_name, source, stage, position, \
              estimated_value_aed, ai_score, notes, custom_data, activity_log, created_by) \
             VALUES ($1, $2, $3, $4, $5::text::extensions.citext, $6, $7, $8, $9, \
                     $10::float8::numeric(19,2), $11, $12, $13, $14, $15) \
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(id)
        .bind(tenant_id)
        .bind(full_name)
        .bind(phone)
        .bind(email)
        .bind(company_name)
        .bind(source)
        .bind(stage)
        .bind(position)
        .bind(val)
        .bind(ai_score)
        .bind(notes)
        .bind(custom_data)
        .bind(activity_log)
        .bind(user_id)
        .execute(&mut *dst_tx)
        .await
        .map_err(map_sqlx_error)?;
        counts.leads += res.rows_affected() as usize;
    }

    for (id, lead_id, title, description, status, priority, due_date) in tasks {
        let res = sqlx::query(
            "INSERT INTO crm.tasks \
             (id, tenant_id, lead_id, title, description, status, priority, due_date, created_by) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(id)
        .bind(tenant_id)
        .bind(lead_id)
        .bind(title)
        .bind(description)
        .bind(status)
        .bind(priority)
        .bind(due_date)
        .bind(user_id)
        .execute(&mut *dst_tx)
        .await
        .map_err(map_sqlx_error)?;
        counts.tasks += res.rows_affected() as usize;
    }

    for (id, lead_id, quote_number, customer_name, currency, tax_label, tax_rate_pct, subtotal, tax_amount, total_amount, line_items, status, valid_until, notes) in quotes {
        let res = sqlx::query(
            "INSERT INTO crm.quotations \
             (id, tenant_id, lead_id, quote_number, customer_name, currency, tax_label, tax_rate_pct, \
              subtotal, tax_amount, total_amount, line_items, status, valid_until, notes, created_by) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::float8::numeric(5,2), \
                     $9::float8::numeric(19,2), $10::float8::numeric(19,2), $11::float8::numeric(19,2), \
                     $12, $13, $14, $15, $16) \
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(id)
        .bind(tenant_id)
        .bind(lead_id)
        .bind(quote_number)
        .bind(customer_name)
        .bind(currency)
        .bind(tax_label)
        .bind(tax_rate_pct)
        .bind(subtotal)
        .bind(tax_amount)
        .bind(total_amount)
        .bind(line_items)
        .bind(status)
        .bind(valid_until)
        .bind(notes)
        .bind(user_id)
        .execute(&mut *dst_tx)
        .await
        .map_err(map_sqlx_error)?;
        counts.quotations += res.rows_affected() as usize;
    }

    for (id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, items_count, order_value_aed, status, tracking_code, vehicle_code, driver_name, route_name, eta_minutes, speed_kmh) in orders {
        let res = sqlx::query(
            "INSERT INTO crm.fulfillment_orders \
             (id, tenant_id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, items_count, \
              order_value_aed, status, tracking_code, vehicle_code, driver_name, route_name, eta_minutes, speed_kmh, created_by) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::float8::numeric(19,2), $10, $11, $12, $13, $14, $15, $16, $17) \
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(id)
        .bind(tenant_id)
        .bind(lead_id)
        .bind(order_number)
        .bind(customer_name)
        .bind(warehouse_zone)
        .bind(shelf_bin)
        .bind(items_count)
        .bind(order_value_aed)
        .bind(status)
        .bind(tracking_code)
        .bind(vehicle_code)
        .bind(driver_name)
        .bind(route_name)
        .bind(eta_minutes)
        .bind(speed_kmh)
        .bind(user_id)
        .execute(&mut *dst_tx)
        .await
        .map_err(map_sqlx_error)?;
        counts.fulfillment_orders += res.rows_affected() as usize;
    }

    for (id, lead_id, kind, subject, body, outcome, duration_minutes, metadata) in activities {
        let res = sqlx::query(
            "INSERT INTO crm.lead_activities \
             (id, tenant_id, lead_id, kind, subject, body, outcome, duration_minutes, metadata, created_by) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) \
             ON CONFLICT (id) DO NOTHING",
        )
        .bind(id)
        .bind(tenant_id)
        .bind(lead_id)
        .bind(kind)
        .bind(subject)
        .bind(body)
        .bind(outcome)
        .bind(duration_minutes)
        .bind(metadata)
        .bind(user_id)
        .execute(&mut *dst_tx)
        .await
        .map_err(map_sqlx_error)?;
        counts.lead_activities += res.rows_affected() as usize;
    }

    dst_tx.commit().await.map_err(map_sqlx_error)?;
    Ok(counts)
}

pub async fn get_database_settings(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<TenantDatabaseDto>, AppError> {
    let exp = Utc::now().timestamp() + DB_CTX_TTL_SECS;
    let sig = sign_user_context(&state.config.hmac_secret_bytes, user.user_id, user.tenant_id, exp);

    let mut tx = state.runtime_pool.begin().await.map_err(map_sqlx_error)?;
    sqlx::query("SELECT security.begin_context($1, $2, $3, $4, $5)")
        .bind(&state.config.hmac_key_id)
        .bind(user.user_id)
        .bind(user.tenant_id)
        .bind(exp)
        .bind(&sig)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

    sqlx::query("SELECT security.require_permission('tenant:read')")
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

    let row = sqlx::query_as::<_, TenantDatabaseRow>(
        "SELECT db_mode, dedicated_db_status, dedicated_db_updated_at \
         FROM platform.tenants WHERE id = $1",
    )
    .bind(user.tenant_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(map_sqlx_error)?
    .ok_or_else(AppError::not_found)?;

    tx.commit().await.map_err(map_sqlx_error)?;
    Ok(Json(TenantDatabaseDto {
        db_mode: row.db_mode,
        dedicated_db_status: row.dedicated_db_status,
        dedicated_db_updated_at: row.dedicated_db_updated_at,
        copied: None,
    }))
}

pub async fn update_database_settings(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<UpdateTenantDatabaseRequest>,
) -> Result<Json<TenantDatabaseDto>, AppError> {
    // CRITICAL: Always enforce tenant:update BEFORE any outbound DB connection or data copy.
    require_tenant_permission(&state, user.user_id, user.tenant_id, "tenant:update").await?;

    let mode = req.db_mode.trim().to_lowercase();
    if mode != "shared" && mode != "dedicated" {
        return Err(AppError::bad_request("db_mode must be 'shared' or 'dedicated'."));
    }
    if mode == "dedicated" && !dedicated_mode_enabled() {
        return Err(AppError::bad_request(
            "Dedicated database mode is temporarily disabled. Use the shared database.",
        ));
    }

    let mut encrypted_url: Option<String> = None;
    let mut new_pool = None;
    let mut status = "none".to_string();
    let mut copied_counts: Option<CopiedCounts> = None;

    if mode == "dedicated" {
        let raw_url = req
            .database_url
            .as_deref()
            .ok_or_else(|| AppError::bad_request("database_url is required for dedicated mode."))?;
        let valid_url = validate_postgres_url(raw_url)?;

        let test_pool = PgPoolOptions::new()
            .max_connections(8)
            .acquire_timeout(Duration::from_secs(6))
            .connect(&valid_url)
            .await
            .map_err(|_| AppError::bad_request("Could not connect to that PostgreSQL URL. Verify host, user, password, and TLS."))?;

        sqlx::query("SELECT 1")
            .execute(&test_pool)
            .await
            .map_err(|_| AppError::bad_request("Connected, but test query (SELECT 1) failed."))?;

        if req.copy_existing_data {
            copied_counts = Some(
                copy_tenant_data_to_dedicated(&state, user.user_id, user.tenant_id, &test_pool).await?,
            );
        }

        encrypted_url = Some(encrypt_tenant_db_url(
            &state.config.hmac_secret_bytes,
            user.tenant_id,
            &valid_url,
        )?);
        new_pool = Some(test_pool);
        status = "connected".to_string();
    }

    let exp = Utc::now().timestamp() + DB_CTX_TTL_SECS;
    let sig = sign_user_context(&state.config.hmac_secret_bytes, user.user_id, user.tenant_id, exp);

    let mut tx = state.runtime_pool.begin().await.map_err(map_sqlx_error)?;
    sqlx::query("SELECT security.begin_context($1, $2, $3, $4, $5)")
        .bind(&state.config.hmac_key_id)
        .bind(user.user_id)
        .bind(user.tenant_id)
        .bind(exp)
        .bind(&sig)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

    sqlx::query("SELECT security.require_permission('tenant:update')")
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

    let row = sqlx::query_as::<_, TenantDatabaseRow>(
        "UPDATE platform.tenants SET \
            db_mode = $2, \
            dedicated_db_url_enc = CASE WHEN $2 = 'shared' THEN NULL ELSE $3 END, \
            dedicated_db_status = $4, \
            dedicated_db_updated_at = NOW() \
         WHERE id = $1 \
         RETURNING db_mode, dedicated_db_status, dedicated_db_updated_at",
    )
    .bind(user.tenant_id)
    .bind(&mode)
    .bind(&encrypted_url)
    .bind(&status)
    .fetch_one(&mut *tx)
    .await
    .map_err(map_sqlx_error)?;

    tx.commit().await.map_err(map_sqlx_error)?;

    let old = state
        .tenant_pools
        .write()
        .await
        .insert(user.tenant_id, (new_pool, Instant::now()));
    if let Some((Some(old_pool), _)) = old {
        tokio::spawn(async move {
            old_pool.close().await;
        });
    }

    Ok(Json(TenantDatabaseDto {
        db_mode: row.db_mode,
        dedicated_db_status: row.dedicated_db_status,
        dedicated_db_updated_at: row.dedicated_db_updated_at,
        copied: copied_counts,
    }))
}

pub async fn run_readonly_sql(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<ReadOnlySqlRequest>,
) -> Result<Json<ReadOnlySqlResponse>, AppError> {
    if !sql_explorer_enabled() {
        return Err(AppError::bad_request(
            "Read-only SQL Explorer is temporarily disabled.",
        ));
    }
    let clean_sql = validate_readonly_sql(&req.sql)?;
    let wrapped = format!(
        "SELECT COALESCE(jsonb_agg(row_to_json(q)), '[]'::jsonb) \
         FROM (SELECT * FROM ({clean_sql}) AS sub LIMIT 100) AS q"
    );

    let json_rows: Value = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            // Restrict arbitrary SQL exploration to tenant admins only.
            sqlx::query("SELECT security.require_permission('tenant:update')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SET TRANSACTION READ ONLY")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SET LOCAL statement_timeout = '3000ms'")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_scalar(&wrapped)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    let rows = json_rows.as_array().cloned().unwrap_or_default();
    let columns = rows
        .first()
        .and_then(|r| r.as_object())
        .map(|obj| obj.keys().cloned().collect())
        .unwrap_or_default();
    let row_count = rows.len();

    Ok(Json(ReadOnlySqlResponse {
        columns,
        rows: if row_count == 0 { vec![json!({})][..0].to_vec() } else { rows },
        row_count,
    }))
}
