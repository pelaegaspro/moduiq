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

const VALID_CURRENCIES: &[&str] = &["AED", "INR", "USD", "SAR"];
const VALID_STATUSES: &[&str] = &["draft", "sent", "paid", "cancelled"];

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct QuoteLineItem {
    pub description: String,
    pub quantity: f64,
    pub unit_price: f64,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct QuotationDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub lead_id: Option<Uuid>,
    pub quote_number: String,
    pub customer_name: String,
    pub currency: String,
    pub tax_label: String,
    pub tax_rate_pct: f64,
    pub subtotal: f64,
    pub tax_amount: f64,
    pub total_amount: f64,
    pub line_items: Value,
    pub status: String,
    pub valid_until: Option<NaiveDate>,
    pub payment_reference: Option<String>,
    pub paid_at: Option<DateTime<Utc>>,
    pub notes: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, Default)]
pub struct ListQuotationsQuery {
    pub lead_id: Option<Uuid>,
    pub status: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateQuotationRequest {
    pub lead_id: Option<Uuid>,
    pub quote_number: Option<String>,
    pub customer_name: String,
    #[serde(default = "default_currency")]
    pub currency: String,
    #[serde(default = "default_tax_label")]
    pub tax_label: String,
    #[serde(default = "default_tax_rate")]
    pub tax_rate_pct: f64,
    pub line_items: Vec<QuoteLineItem>,
    pub valid_until: Option<NaiveDate>,
    #[serde(default)]
    pub notes: String,
}

fn default_currency() -> String {
    "AED".to_string()
}

fn default_tax_label() -> String {
    "UAE VAT 5%".to_string()
}

fn default_tax_rate() -> f64 {
    5.0
}

#[derive(Debug, Deserialize)]
pub struct UpdateQuotationRequest {
    pub status: Option<String>,
    pub payment_reference: Option<String>,
    pub notes: Option<String>,
    pub valid_until: Option<NaiveDate>,
}

const QUOTE_COLUMNS: &str = "\
    id, tenant_id, lead_id, quote_number, customer_name, currency, \
    tax_label, tax_rate_pct::float8 AS tax_rate_pct, \
    subtotal::float8 AS subtotal, tax_amount::float8 AS tax_amount, total_amount::float8 AS total_amount, \
    line_items, status, valid_until, payment_reference, paid_at, notes, created_at, updated_at";

fn round2(val: f64) -> f64 {
    (val * 100.0).round() / 100.0
}

pub async fn list_quotations(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<ListQuotationsQuery>,
) -> Result<Json<Vec<QuotationDto>>, AppError> {
    if let Some(ref st) = query.status {
        if !VALID_STATUSES.contains(&st.as_str()) {
            return Err(AppError::bad_request("Invalid quotation status."));
        }
    }
    let tid = user.tenant_id;
    let lead_filter = query.lead_id;
    let status_filter = query.status;
    let sql = format!(
        "SELECT {QUOTE_COLUMNS} FROM crm.quotations \
         WHERE tenant_id = $1 AND deleted_at IS NULL \
           AND ($2::uuid IS NULL OR lead_id = $2) \
           AND ($3::text IS NULL OR status = $3) \
         ORDER BY created_at DESC"
    );

    let items = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, QuotationDto>(&sql)
                .bind(tid)
                .bind(lead_filter)
                .bind(status_filter)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(items))
}

