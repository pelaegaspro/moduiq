use std::net::SocketAddr;

use axum::http::HeaderValue;
use tower_http::cors::{Any, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

use moduiq_api::config::AppConfig;
use moduiq_api::db::AppState;
use moduiq_api::routes;

#[tokio::main]
async fn main() {
    // Load .env from current directory or monorepo root if invoked inside apps/api.
    if dotenvy::dotenv().is_err() {
        let _ = dotenvy::from_filename("../../.env");
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("moduiq_api=info,tower_http=info")),
        )
        .init();

    let config = match AppConfig::from_env() {
        Ok(cfg) => cfg,
        Err(err) => {
            tracing::error!(error = %err, "invalid configuration");
            std::process::exit(1);
        }
    };

    let bind_addr = config.bind_addr;
    let cors = match HeaderValue::from_str(&config.cors_allow_origin) {
        Ok(origin) => CorsLayer::new()
            .allow_origin(origin)
            .allow_methods(Any)
            .allow_headers(Any),
        Err(_) => {
            tracing::error!("invalid CORS_ALLOW_ORIGIN header value");
            std::process::exit(1);
        }
    };

    let state = match AppState::init(config).await {
        Ok(state) => state,
        Err(err) => {
            tracing::error!(error = %err, "database initialization failed");
            std::process::exit(1);
        }
    };

    tracing::info!(
        "verified dual pools: auth_pool=moduiq_auth, runtime_pool=moduiq_runtime"
    );

    let app = routes::build_router(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let listener = match tokio::net::TcpListener::bind(bind_addr).await {
        Ok(l) => l,
        Err(err) => {
            tracing::error!(error = %err, addr = %bind_addr, "failed to bind TCP listener");
            std::process::exit(1);
        }
    };

    tracing::info!(addr = %bind_addr, "moduiq-api listening");

    if let Err(err) = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    {
        tracing::error!(error = %err, "server error");
        std::process::exit(1);
    }
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("shutdown signal received");
}
