use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, Form, Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;
use crate::routes::mcp::ALLOWED_MCP_SCOPES;
use crate::security::{generate_opaque_token, hash_opaque_token};

pub const OAUTH_ACCESS_TTL_SECONDS: i64 = 3600;
pub const OAUTH_REFRESH_TTL_DAYS: i32 = 30;
pub const OAUTH_CODE_TTL_SECONDS: i32 = 600;

const RATE_WINDOW: Duration = Duration::from_secs(60);
const MAX_TRACKED_IPS: usize = 10_000;

/// Simple in-memory per-IP rate limiters for the public OAuth endpoints.
/// Fails closed: a poisoned lock, a full IP table, or an exhausted bucket rejects the request.
pub struct OAuthRateLimiter {
    register: Window,
    token: Window,
    revoke: Window,
}

impl OAuthRateLimiter {
    pub fn new(register_per_min: usize, token_per_min: usize, revoke_per_min: usize) -> Self {
        Self {
            register: Window::new(register_per_min),
            token: Window::new(token_per_min),
            revoke: Window::new(revoke_per_min),
        }
    }

    pub fn default_limits() -> Self {
        Self::new(20, 120, 120)
    }

    pub fn allow_register(&self, ip: IpAddr) -> bool {
        self.register.allow(ip, Instant::now())
    }

    pub fn allow_token(&self, ip: IpAddr) -> bool {
        self.token.allow(ip, Instant::now())
    }

    pub fn allow_revoke(&self, ip: IpAddr) -> bool {
        self.revoke.allow(ip, Instant::now())
    }
}

struct Window {
    limit: usize,
    hits: Mutex<HashMap<IpAddr, VecDeque<Instant>>>,
}

impl Window {
    fn new(limit: usize) -> Self {
        Self {
            limit,
            hits: Mutex::new(HashMap::new()),
        }
    }

    fn allow(&self, ip: IpAddr, now: Instant) -> bool {
        let Ok(mut map) = self.hits.lock() else {
            tracing::error!("OAuth rate limiter lock is poisoned; rejecting request");
            return false;
        };
        if !map.contains_key(&ip) && map.len() >= MAX_TRACKED_IPS {
            map.retain(|_, q| {
                q.back()
                    .is_some_and(|t| now.saturating_duration_since(*t) < RATE_WINDOW)
            });
            if map.len() >= MAX_TRACKED_IPS {
                return false;
            }
        }
        let queue = map.entry(ip).or_default();
        while let Some(&oldest) = queue.front() {
            if now.saturating_duration_since(oldest) >= RATE_WINDOW {
                queue.pop_front();
            } else {
                break;
            }
        }
        if queue.len() >= self.limit {
            return false;
        }
        queue.push_back(now);
        true
    }
}

/// Peer IP address of the TCP connection, or the unspecified address when
/// no connection info exists (unit tests, direct router calls).
/// When `TRUSTED_PROXY_HOPS` is set, read the client IP from `X-Forwarded-For`.
pub struct ClientIp(pub IpAddr);

impl axum::extract::FromRequestParts<AppState> for ClientIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut axum::http::request::Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|info| info.0.ip())
            .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        let forwarded = parts
            .headers
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok());
        Ok(ClientIp(resolve_client_ip(
            peer,
            forwarded,
            state.config.trusted_proxy_hops,
        )))
    }
}

fn resolve_client_ip(peer: IpAddr, forwarded: Option<&str>, trusted_proxy_hops: usize) -> IpAddr {
    if trusted_proxy_hops == 0 {
        return peer;
    }
    let Some(forwarded) = forwarded else {
        return peer;
    };
    let entries: Vec<&str> = forwarded
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .collect();
    if entries.len() < trusted_proxy_hops {
        return peer;
    }
    let index = entries.len() - trusted_proxy_hops;
    entries[index].parse::<IpAddr>().unwrap_or(peer)
}

fn rate_limited() -> Response {
    let mut resp = oauth_error(
        StatusCode::TOO_MANY_REQUESTS,
        "too_many_requests",
        "Too many requests. Try again later.",
    );
    resp.headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
    resp
}

fn no_store_json(status: StatusCode, body: Value) -> Response {
    (
        status,
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::PRAGMA, "no-cache"),
        ],
        Json(body),
    )
        .into_response()
}