pub async fn create_quotation(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateQuotationRequest>,
) -> Result<(StatusCode, Json<QuotationDto>), AppError> {
    let customer_name = req.customer_name.trim().to_string();
    if customer_name.is_empty() || customer_name.len() > 160 {
        return Err(AppError::bad_request("Customer name is required."));
    }
    let currency = req.currency.trim().to_uppercase();
    if !VALID_CURRENCIES.contains(&currency.as_str()) {
        return Err(AppError::bad_request("Unsupported currency."));
    }
    if !req.tax_rate_pct.is_finite() || req.tax_rate_pct < 0.0 || req.tax_rate_pct > 50.0 {
        return Err(AppError::bad_request("Tax rate must be between 0 and 50%."));
    }
    let tax_label = req.tax_label.trim().to_string();
    if tax_label.is_empty() || tax_label.len() > 40 {
        return Err(AppError::bad_request("Tax label is required (max 40 chars)."));
    }
    if req.line_items.is_empty() || req.line_items.len() > 50 {
        return Err(AppError::bad_request(
            "Provide between 1 and 50 line items.",
        ));
    }

    // Recompute totals strictly server-side from validated line items.
    let mut clean_items: Vec<Value> = Vec::with_capacity(req.line_items.len());
    let mut subtotal = 0.0;
    for item in &req.line_items {
        let desc = item.description.trim();
        if desc.is_empty() || desc.len() > 200 {
            return Err(AppError::bad_request(
                "Each line item needs a description (max 200 chars).",
            ));
        }
        if !item.quantity.is_finite() || item.quantity <= 0.0 {
            return Err(AppError::bad_request(
                "Line item quantity must be greater than 0.",
            ));
        }
        if !item.unit_price.is_finite() || item.unit_price < 0.0 {
            return Err(AppError::bad_request(
                "Line item price cannot be negative.",
            ));
        }
        let line_total = round2(item.quantity * item.unit_price);
        subtotal += line_total;
        clean_items.push(json!({
            "description": desc,
            "quantity": item.quantity,
            "unit_price": round2(item.unit_price),
            "line_total": line_total
        }));
    }
    subtotal = round2(subtotal);
    let tax_amount = round2(subtotal * (req.tax_rate_pct / 100.0));
    let total_amount = round2(subtotal + tax_amount);
    let line_items_json = Value::Array(clean_items);

    let short_rand = &Uuid::new_v4().simple().to_string()[..6].to_uppercase();
    let year = Utc::now().format("%Y");
    let quote_number = req
        .quote_number
        .map(|s| s.trim().to_uppercase())
        .filter(|s| s.len() >= 2 && s.len() <= 40)
        .unwrap_or_else(|| format!("QTN-{year}-{short_rand}"));

    let notes = req.notes.trim().chars().take(2000).collect::<String>();
    let tid = user.tenant_id;
    let uid = user.user_id;
    let sql = format!(
        "INSERT INTO crm.quotations \
         (tenant_id, lead_id, quote_number, customer_name, currency, tax_label, tax_rate_pct, \
          subtotal, tax_amount, total_amount, line_items, status, valid_until, notes, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric(5,2), \
                 $8::float8::numeric(19,2), $9::float8::numeric(19,2), $10::float8::numeric(19,2), \
                 $11, 'draft', $12, $13, $14) \
         RETURNING {QUOTE_COLUMNS}"
    );

    let quote = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, QuotationDto>(&sql)
                .bind(tid)
                .bind(req.lead_id)
                .bind(&quote_number)
                .bind(&customer_name)
                .bind(&currency)
                .bind(&tax_label)
                .bind(req.tax_rate_pct)
                .bind(subtotal)
                .bind(tax_amount)
                .bind(total_amount)
                .bind(&line_items_json)
                .bind(req.valid_until)
                .bind(&notes)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(quote)))
}

pub async fn update_quotation(
    State(state): State<AppState>,
    user: TenantUser,
    Path(quote_id): Path<Uuid>,
    Json(req): Json<UpdateQuotationRequest>,
) -> Result<Json<QuotationDto>, AppError> {
    if let Some(ref st) = req.status {
        if !VALID_STATUSES.contains(&st.as_str()) {
            return Err(AppError::bad_request("Invalid quotation status."));
        }
    }
    let tid = user.tenant_id;
    let uid = user.user_id;
    let pay_ref = req
        .payment_reference
        .map(|s| s.trim().chars().take(120).collect::<String>())
        .filter(|s| !s.is_empty());
    let sql = format!(
        "UPDATE crm.quotations \
         SET status = COALESCE($2, status), \
             payment_reference = COALESCE($3, payment_reference), \
             paid_at = CASE WHEN $2 = 'paid' THEN COALESCE(paid_at, NOW()) ELSE paid_at END, \
             notes = COALESCE($4, notes), \
             valid_until = COALESCE($5, valid_until) \
         WHERE id = $1 AND tenant_id = $6 AND deleted_at IS NULL \
         RETURNING {QUOTE_COLUMNS}"
    );

    let updated = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let row = sqlx::query_as::<_, QuotationDto>(&sql)
                .bind(quote_id)
                .bind(&req.status)
                .bind(&pay_ref)
                .bind(&req.notes)
                .bind(req.valid_until)
                .bind(tid)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            row.ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn delete_quotation(
    State(state): State<AppState>,
    user: TenantUser,
    Path(quote_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;
    let affected = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:delete')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let res = sqlx::query(
                "UPDATE crm.quotations \
                 SET deleted_at = NOW(), deleted_by = $2, delete_reason = 'Archived' \
                 WHERE id = $1 AND tenant_id = $3 AND deleted_at IS NULL",
            )
            .bind(quote_id)
            .bind(uid)
            .bind(tid)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(res.rows_affected())
        })
    })
    .await?;

    if affected == 0 {
        return Err(AppError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}
