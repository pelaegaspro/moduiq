use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_STATUSES: &[&str] = &["queued", "picking", "packed", "dispatched", "delivered"];
const VALID_SOURCES: &[&str] = &["gps_webhook", "simulator", "driver_pwa", "manual"];
const VALID_VEHICLE_TYPES: &[&str] = &["car", "van", "truck", "bike", "arrow"];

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
    pub vehicle_type: String,
    pub driver_name: Option<String>,
    pub route_name: Option<String>,
    pub eta_minutes: Option<i32>,
    pub speed_kmh: Option<i32>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub heading: Option<i16>,
    pub stops_away: Option<i32>,
    pub public_tracking_token: Option<String>,
    pub last_ping_at: Option<DateTime<Utc>>,
    pub proof_of_delivery_note: Option<String>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct FleetPingDto {
    pub id: Uuid,
    pub order_id: Uuid,
    pub vehicle_code: Option<String>,
    pub lat: f64,
    pub lng: f64,
    pub speed_kmh: i32,
    pub heading: Option<i16>,
    pub source: String,
    pub recorded_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PublicTrackingDto {
    pub order_number: String,
    pub status: String,
    pub vehicle_code: Option<String>,
    pub vehicle_type: String,
    pub driver_name: Option<String>,
    pub route_name: Option<String>,
    pub eta_minutes: Option<i32>,
    pub speed_kmh: Option<i32>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub heading: Option<i16>,
    pub stops_away: Option<i32>,
    pub last_ping_at: Option<DateTime<Utc>>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub proof_of_delivery_note: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub pings: Value,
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
    #[serde(default = "default_vehicle_type")]
    pub vehicle_type: String,
}

fn default_vehicle_type() -> String {
    "truck".to_string()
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
    pub vehicle_type: Option<String>,
    pub driver_name: Option<String>,
    pub route_name: Option<String>,
    pub eta_minutes: Option<i32>,
    pub speed_kmh: Option<i32>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub heading: Option<i16>,
    pub stops_away: Option<i32>,
    pub proof_of_delivery_note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct IngestTelemetryRequest {
    pub lat: f64,
    pub lng: f64,
    #[serde(default)]
    pub speed_kmh: i32,
    pub heading: Option<i16>,
    pub eta_minutes: Option<i32>,
    pub stops_away: Option<i32>,
    pub source: Option<String>,
}

const ORDER_COLS: &str = "\
    id, tenant_id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, \
    items_count, order_value_aed::float8 AS order_value_aed, status, tracking_code, \
    vehicle_code, vehicle_type, driver_name, route_name, eta_minutes, speed_kmh, \
    lat, lng, heading, stops_away, public_tracking_token, last_ping_at, \
    proof_of_delivery_note, delivered_at, created_at, updated_at";

fn corridor_for_vehicle(code: &str) -> &'static [(f64, f64)] {
    match code {
        "DXB-107" => &[
            (24.9850, 55.0680),
            (25.0210, 55.0980),
            (25.0580, 55.1280),
            (25.0920, 55.1620),
            (25.1240, 55.1980),
            (25.1560, 55.2320),
            (25.1850, 55.2650),
        ],
        "AUH-312" => &[
            (25.1350, 55.2250),
            (25.1180, 55.2020),
            (25.1020, 55.1800),
            (25.0880, 55.1580),
            (25.0780, 55.1380),
        ],
        "SHJ-418" => &[
            (25.2680, 55.3180),
            (25.2840, 55.3380),
            (25.2980, 55.3550),
            (25.3160, 55.3720),
            (25.3310, 55.3880),
        ],
        _ => &[
            (25.0650, 55.1250),
            (25.0980, 55.1640),
            (25.1280, 55.2020),
            (25.1580, 55.2360),
            (25.1810, 55.2580),
            (25.1980, 55.2710),
            (25.2122, 55.2808),
        ],
    }
}

fn compute_heading(lat1: f64, lng1: f64, lat2: f64, lng2: f64) -> i16 {
    let dlng = (lng2 - lng1).to_radians();
    let r1 = lat1.to_radians();
    let r2 = lat2.to_radians();
    let y = dlng.sin() * r2.cos();
    let x = r1.cos() * r2.sin() - r1.sin() * r2.cos() * dlng.cos();
    let deg = y.atan2(x).to_degrees();
    ((deg + 360.0) % 360.0).round() as i16
}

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

pub async fn list_order_pings(
    State(state): State<AppState>,
    user: TenantUser,
    Path(order_id): Path<Uuid>,
) -> Result<Json<Vec<FleetPingDto>>, AppError> {
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            let mut pings = sqlx::query_as::<_, FleetPingDto>(
                "SELECT id, order_id, vehicle_code, lat, lng, speed_kmh, heading, source, recorded_at \
                 FROM crm.fleet_pings \
                 WHERE order_id = $1 \
                 ORDER BY recorded_at DESC LIMIT 40",
            )
            .bind(order_id)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            pings.reverse();
            Ok(pings)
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
    let vehicle_type = req.vehicle_type.trim().to_lowercase();
    if !VALID_VEHICLE_TYPES.contains(&vehicle_type.as_str()) {
        return Err(AppError::bad_request("Invalid vehicle type."));
    }
    let tid = user.tenant_id;
    let uid = user.user_id;
    let ord_hex = Uuid::new_v4().simple().to_string();
    let trk_hex = Uuid::new_v4().simple().to_string();
    let pub_token = Uuid::new_v4().simple().to_string();
    let order_no = format!("ORD-{}", &ord_hex[..8].to_uppercase());
    let tracking = format!("TRK-{}", &trk_hex[..10].to_uppercase());
    let sql = format!(
        "INSERT INTO crm.fulfillment_orders \
         (tenant_id, lead_id, order_number, customer_name, warehouse_zone, shelf_bin, \
          items_count, order_value_aed, status, tracking_code, public_tracking_token, vehicle_type, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::float8::numeric(19,2), 'queued', $9, $10, $11, $12) \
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
                .bind(&pub_token)
                .bind(&vehicle_type)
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

    if let Some(ref vt) = req.vehicle_type {
        if !VALID_VEHICLE_TYPES.contains(&vt.as_str()) {
            return Err(AppError::bad_request("Invalid vehicle type."));
        }
    }

    let is_delivered = req.status.as_deref() == Some("delivered");
    let sql = format!(
        "UPDATE crm.fulfillment_orders SET \
            status = COALESCE($2, status), \
            warehouse_zone = COALESCE($3, warehouse_zone), \
            shelf_bin = COALESCE($4, shelf_bin), \
            vehicle_code = COALESCE($5, vehicle_code), \
            vehicle_type = COALESCE($16, vehicle_type), \
            driver_name = COALESCE($6, driver_name), \
            route_name = COALESCE($7, route_name), \
            eta_minutes = COALESCE($8, eta_minutes), \
            speed_kmh = COALESCE($9, speed_kmh), \
            lat = COALESCE($10, lat), \
            lng = COALESCE($11, lng), \
            heading = COALESCE($12, heading), \
            stops_away = COALESCE($13, stops_away), \
            proof_of_delivery_note = COALESCE($14, proof_of_delivery_note), \
            delivered_at = CASE WHEN $15 THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END \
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
                .bind(req.lat)
                .bind(req.lng)
                .bind(req.heading)
                .bind(req.stops_away)
                .bind(req.proof_of_delivery_note)
                .bind(is_delivered)
                .bind(req.vehicle_type)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn ingest_telemetry(
    State(state): State<AppState>,
    user: TenantUser,
    Path(order_id): Path<Uuid>,
    Json(req): Json<IngestTelemetryRequest>,
) -> Result<Json<FulfillmentOrderDto>, AppError> {
    if !(-90.0..=90.0).contains(&req.lat) || !(-180.0..=180.0).contains(&req.lng) {
        return Err(AppError::bad_request("Coordinates out of valid lat/lng range."));
    }
    let source = req.source.unwrap_or_else(|| "gps_webhook".to_string());
    if !VALID_SOURCES.contains(&source.as_str()) {
        return Err(AppError::bad_request("Invalid telemetry source."));
    }
    let speed = req.speed_kmh.clamp(0, 300);
    let heading = req.heading.map(|h| h.clamp(0, 360));
    let tid = user.tenant_id;

    let sql = format!(
        "UPDATE crm.fulfillment_orders SET \
            lat = $2, \
            lng = $3, \
            speed_kmh = $4, \
            heading = COALESCE($5, heading), \
            eta_minutes = COALESCE($6, eta_minutes), \
            stops_away = COALESCE($7, stops_away), \
            last_ping_at = NOW(), \
            status = CASE WHEN status IN ('queued', 'picking', 'packed') THEN 'dispatched' ELSE status END \
         WHERE id = $1 AND deleted_at IS NULL \
         RETURNING {ORDER_COLS}"
    );

    let updated = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let order = sqlx::query_as::<_, FulfillmentOrderDto>(&sql)
                .bind(order_id)
                .bind(req.lat)
                .bind(req.lng)
                .bind(speed)
                .bind(heading)
                .bind(req.eta_minutes.map(|e| e.max(0)))
                .bind(req.stops_away.map(|s| s.max(0)))
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)?;

            sqlx::query(
                "INSERT INTO crm.fleet_pings (tenant_id, order_id, vehicle_code, lat, lng, speed_kmh, heading, source) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            )
            .bind(tid)
            .bind(order.id)
            .bind(&order.vehicle_code)
            .bind(req.lat)
            .bind(req.lng)
            .bind(speed)
            .bind(heading)
            .bind(&source)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(order)
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn simulate_step(
    State(state): State<AppState>,
    user: TenantUser,
    Path(order_id): Path<Uuid>,
) -> Result<Json<FulfillmentOrderDto>, AppError> {
    let tid = user.tenant_id;
    let fetch_sql = format!(
        "SELECT {ORDER_COLS} FROM crm.fulfillment_orders WHERE id = $1 AND deleted_at IS NULL"
    );
    let update_sql = format!(
        "UPDATE crm.fulfillment_orders SET \
            lat = $2, lng = $3, heading = $4, speed_kmh = $5, eta_minutes = $6, stops_away = $7, \
            status = $8, last_ping_at = NOW(), \
            delivered_at = CASE WHEN $8 = 'delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END, \
            proof_of_delivery_note = CASE WHEN $8 = 'delivered' AND proof_of_delivery_note IS NULL THEN 'Handed directly to reception' ELSE proof_of_delivery_note END \
         WHERE id = $1 AND deleted_at IS NULL \
         RETURNING {ORDER_COLS}"
    );

    let updated = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let current = sqlx::query_as::<_, FulfillmentOrderDto>(&fetch_sql)
                .bind(order_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)?;

            let veh = current.vehicle_code.as_deref().unwrap_or("DXB-204");
            let route = corridor_for_vehicle(veh);

            // Find closest waypoint and move to next (or loop back to start if already delivered).
            let (cur_lat, cur_lng) = match (current.lat, current.lng) {
                (Some(la), Some(ln)) => (la, ln),
                _ => route[0],
            };

            let mut closest_idx = 0usize;
            let mut best_dist = f64::MAX;
            for (i, &(la, ln)) in route.iter().enumerate() {
                let d = (la - cur_lat).powi(2) + (ln - cur_lng).powi(2);
                if d < best_dist {
                    best_dist = d;
                    closest_idx = i;
                }
            }

            let next_idx = if current.status == "delivered" || closest_idx + 1 >= route.len() {
                if current.status == "delivered" {
                    0
                } else {
                    route.len() - 1
                }
            } else {
                closest_idx + 1
            };

            let (next_lat, next_lng) = route[next_idx];
            let heading = compute_heading(cur_lat, cur_lng, next_lat, next_lng);
            let remaining = (route.len() - 1).saturating_sub(next_idx) as i32;
            let (new_status, speed, eta) = if remaining == 0 {
                ("delivered", 0, 0)
            } else {
                ("dispatched", 48 + ((next_idx as i32 * 7) % 18), remaining * 4)
            };

            let order = sqlx::query_as::<_, FulfillmentOrderDto>(&update_sql)
                .bind(order_id)
                .bind(next_lat)
                .bind(next_lng)
                .bind(heading)
                .bind(speed)
                .bind(eta)
                .bind(remaining)
                .bind(new_status)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query(
                "INSERT INTO crm.fleet_pings (tenant_id, order_id, vehicle_code, lat, lng, speed_kmh, heading, source) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'simulator')",
            )
            .bind(tid)
            .bind(order.id)
            .bind(&order.vehicle_code)
            .bind(next_lat)
            .bind(next_lng)
            .bind(speed)
            .bind(heading)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            Ok(order)
        })
    })
    .await?;

    Ok(Json(updated))
}

/// Public unauthenticated customer tracking endpoint (`/track/{token}`).
/// Calls `security.get_public_tracking_order($1)` which exposes zero tenant or financial data.
pub async fn get_public_tracking(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Json<PublicTrackingDto>, AppError> {
    let clean = token.trim().to_string();
    if clean.len() < 16 || clean.len() > 80 {
        return Err(AppError::not_found());
    }

    let row = sqlx::query_as::<_, PublicTrackingDto>(
        "SELECT order_number, status, vehicle_code, vehicle_type, driver_name, route_name, \
                eta_minutes, speed_kmh, lat, lng, heading, stops_away, \
                last_ping_at, delivered_at, proof_of_delivery_note, \
                created_at, updated_at, pings \
         FROM security.get_public_tracking_order($1)",
    )
    .bind(&clean)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?
    .ok_or_else(AppError::not_found)?;

    Ok(Json(row))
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
                    ("ORD-4021", "Al Noor Medical Group", "Fast-Pick A", "A-12", 4, 48500.0, "dispatched", "TRK-901244", Some("DXB-204"), Some("Tariq Al Mansoori"), Some("Sheikh Zayed Rd → DIFC"), Some(12), Some(54), Some(25.1580), Some(55.2360), Some(44i16), Some(3)),
                    ("ORD-4022", "Emirates Horizon Logistics", "Fast-Pick B", "B-04", 7, 32000.0, "picking", "TRK-901245", Some("DXB-107"), Some("Rashid Khan"), Some("Jebel Ali → Business Bay"), Some(24), Some(48), Some(25.0920), Some(55.1620), Some(46i16), Some(5)),
                    ("ORD-4023", "Velora Health Clinics", "Fast-Pick A", "A-07", 3, 27500.0, "packed", "TRK-901246", Some("AUH-312"), Some("Omar Haddad"), Some("Al Quoz → Dubai Marina"), Some(18), Some(0), Some(25.1180), Some(55.2020), Some(225i16), Some(4)),
                    ("ORD-4024", "Desert Oasis Hospitality", "Bulk Rack C", "C-19", 12, 64000.0, "queued", "TRK-901247", None, None, None, None, None, None, None, None, None),
                    ("ORD-4025", "Gulf Peak Trading", "Fast-Pick B", "B-11", 2, 19800.0, "delivered", "TRK-901248", Some("SHJ-418"), Some("Faisal Al Qasimi"), Some("Deira → Sharjah Corniche"), Some(0), Some(0), Some(25.3310), Some(55.3880), Some(40i16), Some(0)),
                ];
                for (no, cust, zone, bin, cnt, val, st, trk, veh, drv, rte, eta, spd, lat, lng, hdg, stops) in samples {
                    let pub_token = Uuid::new_v4().simple().to_string();
                    sqlx::query(
                        "INSERT INTO crm.fulfillment_orders \
                         (tenant_id, order_number, customer_name, warehouse_zone, shelf_bin, items_count, \
                          order_value_aed, status, tracking_code, public_tracking_token, vehicle_code, \
                          driver_name, route_name, eta_minutes, speed_kmh, lat, lng, heading, stops_away, \
                          last_ping_at, delivered_at, proof_of_delivery_note, created_by) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric(19,2), $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NOW(), CASE WHEN $8 = 'delivered' THEN NOW() ELSE NULL END, CASE WHEN $8 = 'delivered' THEN 'Signed at front desk' ELSE NULL END, $20)",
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
                    .bind(&pub_token)
                    .bind(veh)
                    .bind(drv)
                    .bind(rte)
                    .bind(eta)
                    .bind(spd)
                    .bind(lat)
                    .bind(lng)
                    .bind(hdg)
                    .bind(stops)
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