fn oauth_error(status: StatusCode, error: &str, description: &str) -> Response {
    no_store_json(
        status,
        json!({ "error": error, "error_description": description }),
    )
}

/// RFC 8414 OAuth 2.1 Authorization Server Metadata for MCP client discovery.
pub async fn authorization_server_metadata(State(state): State<AppState>) -> Json<Value> {
    let issuer = state.config.oauth_issuer.trim_end_matches('/');
    let web = state.config.cors_allow_origin.trim_end_matches('/');
    Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{web}/mcp/authorize"),
        "token_endpoint": format!("{issuer}/oauth/token"),
        "registration_endpoint": format!("{issuer}/oauth/register"),
        "revocation_endpoint": format!("{issuer}/oauth/revoke"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "token_endpoint_auth_methods_supported": ["none"],
        "revocation_endpoint_auth_methods_supported": ["none"],
        "code_challenge_methods_supported": ["S256"],
        "scopes_supported": ALLOWED_MCP_SCOPES
    }))
}

#[derive(Debug, Deserialize)]
pub struct RegisterClientRequest {
    pub client_name: Option<String>,
    pub redirect_uris: Vec<String>,
    #[serde(default)]
    pub token_endpoint_auth_method: Option<String>,
    #[serde(default)]
    pub grant_types: Option<Vec<String>>,
    #[serde(default)]
    pub response_types: Option<Vec<String>>,
}

fn validate_redirect_uri(raw: &str) -> bool {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.len() > 512
        || raw.contains('#')
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return false;
    }
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return false;
    }
    match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" => matches!(url.host_str(), Some("localhost") | Some("127.0.0.1")),
        _ => false,
    }
}

/// RFC 7591 Dynamic Client Registration (public PKCE clients only).
pub async fn register_client(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<RegisterClientRequest>,
) -> Response {
    if !state.oauth_rate_limiter.allow_register(client.0) {
        return rate_limited();
    }
    if let Some(ref method) = req.token_endpoint_auth_method {
        if method != "none" {
            return oauth_error(
                StatusCode::BAD_REQUEST,
                "invalid_client_metadata",
                "Only public clients (token_endpoint_auth_method = none) are supported.",
            );
        }
    }
    if let Some(ref grants) = req.grant_types {
        if grants
            .iter()
            .any(|g| g != "authorization_code" && g != "refresh_token")
        {
            return oauth_error(
                StatusCode::BAD_REQUEST,
                "invalid_client_metadata",
                "Only authorization_code and refresh_token grants are supported.",
            );
        }
    }
    if let Some(ref rts) = req.response_types {
        if rts.iter().any(|r| r != "code") {
            return oauth_error(
                StatusCode::BAD_REQUEST,
                "invalid_client_metadata",
                "Only response_type = code is supported.",
            );
        }
    }

    let client_name = req
        .client_name
        .unwrap_or_else(|| "MCP Client".to_string())
        .trim()
        .to_string();
    if client_name.is_empty() || client_name.chars().count() > 120 {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_client_metadata",
            "client_name must be 1..=120 characters.",
        );
    }
    if req.redirect_uris.is_empty() || req.redirect_uris.len() > 10 {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_redirect_uri",
            "Provide between 1 and 10 redirect URIs.",
        );
    }
    let mut redirect_uris: Vec<String> = Vec::new();
    for raw in &req.redirect_uris {
        let uri = raw.trim().to_string();
        if !validate_redirect_uri(&uri) {
            return oauth_error(
                StatusCode::BAD_REQUEST,
                "invalid_redirect_uri",
                "Redirect URIs must use https (or http on localhost/127.0.0.1) and must not contain a fragment.",
            );
        }
        if !redirect_uris.contains(&uri) {
            redirect_uris.push(uri);
        }
    }

    let client_id = format!("miq_client_{}", generate_opaque_token());
    if let Err(err) = sqlx::query("SELECT security.register_oauth_client($1, $2, $3)")
        .bind(&client_id)
        .bind(&client_name)
        .bind(&redirect_uris)
        .execute(&state.auth_pool)
        .await
    {
        return map_sqlx_error(err).into_response();
    }

    no_store_json(
        StatusCode::CREATED,
        json!({
            "client_id": client_id,
            "client_name": client_name,
            "redirect_uris": redirect_uris,
            "token_endpoint_auth_method": "none",
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"]
        }),
    )
}

