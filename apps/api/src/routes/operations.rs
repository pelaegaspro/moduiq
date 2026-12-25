use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_STATUSES: &[&str] = &["queued", "picking", "packed", "dispatched", "delivered"];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FulfillmentOrderDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub lead_id: Option<Uuid>,
    pub order_number: String,
    pub customer_name: String,
    pub warehouse_zone: String,
    pub shelf_bin: String,
    pub items_count: i32,
    pub order_value_aed: f64,
    pub status: String,
    pub tracking_code: String,
    pub vehicle_code: Option<String>,
    pub driver_name: Option<String>,
    pub route_name: Option<String>,
    pub eta_minutes: Option<i32>,
    pub speed_kmh: Option<i32>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateFulfillmentOrderRequest {
    pub lead_id: Option<Uuid>,
    pub customer_name: String,
    #[serde(default = "default_zone")]
    pub warehouse_zone: String,
    #[serde(default = "default_bin")]
    pub shelf_bin: String,
    #[serde(default = "default_items")]
    pub items_count: i32,
    #[serde(default)]
    pub order_value_aed: f64,
}

fn default_zone() -> String {
    "Fast-Pick A".to_string()
}
fn default_bin() -> String {
    "A-04".to_string()
}
fn default_items() -> i32 {
    1
}

#[derive(Debug, Deserialize)]
pub struct UpdateFulfillmentOrderRequest {
    pub status: Option<String>,
    pub warehouse_zone: Option<String>,
    pub shelf_bin: Option<String>,
    pub vehicle_code: Option<String>,
    pub driver_name: Option<String>,
    pub route_name: Option<String>,
    pub eta_minutes: Option<i32>,
    pub speed_kmh: Option<i32>,
}

const ORDER_COLS: &str = "\
    id, tenant_id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, \
    items_count, order_value_aed::float8 AS order_value_aed, status, tracking_code, \
    vehicle_code, driver_name, route_name, eta_minutes, speed_kmh, created_at, updated_at";

pub async fn list_orders(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<FulfillmentOrderDto>>, AppError> {
    let sql = format!(
        "SELECT {ORDER_COLS} FROM crm.fulfillment_orders \
         WHERE deleted_at IS NULL \
         ORDER BY created_at DESC LIMIT 100"
    );
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            sqlx::query_as::<_, FulfillmentOrderDto>(&sql)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(rows))
}

