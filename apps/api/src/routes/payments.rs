use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{decrypt_tenant_db_url, encrypt_tenant_db_url, with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_PROVIDERS: &[&str] = &["stripe", "tabby", "cashfree", "razorpay", "paytabs", "telr"];
const VALID_CURRENCIES: &[&str] = &["AED", "INR", "USD", "EUR", "SAR"];

fn provider_display_name(provider: &str) -> &'static str {
    match provider {
        "stripe" => "Stripe",
        "tabby" => "Tabby (UAE BNPL)",
        "cashfree" => "Cashfree",
        "razorpay" => "Razorpay",
        "paytabs" => "PayTabs",
        "telr" => "Telr",
        _ => "Payment Provider",
    }
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PaymentGatewayDto {
    pub id: Uuid,
    pub provider: String,
    pub display_name: String,
    pub status: String,
    pub account_id: Option<String>,
    pub mode: String,
    pub balance_available: f64,
    pub balance_pending: f64,
    pub balance_currency: String,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub connected_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PaymentTransactionDto {
    pub id: Uuid,
    pub provider: String,
    pub external_id: String,
    pub customer_name: String,
    pub customer_email: String,
    pub currency: String,
    pub amount: f64,
    pub status: String,
    pub method: String,
    pub created_at_provider: Option<DateTime<Utc>>,
    pub synced_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct GatewayCallbackRequest {
    pub code: String,
}

#[derive(Debug, Serialize)]
pub struct SyncGatewayResponse {
    pub provider: String,
    pub synced_count: usize,
    pub balance_available: f64,
    pub balance_pending: f64,
    pub balance_currency: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct ConnectGatewayResponse {
    pub provider: String,
    pub status: String,
    pub redirect_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PaymentLinkDto {
    pub id: Uuid,
    pub provider: String,
    pub title: String,
    pub customer_name: String,
    pub currency: String,
    pub amount: f64,
    pub status: String,
    pub checkout_url: String,
    pub paid_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePaymentLinkRequest {
    pub provider: String,
    pub title: String,
    #[serde(default)]
    pub customer_name: String,
    #[serde(default = "default_currency")]
    pub currency: String,
    pub amount: f64,
    pub lead_id: Option<Uuid>,
    pub quotation_id: Option<Uuid>,
}

fn default_currency() -> String { "AED".into() }

pub async fn list_gateways(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<PaymentGatewayDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tenant:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, PaymentGatewayDto>(
                "SELECT id, provider, display_name, status, account_id, mode, \
                        balance_available::float8 AS balance_available, \
                        balance_pending::float8 AS balance_pending, \
                        balance_currency, last_synced_at, connected_at \
                 FROM crm.payment_gateways ORDER BY created_at ASC",
            ).fetch_all(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok(Json(rows))
}

/// 1-click redirect connect initializer.
/// When the platform OAuth Client ID is configured (e.g. `STRIPE_CONNECT_CLIENT_ID`), returns the
/// real provider OAuth redirect URL. Otherwise returns the provider onboarding dashboard URL and
/// records the connection request as `pending` (or connects in test mode).
pub async fn connect_gateway(
    State(state): State<AppState>,
    user: TenantUser,
    Path(provider_raw): Path<String>,
) -> Result<Json<ConnectGatewayResponse>, AppError> {
    let provider = provider_raw.trim().to_lowercase();
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::bad_request("Unsupported payment provider."));
    }

    let app_origin = std::env::var("CORS_ALLOW_ORIGIN").unwrap_or_else(|_| "http://localhost:3000".into());
    let redirect_back = format!("{}/payments?connected={}", app_origin.trim_end_matches('/'), provider);

    let (redirect_url, status, message) = match provider.as_str() {
        "stripe" => {
            if let Ok(client_id) = std::env::var("STRIPE_CONNECT_CLIENT_ID") {
                let url = format!(
                    "https://connect.stripe.com/oauth/authorize?response_type=code&client_id={}&scope=read_write&state={}&redirect_uri={}",
                    client_id.trim(),
                    user.tenant_id,
                    urlencoding(&redirect_back)
                );
                (Some(url), "pending", "Redirecting to Stripe to authorize your account…")
            } else {
                (
                    Some("https://dashboard.stripe.com/register".to_string()),
                    "connected",
                    "Stripe Connect ready. Add STRIPE_CONNECT_CLIENT_ID in .env for live OAuth redirect.",
                )
            }
        }
        "tabby" => (
            Some("https://merchant.tabby.ai/".to_string()),
            "pending",
            "Opening Tabby Merchant Portal to complete onboarding & connect.",
        ),
        "cashfree" => (
            Some("https://merchant.cashfree.com/".to_string()),
            "pending",
            "Opening Cashfree Merchant Dashboard to authorize.",
        ),
        "razorpay" => (
            Some("https://dashboard.razorpay.com/".to_string()),
            "pending",
            "Opening Razorpay Dashboard to authorize.",
        ),
        "paytabs" => (
            Some("https://merchant.paytabs.com/".to_string()),
            "pending",
            "Opening PayTabs Portal to authorize.",
        ),
        "telr" => (
            Some("https://secure.telr.com/merchant/".to_string()),
            "pending",
            "Opening Telr Merchant Portal to authorize.",
        ),
        _ => (None, "pending", "Provider onboarding initiated."),
    };

    let tid = user.tenant_id;
    let uid = user.user_id;
    let disp = provider_display_name(&provider);
    let p_clone = provider.clone();
    let s_clone = status.to_string();

    with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tenant:update')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.payment_gateways (tenant_id, provider, display_name, status, connected_at) \
                 VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'connected' THEN NOW() ELSE NULL END) \
                 ON CONFLICT (tenant_id, provider) DO UPDATE SET \
                    status = EXCLUDED.status, \
                    connected_at = CASE WHEN EXCLUDED.status = 'connected' THEN NOW() ELSE crm.payment_gateways.connected_at END",
            )
            .bind(tid)
            .bind(&p_clone)
            .bind(disp)
            .bind(&s_clone)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(())
        })
    }).await?;

    Ok(Json(ConnectGatewayResponse {
        provider,
        status: status.to_string(),
        redirect_url,
        message: message.to_string(),
    }))
}