/// Public client lookup for the consent page (name only; never exposes redirect URIs).
pub async fn get_client(
    State(state): State<AppState>,
    Path(client_id): Path<String>,
) -> Response {
    if !(16..=128).contains(&client_id.len()) {
        return AppError::not_found().into_response();
    }
    let row: Result<Option<(String, String)>, sqlx::Error> = sqlx::query_as(
        "SELECT client_id, client_name FROM security.lookup_oauth_client($1)",
    )
    .bind(&client_id)
    .fetch_optional(&state.auth_pool)
    .await;
    match row {
        Ok(Some((id, name))) => {
            no_store_json(StatusCode::OK, json!({ "client_id": id, "client_name": name }))
        }
        Ok(None) => AppError::not_found().into_response(),
        Err(err) => map_sqlx_error(err).into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct AuthorizeDecisionRequest {
    #[serde(default)]
    pub decision: Option<String>,
    pub client_id: String,
    pub redirect_uri: String,
    #[serde(default)]
    pub scopes: Vec<String>,
    #[serde(default)]
    pub state: Option<String>,
    #[serde(default)]
    pub code_challenge: Option<String>,
    #[serde(default)]
    pub code_challenge_method: Option<String>,
}

fn build_redirect(base: &str, params: &[(&str, &str)]) -> Result<String, AppError> {
    let mut url = Url::parse(base).map_err(|_| AppError::bad_request("Invalid redirect URI."))?;
    {
        let mut pairs = url.query_pairs_mut();
        for (key, value) in params {
            if !value.is_empty() {
                pairs.append_pair(key, value);
            }
        }
    }
    Ok(url.into())
}

/// Consent decision from the signed-in user (Bearer JWT from apps/web).
/// Approving creates a single-use, short-lived authorization code (role check `mcp:manage` in DB).
pub async fn authorize_decision(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<AuthorizeDecisionRequest>,
) -> Response {
    let client_id = req.client_id.trim().to_string();
    let redirect_uri = req.redirect_uri.trim().to_string();

    let client: Result<Option<(String, Vec<String>)>, sqlx::Error> = sqlx::query_as(
        "SELECT client_name, redirect_uris FROM security.lookup_oauth_client($1)",
    )
    .bind(&client_id)
    .fetch_optional(&state.auth_pool)
    .await;
    let client_name = match client {
        Ok(Some((name, redirects))) => {
            if !redirects.iter().any(|u| u == &redirect_uri) {
                return AppError::bad_request(
                    "Redirect URI does not match the registered client.",
                )
                .into_response();
            }
            name
        }
        Ok(None) => return AppError::bad_request("Unknown OAuth client.").into_response(),
        Err(err) => return map_sqlx_error(err).into_response(),
    };

    let state_param = req.state.unwrap_or_default();
    if state_param.len() > 512 {
        return AppError::bad_request("state is too long.").into_response();
    }

    if req.decision.as_deref() == Some("deny") {
        let redirect_to = match build_redirect(
            &redirect_uri,
            &[("error", "access_denied"), ("state", &state_param)],
        ) {
            Ok(url) => url,
            Err(err) => return err.into_response(),
        };
        return Json(json!({ "redirect_to": redirect_to })).into_response();
    }

    if let Some(ref method) = req.code_challenge_method {
        if method != "S256" {
            return AppError::bad_request("Only PKCE S256 is supported.").into_response();
        }
    }
    let challenge = match req.code_challenge.as_deref().map(str::trim) {
        Some(c)
            if (43..=128).contains(&c.len())
                && c.chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_') =>
        {
            c.to_string()
        }
        _ => {
            return AppError::bad_request("A valid PKCE code_challenge is required.")
                .into_response()
        }
    };

    let mut scopes: Vec<String> = Vec::new();
    for raw in &req.scopes {
        let scope = raw.trim();
        if scope.is_empty() {
            continue;
        }
        if !ALLOWED_MCP_SCOPES.contains(&scope) {
            return AppError::bad_request("Requested scope is not allowed.").into_response();
        }
        if !scopes.iter().any(|s| s == scope) {
            scopes.push(scope.to_string());
        }
    }
    if scopes.is_empty() {
        return AppError::bad_request("Select at least one scope.").into_response();
    }

    let code = format!("miq_code_{}", generate_opaque_token());
    let code_hash = hash_opaque_token(&code);
    let cid = client_id.clone();
    let scope_clone = scopes.clone();
    let redirect_clone = redirect_uri.clone();
    let created = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let name: String = sqlx::query_scalar(
                "SELECT security.create_oauth_auth_code($1, $2, $3, $4, $5)",
            )
            .bind(&code_hash)
            .bind(&cid)
            .bind(&scope_clone)
            .bind(&redirect_clone)
            .bind(&challenge)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(name)
        })
    })
    .await;
    if let Err(err) = created {
        return err.into_response();
    }

    let redirect_to = match build_redirect(
        &redirect_uri,
        &[("code", code.as_str()), ("state", state_param.as_str())],
    ) {
        Ok(url) => url,
        Err(err) => return err.into_response(),
    };

    no_store_json(
        StatusCode::OK,
        json!({
            "redirect_to": redirect_to,
            "client_name": client_name,
            "scopes": scopes,
            "expires_in": OAUTH_CODE_TTL_SECONDS
        }),
    )
}