pub async fn create_order(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateFulfillmentOrderRequest>,
) -> Result<(StatusCode, Json<FulfillmentOrderDto>), AppError> {
    let customer = req.customer_name.trim().to_string();
    if customer.is_empty() {
        return Err(AppError::bad_request("Customer name is required."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;
    let ord_hex = Uuid::new_v4().simple().to_string();
    let trk_hex = Uuid::new_v4().simple().to_string();
    let order_no = format!("ORD-{}", &ord_hex[..8].to_uppercase());
    let tracking = format!("TRK-{}", &trk_hex[..10].to_uppercase());
    let sql = format!(
        "INSERT INTO crm.fulfillment_orders \
         (tenant_id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, \
          items_count, order_value_aed, status, tracking_code, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::float8::numeric(19,2), 'queued', $9, $10) \
         RETURNING {ORDER_COLS}"
    );

    let created = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, FulfillmentOrderDto>(&sql)
                .bind(tid)
                .bind(req.lead_id)
                .bind(&order_no)
                .bind(&customer)
                .bind(req.warehouse_zone.trim())
                .bind(req.shelf_bin.trim())
                .bind(req.items_count.max(1))
                .bind(req.order_value_aed.max(0.0))
                .bind(&tracking)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_order(
    State(state): State<AppState>,
    user: TenantUser,
    Path(order_id): Path<Uuid>,
    Json(req): Json<UpdateFulfillmentOrderRequest>,
) -> Result<Json<FulfillmentOrderDto>, AppError> {
    if let Some(ref st) = req.status {
        if !VALID_STATUSES.contains(&st.as_str()) {
            return Err(AppError::bad_request("Invalid fulfillment status."));
        }
    }

    let sql = format!(
        "UPDATE crm.fulfillment_orders SET \
            status = COALESCE($2, status), \
            warehouse_zone = COALESCE($3, warehouse_zone), \
            shelf_bin = COALESCE($4, shelf_bin), \
            vehicle_code = COALESCE($5, vehicle_code), \
            driver_name = COALESCE($6, driver_name), \
            route_name = COALESCE($7, route_name), \
            eta_minutes = COALESCE($8, eta_minutes), \
            speed_kmh = COALESCE($9, speed_kmh) \
         WHERE id = $1 AND deleted_at IS NULL \
         RETURNING {ORDER_COLS}"
    );

    let updated = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, FulfillmentOrderDto>(&sql)
                .bind(order_id)
                .bind(req.status)
                .bind(req.warehouse_zone)
                .bind(req.shelf_bin)
                .bind(req.vehicle_code)
                .bind(req.driver_name)
                .bind(req.route_name)
                .bind(req.eta_minutes)
                .bind(req.speed_kmh)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn seed_sample_operations(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<FulfillmentOrderDto>>, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let rows = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let existing: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM crm.fulfillment_orders WHERE deleted_at IS NULL",
            )
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            if existing == 0 {
                let samples = [
                    ("ORD-4021", "Al Noor Medical Group", "Fast-Pick A", "A-12", 4, 48500.0, "dispatched", "TRK-901244", Some("DXB-204"), Some("Tariq Al Mansoori"), Some("Sheikh Zayed Rd → DIFC"), Some(14), Some(54)),
                    ("ORD-4022", "Emirates Horizon Logistics", "Fast-Pick B", "B-04", 7, 32000.0, "picking", "TRK-901245", Some("DXB-107"), Some("Rashid Khan"), Some("Jebel Ali → Business Bay"), Some(28), Some(48)),
                    ("ORD-4023", "Velora Health Clinics", "Fast-Pick A", "A-07", 3, 27500.0, "packed", "TRK-901246", Some("AUH-312"), Some("Omar Haddad"), Some("Al Quoz → Dubai Marina"), Some(22), Some(0)),
                    ("ORD-4024", "Desert Oasis Hospitality", "Bulk Rack C", "C-19", 12, 64000.0, "queued", "TRK-901247", None, None, None, None, None),
                    ("ORD-4025", "Gulf Peak Trading", "Fast-Pick B", "B-11", 2, 19800.0, "delivered", "TRK-901248", Some("SHJ-418"), Some("Faisal Al Qasimi"), Some("Deira → Sharjah Corniche"), Some(0), Some(0)),
                ];
                for (no, cust, zone, bin, cnt, val, st, trk, veh, drv, rte, eta, spd) in samples {
                    sqlx::query(
                        "INSERT INTO crm.fulfillment_orders \
                         (tenant_id, order_number, customer_name, warehouse_zone, shelf_bin, items_count, \
                          order_value_aed, status, tracking_code, vehicle_code, driver_name, route_name, \
                          eta_minutes, speed_kmh, created_by) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric(19,2), $8, $9, $10, $11, $12, $13, $14, $15)",
                    )
                    .bind(tid)
                    .bind(no)
                    .bind(cust)
                    .bind(zone)
                    .bind(bin)
                    .bind(cnt)
                    .bind(val)
                    .bind(st)
                    .bind(trk)
                    .bind(veh)
                    .bind(drv)
                    .bind(rte)
                    .bind(eta)
                    .bind(spd)
                    .bind(uid)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                }
            }

            let sql = format!(
                "SELECT {ORDER_COLS} FROM crm.fulfillment_orders WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 100"
            );
            sqlx::query_as::<_, FulfillmentOrderDto>(&sql)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(rows))
}