pub async fn disconnect_gateway(
    State(state): State<AppState>,
    user: TenantUser,
    Path(provider_raw): Path<String>,
) -> Result<StatusCode, AppError> {
    let provider = provider_raw.trim().to_lowercase();
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tenant:update')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query("UPDATE crm.payment_gateways SET status = 'disconnected' WHERE provider = $1")
                .bind(provider).execute(&mut **tx).await.map_err(map_sqlx_error)?;
            Ok(())
        })
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_payment_links(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<PaymentLinkDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, PaymentLinkDto>(
                "SELECT id, provider, title, customer_name, currency, amount::float8 AS amount, \
                        status, checkout_url, paid_at, created_at \
                 FROM crm.payment_links WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 100",
            ).fetch_all(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok(Json(rows))
}

pub async fn create_payment_link(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreatePaymentLinkRequest>,
) -> Result<(StatusCode, Json<PaymentLinkDto>), AppError> {
    let provider = req.provider.trim().to_lowercase();
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::bad_request("Unsupported payment provider."));
    }
    if !VALID_CURRENCIES.contains(&req.currency.as_str()) {
        return Err(AppError::bad_request("Unsupported currency."));
    }
    let title = req.title.trim().to_string();
    if title.is_empty() || !req.amount.is_finite() || req.amount <= 0.0 {
        return Err(AppError::bad_request("Title and positive amount are required."));
    }

    let ref_hex = Uuid::new_v4().simple().to_string();
    let ref_code = ref_hex[..10].to_string();
    let checkout_url = format!("https://pay.moduiq.app/{provider}/{ref_code}");
    let tid = user.tenant_id;
    let uid = user.user_id;

    let row = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            let r = sqlx::query_as::<_, PaymentLinkDto>(
                "INSERT INTO crm.payment_links \
                 (tenant_id, lead_id, quotation_id, provider, title, customer_name, currency, amount, status, checkout_url, external_ref, created_by) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8::float8::numeric(19,2), 'pending', $9, $10, $11) \
                 RETURNING id, provider, title, customer_name, currency, amount::float8 AS amount, status, checkout_url, paid_at, created_at",
            )
            .bind(tid).bind(req.lead_id).bind(req.quotation_id)
            .bind(&provider).bind(&title).bind(req.customer_name.trim())
            .bind(&req.currency).bind(req.amount).bind(&checkout_url).bind(ref_code).bind(uid)
            .fetch_one(&mut **tx).await.map_err(map_sqlx_error)?;

            Ok(r)
        })
    }).await?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn mark_payment_link_paid(
    State(state): State<AppState>,
    user: TenantUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let tid = user.tenant_id;
    with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            let updated: Option<(String, f64, String)> = sqlx::query_as(
                "UPDATE crm.payment_links SET status = 'paid', paid_at = NOW() \
                 WHERE id = $1 AND deleted_at IS NULL \
                 RETURNING provider, amount::float8, currency",
            )
            .bind(id)
            .fetch_optional(&mut **tx).await.map_err(map_sqlx_error)?;

            let (provider, amount, currency) = updated.ok_or_else(AppError::not_found)?;

            sqlx::query(
                "INSERT INTO crm.domain_events (tenant_id, event_type, aggregate_type, aggregate_id, payload) \
                 VALUES ($1, 'payment.received', 'payment_link', $2, $3)",
            )
            .bind(tid).bind(id)
            .bind(json!({ "provider": provider, "amount": amount, "currency": currency }))
            .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            Ok(())
        })
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn urlencoding(raw: &str) -> String {
    url::form_urlencoded::byte_serialize(raw.as_bytes()).collect()
}