#[derive(Debug, Deserialize)]
pub struct TokenRequest {
    pub grant_type: String,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub redirect_uri: Option<String>,
    #[serde(default)]
    pub code_verifier: Option<String>,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
}

fn valid_pkce_verifier(v: &str) -> bool {
    (43..=128).contains(&v.len())
        && v.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | '~'))
}

fn issue_tokens() -> (String, String, String, String, String) {
    let access_token = format!("miq_oat_{}", generate_opaque_token());
    let access_prefix: String = access_token.chars().take(16).collect();
    let access_hash = hash_opaque_token(&access_token);
    let refresh_token = format!("miq_ort_{}", generate_opaque_token());
    let refresh_hash = hash_opaque_token(&refresh_token);
    (
        access_token,
        access_prefix,
        access_hash,
        refresh_token,
        refresh_hash,
    )
}

/// OAuth 2.1 token endpoint (`application/x-www-form-urlencoded`).
pub async fn token(
    State(state): State<AppState>,
    client: ClientIp,
    Form(req): Form<TokenRequest>,
) -> Response {
    if !state.oauth_rate_limiter.allow_token(client.0) {
        return rate_limited();
    }
    match req.grant_type.as_str() {
        "authorization_code" => {
            let (Some(code), Some(redirect_uri), Some(client_id), Some(verifier)) =
                (req.code, req.redirect_uri, req.client_id, req.code_verifier)
            else {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_request",
                    "code, redirect_uri, client_id, and code_verifier are required.",
                );
            };
            if !valid_pkce_verifier(&verifier) {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_grant",
                    "Invalid code verifier.",
                );
            }
            let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
            let (access_token, access_prefix, access_hash, refresh_token, refresh_hash) =
                issue_tokens();

            let row: Result<Option<(Uuid, String, Vec<String>, Uuid, Uuid)>, sqlx::Error> =
                sqlx::query_as(
                    "SELECT token_id, name, scopes, tenant_id, user_id \
                     FROM security.exchange_oauth_code($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                )
                .bind(hash_opaque_token(code.trim()))
                .bind(client_id.trim())
                .bind(redirect_uri.trim())
                .bind(&challenge)
                .bind(&access_hash)
                .bind(&access_prefix)
                .bind(&refresh_hash)
                .bind(OAUTH_ACCESS_TTL_SECONDS as i32)
                .bind(OAUTH_REFRESH_TTL_DAYS)
                .fetch_optional(&state.auth_pool)
                .await;

            match row {
                Ok(Some((_, _, scopes, _, _))) => no_store_json(
                    StatusCode::OK,
                    json!({
                        "access_token": access_token,
                        "token_type": "Bearer",
                        "expires_in": OAUTH_ACCESS_TTL_SECONDS,
                        "refresh_token": refresh_token,
                        "scope": scopes.join(" ")
                    }),
                ),
                Ok(None) => oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_grant",
                    "Authorization code is invalid, expired, or already used.",
                ),
                Err(err) => map_sqlx_error(err).into_response(),
            }
        }
        "refresh_token" => {
            let (Some(refresh_token), Some(client_id)) = (req.refresh_token, req.client_id)
            else {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_request",
                    "refresh_token and client_id are required.",
                );
            };
            let (access_token, access_prefix, access_hash, new_refresh_token, new_refresh_hash) =
                issue_tokens();

            let row: Result<Option<(Uuid, String, Vec<String>, Uuid, Uuid)>, sqlx::Error> =
                sqlx::query_as(
                    "SELECT token_id, name, scopes, tenant_id, user_id \
                     FROM security.rotate_oauth_refresh_token($1, $2, $3, $4, $5, $6, $7)",
                )
                .bind(hash_opaque_token(refresh_token.trim()))
                .bind(client_id.trim())
                .bind(&access_hash)
                .bind(&access_prefix)
                .bind(&new_refresh_hash)
                .bind(OAUTH_ACCESS_TTL_SECONDS as i32)
                .bind(OAUTH_REFRESH_TTL_DAYS)
                .fetch_optional(&state.auth_pool)
                .await;

            match row {
                Ok(Some((_, _, scopes, _, _))) => no_store_json(
                    StatusCode::OK,
                    json!({
                        "access_token": access_token,
                        "token_type": "Bearer",
                        "expires_in": OAUTH_ACCESS_TTL_SECONDS,
                        "refresh_token": new_refresh_token,
                        "scope": scopes.join(" ")
                    }),
                ),
                Ok(None) => oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_grant",
                    "Refresh token is invalid, expired, revoked, or already used.",
                ),
                Err(err) => map_sqlx_error(err).into_response(),
            }
        }
        _ => oauth_error(
            StatusCode::BAD_REQUEST,
            "unsupported_grant_type",
            "Supported grant types: authorization_code, refresh_token.",
        ),
    }
}

