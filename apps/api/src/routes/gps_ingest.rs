use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

const VALID_PROVIDERS: &[&str] = &[
    "traccar",
    "samsara",
    "geotab",
    "wialon",
    "driver_pwa",
    "generic",
];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct GpsDeviceDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub vehicle_code: String,
    pub provider: String,
    pub device_imei: Option<String>,
    pub label: String,
    pub assigned_order_id: Option<Uuid>,
    pub last_lat: Option<f64>,
    pub last_lng: Option<f64>,
    pub last_speed_kmh: Option<i32>,
    pub last_heading: Option<i16>,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub is_active: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct RegisterGpsDeviceResponse {
    #[serde(flatten)]
    pub device: GpsDeviceDto,
    /// Returned ONLY once at creation time. Store it in Traccar / Samsara / Geotab / Wialon / Driver PWA.
    pub webhook_token: String,
    pub webhook_url_path: String,
    pub webhook_header: &'static str,
}

#[derive(Debug, Deserialize)]
pub struct RegisterGpsDeviceRequest {
    pub vehicle_code: String,
    #[serde(default = "default_provider")]
    pub provider: String,
    pub device_imei: Option<String>,
    #[serde(default)]
    pub label: String,
    pub assigned_order_id: Option<Uuid>,
}

fn default_provider() -> String {
    "generic".to_string()
}