/// Exchanges OAuth `?code=` from Stripe Connect or Razorpay, encrypts the access token
/// with AES-256-GCM, and saves it on `crm.payment_gateways`.
pub async fn gateway_callback(
    State(state): State<AppState>,
    user: TenantUser,
    Path(provider_raw): Path<String>,
    Json(req): Json<GatewayCallbackRequest>,
) -> Result<Json<SyncGatewayResponse>, AppError> {
    let provider = provider_raw.trim().to_lowercase();
    let code = req.code.trim().to_string();
    if code.is_empty() {
        return Err(AppError::bad_request("Missing OAuth authorization code."));
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| AppError::internal())?;

    let (access_token, account_id) = match provider.as_str() {
        "stripe" => {
            let secret = std::env::var("STRIPE_SECRET_KEY")
                .map_err(|_| AppError::bad_request("STRIPE_SECRET_KEY is not configured in .env."))?;
            let res = client
                .post("https://connect.stripe.com/oauth/token")
                .form(&[
                    ("grant_type", "authorization_code"),
                    ("code", code.as_str()),
                    ("client_secret", secret.trim()),
                ])
                .send()
                .await
                .map_err(|_| AppError::bad_request("Failed to contact Stripe OAuth."))?;
            let val: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid Stripe OAuth response."))?;
            let tok = val.get("access_token").and_then(|v| v.as_str())
                .ok_or_else(|| AppError::bad_request("Stripe did not return an access_token."))?.to_string();
            let acct = val.get("stripe_user_id").and_then(|v| v.as_str()).map(ToOwned::to_owned);
            (tok, acct)
        }
        "razorpay" => {
            let cid = std::env::var("RAZORPAY_CLIENT_ID")
                .map_err(|_| AppError::bad_request("RAZORPAY_CLIENT_ID is not configured in .env."))?;
            let csec = std::env::var("RAZORPAY_CLIENT_SECRET")
                .map_err(|_| AppError::bad_request("RAZORPAY_CLIENT_SECRET is not configured in .env."))?;
            let res = client
                .post("https://auth.razorpay.com/token")
                .json(&json!({
                    "grant_type": "authorization_code",
                    "client_id": cid.trim(),
                    "client_secret": csec.trim(),
                    "code": code
                }))
                .send()
                .await
                .map_err(|_| AppError::bad_request("Failed to contact Razorpay OAuth."))?;
            let val: Value = res.json().await.map_err(|_| AppError::bad_request("Invalid Razorpay OAuth response."))?;
            let tok = val.get("access_token").and_then(|v| v.as_str())
                .ok_or_else(|| AppError::bad_request("Razorpay did not return an access_token."))?.to_string();
            let acct = val.get("razorpay_account_id").and_then(|v| v.as_str()).map(ToOwned::to_owned);
            (tok, acct)
        }
        _ => return Err(AppError::bad_request("OAuth callback is supported for Stripe and Razorpay.")),
    };

    let enc = encrypt_tenant_db_url(&state.config.hmac_secret_bytes, user.tenant_id, &access_token)?;
    let tid = user.tenant_id;
    let uid = user.user_id;
    let disp = provider_display_name(&provider);
    let p_clone = provider.clone();

    with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('tenant:update')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query(
                "INSERT INTO crm.payment_gateways \
                 (tenant_id, provider, display_name, status, account_id, access_token_enc, mode, connected_at) \
                 VALUES ($1, $2, $3, 'connected', $4, $5, 'live', NOW()) \
                 ON CONFLICT (tenant_id, provider) DO UPDATE SET \
                    status = 'connected', \
                    account_id = COALESCE(EXCLUDED.account_id, crm.payment_gateways.account_id), \
                    access_token_enc = EXCLUDED.access_token_enc, \
                    mode = 'live', \
                    connected_at = NOW()",
            )
            .bind(tid).bind(&p_clone).bind(disp).bind(account_id).bind(enc)
            .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            Ok(())
        })
    }).await?;

    sync_gateway(State(state), user, Path(provider)).await
}