#[derive(Debug, Deserialize)]
pub struct RevokeRequest {
    pub token: String,
    #[serde(default)]
    pub token_type_hint: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
}

/// RFC 7009 token revocation. Always returns 200 for unknown tokens.
pub async fn revoke(
    State(state): State<AppState>,
    client: ClientIp,
    Form(req): Form<RevokeRequest>,
) -> Response {
    if !state.oauth_rate_limiter.allow_revoke(client.0) {
        return rate_limited();
    }
    let raw = req.token.trim();
    if raw.is_empty() || raw.len() > 256 {
        return oauth_error(StatusCode::BAD_REQUEST, "invalid_request", "token is required.");
    }
    let hash = hash_opaque_token(raw);
    if let Err(err) = sqlx::query("SELECT security.revoke_oauth_token($1)")
        .bind(&hash)
        .execute(&state.auth_pool)
        .await
    {
        return map_sqlx_error(err).into_response();
    }
    StatusCode::OK.into_response()
}

#[cfg(test)]
mod tests {
    use super::resolve_client_ip;
    use std::net::{IpAddr, Ipv4Addr};

    fn ip(last: u8) -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(203, 0, 113, last))
    }

    #[test]
    fn forwarded_header_is_ignored_without_trusted_proxy_hops() {
        assert_eq!(resolve_client_ip(ip(1), Some("1.2.3.4"), 0), ip(1));
    }

    #[test]
    fn one_trusted_proxy_uses_rightmost_forwarded_ip() {
        assert_eq!(
            resolve_client_ip(ip(1), Some("spoofed, 198.51.100.9"), 0),
            ip(1)
        );
        assert_eq!(
            resolve_client_ip(ip(1), Some("spoofed, 198.51.100.9"), 1),
            IpAddr::V4(Ipv4Addr::new(198, 51, 100, 9))
        );
    }

    #[test]
    fn two_trusted_proxies_use_second_ip_from_right() {
        assert_eq!(
            resolve_client_ip(ip(1), Some("198.51.100.9, 10.0.0.5"), 2),
            IpAddr::V4(Ipv4Addr::new(198, 51, 100, 9))
        );
    }

    #[test]
    fn missing_or_invalid_forwarded_header_falls_back_to_peer() {
        assert_eq!(resolve_client_ip(ip(1), None, 1), ip(1));
        assert_eq!(resolve_client_ip(ip(1), Some("not-an-ip"), 1), ip(1));
        assert_eq!(resolve_client_ip(ip(1), Some("198.51.100.9"), 2), ip(1));
        assert_eq!(resolve_client_ip(ip(1), Some(" "), 1), ip(1));
    }
}
