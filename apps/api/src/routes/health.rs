use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

use crate::config::{AUTH_ROLE, RUNTIME_ROLE};
use crate::db::{AppState, PoolHealth};

#[derive(Debug, Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub pools: HealthPools,
}

#[derive(Debug, Serialize)]
pub struct HealthPools {
    pub auth: PoolHealth,
    pub runtime: PoolHealth,
}

pub async fn get_health(State(state): State<AppState>) -> Response {
    let (auth, runtime) = tokio::join!(
        state.check_pool(&state.auth_pool, AUTH_ROLE),
        state.check_pool(&state.runtime_pool, RUNTIME_ROLE),
    );

    let all_ok = auth.status == "ok" && runtime.status == "ok";
    let status = if all_ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };

    let body = HealthResponse {
        status: if all_ok { "ok" } else { "degraded" },
        pools: HealthPools { auth, runtime },
    };

    (status, Json(body)).into_response()
}