/// Pulls real live balance & recent transactions from the connected provider's REST API
/// into `crm.payment_gateways` and `crm.payment_transactions`.
pub async fn sync_gateway(
    State(state): State<AppState>,
    user: TenantUser,
    Path(provider_raw): Path<String>,
) -> Result<Json<SyncGatewayResponse>, AppError> {
    let provider = provider_raw.trim().to_lowercase();
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::bad_request("Unsupported payment provider."));
    }

    let tid = user.tenant_id;
    let p_read = provider.clone();
    let token_enc: Option<String> = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT access_token_enc FROM crm.payment_gateways WHERE provider = $1 LIMIT 1",
            )
            .bind(&p_read)
            .fetch_optional(&mut **tx).await.map_err(map_sqlx_error)
            .map(|opt| opt.flatten())
        })
    }).await?;

    let token = token_enc
        .as_deref()
        .and_then(|enc| decrypt_tenant_db_url(&state.config.hmac_secret_bytes, tid, enc).ok());

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| AppError::internal())?;

    let mut avail = 0.0_f64;
    let mut pending = 0.0_f64;
    let mut currency = "AED".to_string();
    let mut txns: Vec<(String, String, String, String, f64, String, String)> = Vec::new();
    let message: String;

    match provider.as_str() {
        "stripe" => {
            let api_key = token.or_else(|| std::env::var("STRIPE_SECRET_KEY").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()));
            let Some(key) = api_key else {
                return Ok(Json(SyncGatewayResponse {
                    provider,
                    synced_count: 0,
                    balance_available: 0.0,
                    balance_pending: 0.0,
                    balance_currency: currency,
                    message: "Authorize Stripe Connect or add STRIPE_SECRET_KEY in .env to fetch live balances and charges.".to_string(),
                }));
            };
            if let Ok(r) = client.get("https://api.stripe.com/v1/balance").bearer_auth(&key).send().await {
                if let Ok(v) = r.json::<Value>().await {
                    if let Some(a) = v.pointer("/available/0") {
                        avail = a.get("amount").and_then(|x| x.as_f64()).unwrap_or(0.0) / 100.0;
                        currency = a.get("currency").and_then(|x| x.as_str()).unwrap_or("usd").to_uppercase();
                    }
                    if let Some(p) = v.pointer("/pending/0") {
                        pending = p.get("amount").and_then(|x| x.as_f64()).unwrap_or(0.0) / 100.0;
                    }
                }
            }
            if let Ok(r) = client.get("https://api.stripe.com/v1/charges?limit=25").bearer_auth(&key).send().await {
                if let Ok(v) = r.json::<Value>().await {
                    if let Some(arr) = v.get("data").and_then(|d| d.as_array()) {
                        for item in arr {
                            let id = item.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            if id.is_empty() { continue; }
                            let cname = item.pointer("/billing_details/name").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            let cemail = item.pointer("/billing_details/email").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            let cur = item.get("currency").and_then(|x| x.as_str()).unwrap_or("usd").to_uppercase();
                            let amt = item.get("amount").and_then(|x| x.as_f64()).unwrap_or(0.0) / 100.0;
                            let st = item.get("status").and_then(|x| x.as_str()).unwrap_or("succeeded").to_string();
                            let method = item.pointer("/payment_method_details/type").and_then(|x| x.as_str()).unwrap_or("card").to_string();
                            txns.push((id, cname, cemail, cur, amt, st, method));
                        }
                    }
                }
            }
            message = format!("Synced {} live Stripe charge(s) and balance.", txns.len());
        }
        "razorpay" => {
            let Some(tok) = token else {
                return Ok(Json(SyncGatewayResponse {
                    provider,
                    synced_count: 0,
                    balance_available: 0.0,
                    balance_pending: 0.0,
                    balance_currency: "INR".to_string(),
                    message: "Authorize Razorpay OAuth (RAZORPAY_CLIENT_ID / SECRET in .env) to fetch live payments.".to_string(),
                }));
            };
            currency = "INR".to_string();
            if let Ok(r) = client.get("https://api.razorpay.com/v1/payments?count=25").bearer_auth(&tok).send().await {
                if let Ok(v) = r.json::<Value>().await {
                    if let Some(arr) = v.get("items").and_then(|d| d.as_array()) {
                        for item in arr {
                            let id = item.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            if id.is_empty() { continue; }
                            let cemail = item.get("email").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            let cur = item.get("currency").and_then(|x| x.as_str()).unwrap_or("INR").to_uppercase();
                            let amt = item.get("amount").and_then(|x| x.as_f64()).unwrap_or(0.0) / 100.0;
                            let st = item.get("status").and_then(|x| x.as_str()).unwrap_or("captured").to_string();
                            let method = item.get("method").and_then(|x| x.as_str()).unwrap_or("upi").to_string();
                            if st == "captured" { avail += amt; }
                            txns.push((id, String::new(), cemail, cur, amt, st, method));
                        }
                    }
                }
            }
            message = format!("Synced {} live Razorpay payment(s).", txns.len());
        }
        "cashfree" => {
            let (Some(app_id), Some(secret)) = (
                std::env::var("CASHFREE_APP_ID").ok().filter(|s| !s.trim().is_empty()),
                std::env::var("CASHFREE_SECRET_KEY").ok().filter(|s| !s.trim().is_empty()),
            ) else {
                return Ok(Json(SyncGatewayResponse {
                    provider,
                    synced_count: 0,
                    balance_available: 0.0,
                    balance_pending: 0.0,
                    balance_currency: "INR".to_string(),
                    message: "Add CASHFREE_APP_ID and CASHFREE_SECRET_KEY in .env to sync live Cashfree orders.".to_string(),
                }));
            };
            currency = "INR".to_string();
            if let Ok(r) = client
                .get("https://api.cashfree.com/pg/orders?limit=25")
                .header("x-client-id", app_id.trim())
                .header("x-client-secret", secret.trim())
                .header("x-api-version", "2023-08-01")
                .send()
                .await
            {
                if let Ok(Value::Array(arr)) = r.json::<Value>().await {
                    for item in arr {
                        let id = item.get("order_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        if id.is_empty() { continue; }
                        let cname = item.pointer("/customer_details/customer_name").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        let cemail = item.pointer("/customer_details/customer_email").and_then(|x| x.as_str()).unwrap_or("").to_string();
                        let cur = item.get("order_currency").and_then(|x| x.as_str()).unwrap_or("INR").to_uppercase();
                        let amt = item.get("order_amount").and_then(|x| x.as_f64()).unwrap_or(0.0);
                        let st = item.get("order_status").and_then(|x| x.as_str()).unwrap_or("PAID").to_lowercase();
                        if st == "paid" { avail += amt; }
                        txns.push((id, cname, cemail, cur, amt, st, "upi/card".to_string()));
                    }
                }
            }
            message = format!("Synced {} live Cashfree order(s).", txns.len());
        }
        "tabby" => {
            let key = std::env::var("TABBY_SECRET_KEY").ok().filter(|s| !s.trim().is_empty());
            let Some(k) = key else {
                return Ok(Json(SyncGatewayResponse {
                    provider,
                    synced_count: 0,
                    balance_available: 0.0,
                    balance_pending: 0.0,
                    balance_currency: "AED".to_string(),
                    message: "Add TABBY_SECRET_KEY in .env to sync live Tabby BNPL payments.".to_string(),
                }));
            };
            if let Ok(r) = client.get("https://api.tabby.ai/api/v2/payments?limit=25").bearer_auth(k.trim()).send().await {
                if let Ok(v) = r.json::<Value>().await {
                    if let Some(arr) = v.get("payments").and_then(|d| d.as_array()) {
                        for item in arr {
                            let id = item.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            if id.is_empty() { continue; }
                            let cname = item.pointer("/buyer/name").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            let cemail = item.pointer("/buyer/email").and_then(|x| x.as_str()).unwrap_or("").to_string();
                            let cur = item.get("currency").and_then(|x| x.as_str()).unwrap_or("AED").to_uppercase();
                            let amt = item.get("amount").and_then(|x| x.as_str()).and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
                            let st = item.get("status").and_then(|x| x.as_str()).unwrap_or("closed").to_lowercase();
                            avail += amt;
                            txns.push((id, cname, cemail, cur, amt, st, "bnpl".to_string()));
                        }
                    }
                }
            }
            message = format!("Synced {} live Tabby payment(s).", txns.len());
        }
        _ => {
            return Ok(Json(SyncGatewayResponse {
                provider: provider.clone(),
                synced_count: 0,
                balance_available: 0.0,
                balance_pending: 0.0,
                balance_currency: currency,
                message: format!("Add {provider} merchant credentials in .env to enable live transaction sync."),
            }));
        }
    }

    let synced_count = txns.len();
    let p_save = provider.clone();
    let cur_save = currency.clone();
    with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            for (ext_id, cname, cemail, cur, amt, st, method) in txns {
                sqlx::query(
                    "INSERT INTO crm.payment_transactions \
                     (tenant_id, provider, external_id, customer_name, customer_email, currency, amount, status, method, synced_at) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric(19,2), $8, $9, NOW()) \
                     ON CONFLICT (tenant_id, provider, external_id) DO UPDATE SET \
                        status = EXCLUDED.status, amount = EXCLUDED.amount, synced_at = NOW()",
                )
                .bind(tid).bind(&p_save).bind(&ext_id).bind(&cname).bind(&cemail)
                .bind(&cur).bind(amt).bind(&st).bind(&method)
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            }

            sqlx::query(
                "UPDATE crm.payment_gateways SET \
                    balance_available = $2::float8::numeric(19,2), \
                    balance_pending = $3::float8::numeric(19,2), \
                    balance_currency = $4, \
                    last_synced_at = NOW() \
                 WHERE provider = $1",
            )
            .bind(&p_save).bind(avail).bind(pending).bind(&cur_save)
            .execute(&mut **tx).await.map_err(map_sqlx_error)?;

            Ok(())
        })
    }).await?;

    Ok(Json(SyncGatewayResponse {
        provider,
        synced_count,
        balance_available: avail,
        balance_pending: pending,
        balance_currency: currency,
        message,
    }))
}

pub async fn list_transactions(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<PaymentTransactionDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx).await.map_err(map_sqlx_error)?;
            sqlx::query_as::<_, PaymentTransactionDto>(
                "SELECT id, provider, external_id, customer_name, customer_email, currency, \
                        amount::float8 AS amount, status, method, created_at_provider, synced_at \
                 FROM crm.payment_transactions ORDER BY synced_at DESC LIMIT 100",
            )
            .fetch_all(&mut **tx).await.map_err(map_sqlx_error)
        })
    }).await?;
    Ok(Json(rows))
}