#[derive(Debug, Deserialize)]
pub struct UpdateGpsDeviceRequest {
    pub vehicle_code: Option<String>,
    pub device_imei: Option<String>,
    pub label: Option<String>,
    pub assigned_order_id: Option<Uuid>,
    pub clear_assigned_order: Option<bool>,
    pub is_active: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct WebhookTokenQuery {
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct TraccarOsmAndQuery {
    pub token: Option<String>,
    pub id: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub speed: Option<f64>,
    pub bearing: Option<f64>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct IngestResultDto {
    pub device_id: Uuid,
    pub vehicle_code: String,
    pub order_id: Option<Uuid>,
    pub order_number: Option<String>,
    pub order_status: Option<String>,
}

#[derive(Debug)]
struct NormalizedPing {
    lat: f64,
    lng: f64,
    speed_kmh: i32,
    heading: Option<i16>,
    device_imei: Option<String>,
    source: &'static str,
}

const DEVICE_COLS: &str = "\
    id, tenant_id, vehicle_code, provider, device_imei, label, assigned_order_id, \
    last_lat, last_lng, last_speed_kmh, last_heading, last_seen_at, is_active, \
    created_at, updated_at";

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn generate_webhook_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(48);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    format!("miq_gps_{hex}")
}

fn extract_webhook_token(headers: &HeaderMap, query_token: Option<&str>) -> Option<String> {
    if let Some(auth) = headers.get("authorization").and_then(|v| v.to_str().ok()) {
        if let Some(tok) = auth.strip_prefix("Bearer ").or_else(|| auth.strip_prefix("bearer ")) {
            let trimmed = tok.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(hdr) = headers.get("x-gps-token").and_then(|v| v.to_str().ok()) {
        let trimmed = hdr.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    query_token
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn as_f64(v: Option<&Value>) -> Option<f64> {
    let val = v?;
    if let Some(n) = val.as_f64() {
        Some(n)
    } else if let Some(s) = val.as_str() {
        s.trim().parse::<f64>().ok()
    } else {
        None
    }
}

fn as_str(v: Option<&Value>) -> Option<String> {
    v.and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

/// Normalizes native webhook payloads from Traccar, Samsara, Geotab, Wialon, Driver PWA, or Generic JSON.
fn normalize_provider_payload(provider: &str, payload: &Value) -> Result<NormalizedPing, AppError> {
    match provider {
        "traccar" => {
            // Supports Traccar Event Forwarder JSON ({ device: { uniqueId }, position: { latitude, longitude, speed (knots), course } })
            // and flat OsmAnd-style JSON ({ id, lat, lon, speed, bearing }).
            let pos = payload.get("position").unwrap_or(payload);
            let dev = payload.get("device").unwrap_or(payload);
            let lat = as_f64(pos.get("latitude").or_else(|| pos.get("lat")))
                .ok_or_else(|| AppError::bad_request("Missing Traccar latitude."))?;
            let lng = as_f64(
                pos.get("longitude")
                    .or_else(|| pos.get("lon"))
                    .or_else(|| pos.get("lng")),
            )
            .ok_or_else(|| AppError::bad_request("Missing Traccar longitude."))?;
            // Traccar speed is in knots (1 knot = 1.852 km/h) when inside `position`.
            let raw_speed = as_f64(pos.get("speed")).unwrap_or(0.0);
            let speed_kmh = if payload.get("position").is_some() {
                (raw_speed * 1.852).round() as i32
            } else {
                raw_speed.round() as i32
            };
            let heading = as_f64(pos.get("course").or_else(|| pos.get("bearing")))
                .map(|h| h.round() as i16);
            let device_imei = as_str(dev.get("uniqueId").or_else(|| dev.get("id")));
            Ok(NormalizedPing {
                lat,
                lng,
                speed_kmh: speed_kmh.clamp(0, 300),
                heading: heading.map(|h| h.clamp(0, 360)),
                device_imei,
                source: "gps_webhook",
            })
        }
        "samsara" => {
            // Supports Samsara Vehicle Stats webhook ({ data: [{ id, location: { latitude, longitude, speedMilesPerHour, heading } }] })
            // and single-object payloads.
            let item = payload
                .get("data")
                .and_then(|d| d.as_array())
                .and_then(|arr| arr.first())
                .unwrap_or(payload);
            let loc = item.get("location").unwrap_or(item);
            let lat = as_f64(loc.get("latitude").or_else(|| loc.get("lat")))
                .ok_or_else(|| AppError::bad_request("Missing Samsara latitude."))?;
            let lng = as_f64(loc.get("longitude").or_else(|| loc.get("lng")))
                .ok_or_else(|| AppError::bad_request("Missing Samsara longitude."))?;
            let speed_kmh = if let Some(mph) = as_f64(loc.get("speedMilesPerHour")) {
                (mph * 1.60934).round() as i32
            } else {
                as_f64(loc.get("speed_kmh").or_else(|| loc.get("speed")))
                    .unwrap_or(0.0)
                    .round() as i32
            };
            let heading = as_f64(loc.get("heading").or_else(|| loc.get("bearing")))
                .map(|h| h.round() as i16);
            let device_imei = as_str(item.get("vehicleId").or_else(|| item.get("id")));
            Ok(NormalizedPing {
                lat,
                lng,
                speed_kmh: speed_kmh.clamp(0, 300),
                heading: heading.map(|h| h.clamp(0, 360)),
                device_imei,
                source: "gps_webhook",
            })
        }
        "geotab" => {
            let lat = as_f64(payload.get("latitude").or_else(|| payload.get("lat")))
                .ok_or_else(|| AppError::bad_request("Missing Geotab latitude."))?;
            let lng = as_f64(payload.get("longitude").or_else(|| payload.get("lng")))
                .ok_or_else(|| AppError::bad_request("Missing Geotab longitude."))?;
            let speed_kmh = as_f64(payload.get("speed").or_else(|| payload.get("speed_kmh")))
                .unwrap_or(0.0)
                .round() as i32;
            let heading = as_f64(payload.get("bearing").or_else(|| payload.get("heading")))
                .map(|h| h.round() as i16);
            let device_imei = as_str(payload.get("deviceId").or_else(|| payload.get("serialNumber")));
            Ok(NormalizedPing {
                lat,
                lng,
                speed_kmh: speed_kmh.clamp(0, 300),
                heading: heading.map(|h| h.clamp(0, 360)),
                device_imei,
                source: "gps_webhook",
            })
        }
        "wialon" => {
            // Supports Wialon Re-translator / Notification JSON ({ imei, pos: { y: lat, x: lng, s: speed, c: course } })
            let pos = payload.get("pos").unwrap_or(payload);
            let lat = as_f64(pos.get("y").or_else(|| pos.get("lat")))
                .ok_or_else(|| AppError::bad_request("Missing Wialon latitude (pos.y)."))?;
            let lng = as_f64(pos.get("x").or_else(|| pos.get("lng")))
                .ok_or_else(|| AppError::bad_request("Missing Wialon longitude (pos.x)."))?;
            let speed_kmh = as_f64(pos.get("s").or_else(|| pos.get("speed")))
                .unwrap_or(0.0)
                .round() as i32;
            let heading = as_f64(pos.get("c").or_else(|| pos.get("heading")))
                .map(|h| h.round() as i16);
            let device_imei = as_str(payload.get("imei").or_else(|| payload.get("unit_id")));
            Ok(NormalizedPing {
                lat,
                lng,
                speed_kmh: speed_kmh.clamp(0, 300),
                heading: heading.map(|h| h.clamp(0, 360)),
                device_imei,
                source: "gps_webhook",
            })
        }
        "driver_pwa" | "generic" => {
            let lat = as_f64(payload.get("lat").or_else(|| payload.get("latitude")))
                .ok_or_else(|| AppError::bad_request("Missing lat coordinate."))?;
            let lng = as_f64(
                payload
                    .get("lng")
                    .or_else(|| payload.get("lon"))
                    .or_else(|| payload.get("longitude")),
            )
            .ok_or_else(|| AppError::bad_request("Missing lng coordinate."))?;
            let speed_kmh = as_f64(payload.get("speed_kmh").or_else(|| payload.get("speed")))
                .unwrap_or(0.0)
                .round() as i32;
            let heading = as_f64(payload.get("heading").or_else(|| payload.get("bearing")))
                .map(|h| h.round() as i16);
            let device_imei = as_str(payload.get("device_imei").or_else(|| payload.get("imei")));
            Ok(NormalizedPing {
                lat,
                lng,
                speed_kmh: speed_kmh.clamp(0, 300),
                heading: heading.map(|h| h.clamp(0, 360)),
                device_imei,
                source: if provider == "driver_pwa" {
                    "driver_pwa"
                } else {
                    "gps_webhook"
                },
            })
        }
        _ => Err(AppError::bad_request(
            "Unsupported GPS provider. Use: traccar, samsara, geotab, wialon, driver_pwa, or generic.",
        )),
    }
}

pub async fn list_devices(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<GpsDeviceDto>>, AppError> {
    let sql = format!(
        "SELECT {DEVICE_COLS} FROM crm.gps_devices ORDER BY created_at DESC LIMIT 200"
    );
    let rows = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            sqlx::query_as::<_, GpsDeviceDto>(&sql)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    Ok(Json(rows))
}

pub async fn register_device(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<RegisterGpsDeviceRequest>,
) -> Result<(StatusCode, Json<RegisterGpsDeviceResponse>), AppError> {
    let vehicle = req.vehicle_code.trim().to_string();
    if vehicle.is_empty() || vehicle.len() > 40 {
        return Err(AppError::bad_request("vehicle_code must be 1–40 characters."));
    }
    let provider = req.provider.trim().to_lowercase();
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return Err(AppError::bad_request("Invalid GPS provider."));
    }

    let raw_token = generate_webhook_token();
    let secret_hash = sha256_hex(&raw_token);
    let tid = user.tenant_id;
    let uid = user.user_id;
    let imei = req.device_imei.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let label = req.label.trim().to_string();
    let sql = format!(
        "INSERT INTO crm.gps_devices \
         (tenant_id, vehicle_code, provider, device_imei, label, webhook_secret_hash, assigned_order_id, created_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) \
         RETURNING {DEVICE_COLS}"
    );

    let device = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, GpsDeviceDto>(&sql)
                .bind(tid)
                .bind(&vehicle)
                .bind(&provider)
                .bind(imei)
                .bind(&label)
                .bind(&secret_hash)
                .bind(req.assigned_order_id)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    let webhook_url_path = format!("/webhooks/gps/{}", device.provider);
    Ok((
        StatusCode::CREATED,
        Json(RegisterGpsDeviceResponse {
            device,
            webhook_token: raw_token,
            webhook_url_path,
            webhook_header: "Authorization: Bearer <webhook_token> (or X-GPS-Token)",
        }),
    ))
}

pub async fn update_device(
    State(state): State<AppState>,
    user: TenantUser,
    Path(device_id): Path<Uuid>,
    Json(req): Json<UpdateGpsDeviceRequest>,
) -> Result<Json<GpsDeviceDto>, AppError> {
    let clear_order = req.clear_assigned_order.unwrap_or(false);
    let sql = format!(
        "UPDATE crm.gps_devices SET \
            vehicle_code = COALESCE($2, vehicle_code), \
            device_imei = COALESCE($3, device_imei), \
            label = COALESCE($4, label), \
            assigned_order_id = CASE WHEN $5 THEN NULL ELSE COALESCE($6, assigned_order_id) END, \
            is_active = COALESCE($7, is_active) \
         WHERE id = $1 \
         RETURNING {DEVICE_COLS}"
    );

    let updated = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query_as::<_, GpsDeviceDto>(&sql)
                .bind(device_id)
                .bind(req.vehicle_code.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
                .bind(req.device_imei.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
                .bind(req.label)
                .bind(clear_order)
                .bind(req.assigned_order_id)
                .bind(req.is_active)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?
                .ok_or_else(AppError::not_found)
        })
    })
    .await?;

    Ok(Json(updated))
}

pub async fn delete_device(
    State(state): State<AppState>,
    user: TenantUser,
    Path(device_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let deleted = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("DELETE FROM crm.gps_devices WHERE id = $1")
                .bind(device_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)
        })
    })
    .await?;

    if deleted.rows_affected() == 0 {
        return Err(AppError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Public server-to-server GPS provider webhook endpoint: `POST /webhooks/gps/{provider}`.
/// Authenticated by the per-device `miq_gps_...` bearer token (stored only as SHA-256 hash).
pub async fn ingest_provider_webhook(
    State(state): State<AppState>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    Query(query): Query<WebhookTokenQuery>,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, AppError> {
    let provider = provider.trim().to_lowercase();
    let token = extract_webhook_token(&headers, query.token.as_deref())
        .ok_or_else(AppError::unauthorized)?;
    let ping = normalize_provider_payload(&provider, &payload)?;
    if !(-90.0..=90.0).contains(&ping.lat) || !(-180.0..=180.0).contains(&ping.lng) {
        return Err(AppError::bad_request("Coordinates out of valid range."));
    }

    let secret_hash = sha256_hex(&token);
    let result = sqlx::query_as::<_, IngestResultDto>(
        "SELECT device_id, vehicle_code, order_id, order_number, order_status \
         FROM security.ingest_gps_ping_by_secret($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(&secret_hash)
    .bind(ping.lat)
    .bind(ping.lng)
    .bind(ping.speed_kmh)
    .bind(ping.heading)
    .bind(ping.source)
    .bind(ping.device_imei)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?
    .ok_or_else(AppError::unauthorized)?;

    Ok(Json(json!({
        "ok": true,
        "provider": provider,
        "device_id": result.device_id,
        "vehicle_code": result.vehicle_code,
        "order_id": result.order_id,
        "order_number": result.order_number,
        "order_status": result.order_status,
        "lat": ping.lat,
        "lng": ping.lng,
        "speed_kmh": ping.speed_kmh,
        "heading": ping.heading,
    })))
}

/// Explicit POST handler for `/webhooks/gps/traccar`.
pub async fn ingest_traccar_post(
    state: State<AppState>,
    headers: HeaderMap,
    query: Query<WebhookTokenQuery>,
    payload: Json<Value>,
) -> Result<Json<Value>, AppError> {
    ingest_provider_webhook(state, Path("traccar".to_string()), headers, query, payload).await
}

/// Traccar OsmAnd GET protocol receiver: `GET /webhooks/gps/traccar?token=...&id=...&lat=...&lon=...&speed=...&bearing=...`
pub async fn ingest_traccar_osmand_get(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<TraccarOsmAndQuery>,
) -> Result<Json<Value>, AppError> {
    let token = extract_webhook_token(&headers, q.token.as_deref())
        .ok_or_else(AppError::unauthorized)?;
    let lat = q.lat.ok_or_else(|| AppError::bad_request("Missing lat query parameter."))?;
    let lng = q.lon.ok_or_else(|| AppError::bad_request("Missing lon query parameter."))?;
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lng) {
        return Err(AppError::bad_request("Coordinates out of valid range."));
    }
    let speed_kmh = q.speed.unwrap_or(0.0).round() as i32;
    let heading = q.bearing.map(|h| h.round() as i16);
    let secret_hash = sha256_hex(&token);

    let result = sqlx::query_as::<_, IngestResultDto>(
        "SELECT device_id, vehicle_code, order_id, order_number, order_status \
         FROM security.ingest_gps_ping_by_secret($1, $2, $3, $4, $5, 'gps_webhook', $6)",
    )
    .bind(&secret_hash)
    .bind(lat)
    .bind(lng)
    .bind(speed_kmh.clamp(0, 300))
    .bind(heading.map(|h| h.clamp(0, 360)))
    .bind(q.id.as_deref().map(str::trim).filter(|s| !s.is_empty()))
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?
    .ok_or_else(AppError::unauthorized)?;

    Ok(Json(json!({
        "ok": true,
        "provider": "traccar",
        "device_id": result.device_id,
        "vehicle_code": result.vehicle_code,
        "order_id": result.order_id,
        "order_number": result.order_number,
        "order_status": result.order_status,
        "lat": lat,
        "lng": lng,
        "speed_kmh": speed_kmh.clamp(0, 300),
        "heading": heading.map(|h| h.clamp(0, 360)),
    })))
}
