use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::AppState;
use crate::email as email_service;
use crate::error::{map_sqlx_error, AppError};
use crate::routes::oauth::ClientIp;
use crate::security::{
    generate_opaque_token, hash_opaque_token, hash_password, mint_access_token, verify_password,
    ACCESS_TOKEN_TTL_MINUTES, EMAIL_VERIFY_TTL_HOURS, PASSWORD_RESET_TTL_MINUTES,
    REFRESH_TOKEN_TTL_DAYS,
};

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub email: String,
    pub password: String,
    pub full_name: String,
}

#[derive(Debug, Serialize)]
pub struct RegisterResponse {
    pub user_id: Uuid,
    pub email_verification_required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_verification_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct VerifyEmailRequest {
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct VerifyEmailResponse {
    pub verified: bool,
    pub user_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct PasswordResetRequest {
    pub email: String,
}

#[derive(Debug, Serialize)]
pub struct PasswordResetRequestResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dev_reset_token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ResetPasswordRequest {
    pub token: String,
    pub new_password: String,
}

#[derive(Debug, Serialize)]
pub struct ResetPasswordResponse {
    pub reset: bool,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub tenant_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MembershipSummary {
    pub tenant_id: Uuid,
    pub tenant_name: String,
    pub tenant_slug: String,
    pub role_id: Uuid,
    pub role_name: String,
}

#[derive(Debug, Serialize)]
pub struct AuthTokenResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub user_id: Uuid,
    pub active_tenant_id: Option<Uuid>,
    pub memberships: Vec<MembershipSummary>,
}

#[derive(Debug, Deserialize)]
pub struct RefreshRequest {
    pub refresh_token: String,
    #[serde(default)]
    pub tenant_id: Option<Uuid>,
}

pub async fn register(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<RegisterResponse>), AppError> {
    if !state
        .auth_rate_limiter
        .allow_register(&state.auth_pool, client.0)
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many registration attempts. Try again later.",
        ));
    }

    let email = req.email.trim().to_lowercase();
    let full_name = req.full_name.trim().to_string();

    if email.is_empty() || !email.contains('@') {
        return Err(AppError::bad_request("A valid email address is required."));
    }
    if req.password.len() < 12 {
        return Err(AppError::bad_request(
            "Password must be at least 12 characters long.",
        ));
    }
    if full_name.is_empty() || full_name.len() > 120 {
        return Err(AppError::bad_request("Full name is required."));
    }
    email_service::require_delivery_or_dev()?;

    let password_hash = tokio::task::spawn_blocking(move || hash_password(&req.password))
        .await
        .map_err(|_| AppError::internal())?
        .map_err(|_| AppError::internal())?;

    let user_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT security.register_user($1::text::extensions.citext, $2, $3)",
    )
    .bind(&email)
    .bind(&password_hash)
    .bind(&full_name)
    .fetch_one(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let user_id = user_id.ok_or_else(|| AppError::conflict("An account with this email already exists."))?;

    let raw_token = generate_opaque_token();
    let token_hash = hash_opaque_token(&raw_token);
    let expires_at = Utc::now() + Duration::hours(EMAIL_VERIFY_TTL_HOURS);

    sqlx::query_scalar::<_, Uuid>(
        "SELECT security.create_email_verification_token($1, $2, $3)",
    )
    .bind(user_id)
    .bind(&token_hash)
    .bind(expires_at)
    .fetch_one(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let verification_link = format!(
        "{}/login?verify_token={}",
        email_service::web_base_url(),
        raw_token
    );
    let body = format!(
        "Welcome to ModuIQ.\n\nVerify your email with this link:\n{}\n\nOr enter this token:\n{}\n\nThis link expires in 24 hours.",
        verification_link, raw_token
    );
    tokio::spawn(async move {
        if let Err(err) = email_service::send(&email, "Verify your ModuIQ email", &body).await {
            tracing::error!(error = %err, "verification email failed");
        }
    });

    Ok((
        StatusCode::CREATED,
        Json(RegisterResponse {
            user_id,
            email_verification_required: true,
            dev_verification_token: email_service::is_dev_or_test().then_some(raw_token),
        }),
    ))
}

pub async fn verify_email(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<VerifyEmailRequest>,
) -> Result<Json<VerifyEmailResponse>, AppError> {
    if !state
        .auth_rate_limiter
        .allow_verify(&state.auth_pool, client.0)
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many verification attempts. Try again later.",
        ));
    }
    let token = req.token.trim();
    if token.is_empty() {
        return Err(AppError::bad_request("Verification token is required."));
    }

    let token_hash = hash_opaque_token(token);
    let user_id: Option<Uuid> =
        sqlx::query_scalar("SELECT security.consume_email_verification($1)")
            .bind(&token_hash)
            .fetch_one(&state.auth_pool)
            .await
            .map_err(map_sqlx_error)?;

    let user_id =
        user_id.ok_or_else(|| AppError::bad_request("Invalid or expired verification token."))?;

    Ok(Json(VerifyEmailResponse {
        verified: true,
        user_id,
    }))
}

pub async fn request_password_reset(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<PasswordResetRequest>,
) -> Result<Json<PasswordResetRequestResponse>, AppError> {
    let email = req.email.trim().to_lowercase();
    if !state
        .auth_rate_limiter
        .allow_reset_request(&state.auth_pool, client.0, &email)
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many password reset requests. Try again later.",
        ));
    }
    if email.is_empty() || !email.contains('@') {
        return Err(AppError::bad_request("A valid email address is required."));
    }
    email_service::require_delivery_or_dev()?;

    let row: Option<(Uuid, String, bool, String, Option<chrono::DateTime<Utc>>)> =
        sqlx::query_as(
            "SELECT id, password_hash, is_super_admin, status, email_verified_at \
             FROM security.lookup_user_for_login($1::text::extensions.citext)",
        )
        .bind(&email)
        .fetch_optional(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let mut dev_reset_token = None;
    if let Some((user_id, _password_hash, _is_super_admin, _status, _verified_at)) = row {
        let raw_token = generate_opaque_token();
        let token_hash = hash_opaque_token(&raw_token);
        let expires_at = Utc::now() + Duration::minutes(PASSWORD_RESET_TTL_MINUTES);

        sqlx::query_scalar::<_, Uuid>(
            "SELECT security.create_password_reset_token($1, $2, $3)",
        )
        .bind(user_id)
        .bind(&token_hash)
        .bind(expires_at)
        .fetch_one(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

        let reset_link = format!(
            "{}/reset-password?token={}",
            email_service::web_base_url(),
            raw_token
        );
        let body = format!(
            "A password reset was requested for your ModuIQ account.\n\nUse this link:\n{}\n\nOr enter this token:\n{}\n\nThis link expires in {} minutes. If you did not request this, ignore this email.",
            reset_link, raw_token, PASSWORD_RESET_TTL_MINUTES
        );
        tokio::spawn(async move {
            if let Err(err) =
                email_service::send(&email, "Reset your ModuIQ password", &body).await
            {
                tracing::error!(error = %err, "password reset email failed");
            }
        });

        if email_service::is_dev_or_test() {
            dev_reset_token = Some(raw_token);
        }
    }

    // Always return the same response so the endpoint does not reveal account existence.
    Ok(Json(PasswordResetRequestResponse {
        ok: true,
        dev_reset_token,
    }))
}

pub async fn reset_password(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<ResetPasswordRequest>,
) -> Result<Json<ResetPasswordResponse>, AppError> {
    if !state
        .auth_rate_limiter
        .allow_reset_confirm(&state.auth_pool, client.0)
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many password reset attempts. Try again later.",
        ));
    }
    let token = req.token.trim();
    if token.is_empty() {
        return Err(AppError::bad_request("Password reset token is required."));
    }
    if req.new_password.len() < 12 {
        return Err(AppError::bad_request(
            "Password must be at least 12 characters long.",
        ));
    }

    let new_password = req.new_password;
    let password_hash =
        tokio::task::spawn_blocking(move || hash_password(&new_password))
            .await
            .map_err(|_| AppError::internal())?
            .map_err(|_| AppError::internal())?;
    let token_hash = hash_opaque_token(token);

    let user_id: Option<Uuid> =
        sqlx::query_scalar("SELECT security.consume_password_reset($1, $2)")
            .bind(&token_hash)
            .bind(&password_hash)
            .fetch_one(&state.auth_pool)
            .await
            .map_err(map_sqlx_error)?;

    if user_id.is_none() {
        return Err(AppError::bad_request(
            "Invalid or expired password reset token.",
        ));
    }

    Ok(Json(ResetPasswordResponse { reset: true }))
}

pub async fn login(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<LoginRequest>,
) -> Result<Json<AuthTokenResponse>, AppError> {
    let email = req.email.trim().to_lowercase();
    if !state
        .auth_rate_limiter
        .allow_login(&state.auth_pool, client.0, &email)
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many sign-in attempts. Try again later.",
        ));
    }
    if email.is_empty() || req.password.is_empty() {
        return Err(AppError::unauthorized());
    }

    let row: Option<(Uuid, String, bool, String, Option<chrono::DateTime<Utc>>)> =
        sqlx::query_as(
            "SELECT id, password_hash, is_super_admin, status, email_verified_at \
             FROM security.lookup_user_for_login($1::text::extensions.citext)",
        )
        .bind(&email)
        .fetch_optional(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let (user_id, password_hash, _is_super_admin, _status, verified_at) =
        row.ok_or_else(AppError::unauthorized)?;

    let pw = req.password;
    let hash_clone = password_hash;
    let ok = tokio::task::spawn_blocking(move || verify_password(&pw, &hash_clone))
        .await
        .map_err(|_| AppError::internal())?;
    if !ok {
        return Err(AppError::unauthorized());
    }
    if verified_at.is_none() {
        return Err(AppError::bad_request(
            "Verify your email before signing in.",
        ));
    }

    let memberships = list_memberships(&state, user_id).await?;
    let active_tenant_id = select_active_tenant(&memberships, req.tenant_id)?;

    let family_id = Uuid::new_v4();
    let refresh_token = generate_opaque_token();
    let refresh_hash = hash_opaque_token(&refresh_token);
    let refresh_exp = Utc::now() + Duration::days(REFRESH_TOKEN_TTL_DAYS);

    sqlx::query_scalar::<_, Uuid>("SELECT security.issue_refresh_token($1, $2, $3, $4)")
        .bind(user_id)
        .bind(family_id)
        .bind(&refresh_hash)
        .bind(refresh_exp)
        .fetch_one(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let access_token = mint_access_token(&state.jwt_secret, user_id, active_tenant_id)
        .map_err(|_| AppError::internal())?;

    Ok(Json(AuthTokenResponse {
        access_token,
        refresh_token,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
        user_id,
        active_tenant_id,
        memberships,
    }))
}

pub async fn refresh(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<RefreshRequest>,
) -> Result<Json<AuthTokenResponse>, AppError> {
    if !state
        .auth_rate_limiter
        .allow_refresh(&state.auth_pool, client.0)
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many session refresh attempts. Try again later.",
        ));
    }
    let old_token = req.refresh_token.trim();
    if old_token.is_empty() {
        return Err(AppError::unauthorized());
    }

    let old_hash = hash_opaque_token(old_token);
    let new_refresh_token = generate_opaque_token();
    let new_hash = hash_opaque_token(&new_refresh_token);
    let new_exp = Utc::now() + Duration::days(REFRESH_TOKEN_TTL_DAYS);

    // Returns 0 rows on unknown, expired, revoked, or reused tokens (and revokes family on reuse).
    let rotated: Option<(Uuid, Uuid, Uuid)> = sqlx::query_as(
        "SELECT new_id, user_id, family_id \
         FROM security.rotate_refresh_token($1, $2, $3)",
    )
    .bind(&old_hash)
    .bind(&new_hash)
    .bind(new_exp)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let (_new_id, user_id, _family_id) = rotated.ok_or_else(AppError::unauthorized)?;

    let memberships = list_memberships(&state, user_id).await?;
    let active_tenant_id = select_active_tenant(&memberships, req.tenant_id)?;

    let access_token = mint_access_token(&state.jwt_secret, user_id, active_tenant_id)
        .map_err(|_| AppError::internal())?;

    Ok(Json(AuthTokenResponse {
        access_token,
        refresh_token: new_refresh_token,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
        user_id,
        active_tenant_id,
        memberships,
    }))
}

async fn list_memberships(
    state: &AppState,
    user_id: Uuid,
) -> Result<Vec<MembershipSummary>, AppError> {
    let rows: Vec<(Uuid, String, String, Uuid, String)> = sqlx::query_as(
        "SELECT tenant_id, tenant_name, tenant_slug, role_id, role_name \
         FROM security.list_my_memberships($1)",
    )
    .bind(user_id)
    .fetch_all(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    Ok(rows
        .into_iter()
        .map(
            |(tenant_id, tenant_name, tenant_slug, role_id, role_name)| MembershipSummary {
                tenant_id,
                tenant_name,
                tenant_slug,
                role_id,
                role_name,
            },
        )
        .collect())
}

fn select_active_tenant(
    memberships: &[MembershipSummary],
    requested: Option<Uuid>,
) -> Result<Option<Uuid>, AppError> {
    if let Some(tid) = requested {
        if memberships.iter().any(|m| m.tenant_id == tid) {
            return Ok(Some(tid));
        }
        return Err(AppError::forbidden());
    }
    Ok(memberships.first().map(|m| m.tenant_id))
}

#[derive(Debug, Deserialize)]
pub struct GoogleOAuthRequest {
    pub code: String,
    pub redirect_uri: String,
}

#[derive(Debug, Deserialize)]
struct GoogleTokenResponse {
    access_token: String,
}

#[derive(Debug, Deserialize)]
struct GoogleUserInfo {
    email: Option<String>,
    email_verified: Option<bool>,
    name: Option<String>,
}

pub async fn oauth_google(
    State(state): State<AppState>,
    client: ClientIp,
    Json(req): Json<GoogleOAuthRequest>,
) -> Result<Json<AuthTokenResponse>, AppError> {
    let code = req.code.trim();
    let redirect_uri = req.redirect_uri.trim();
    if code.is_empty() || redirect_uri.is_empty() {
        return Err(AppError::bad_request("Missing OAuth code or redirect URI."));
    }

    if !state
        .auth_rate_limiter
        .allow_login(&state.auth_pool, client.0, "oauth:google")
        .await?
    {
        return Err(AppError::too_many_requests(
            "Too many sign-in attempts. Try again later.",
        ));
    }

    let client_id = std::env::var("GOOGLE_CLIENT_ID")
        .or_else(|_| std::env::var("NEXT_PUBLIC_GOOGLE_CLIENT_ID"))
        .unwrap_or_default();
    let client_secret = std::env::var("GOOGLE_CLIENT_SECRET").unwrap_or_default();

    if client_id.trim().is_empty() || client_secret.trim().is_empty() {
        return Err(AppError::bad_request(
            "Google OAuth is not configured on the server yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to C:\\ModuIQ\\.env and restart moduiq-api.",
        ));
    }

    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|_| AppError::internal())?;

    let token_resp = http
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("code", code),
            ("client_id", client_id.trim()),
            ("client_secret", client_secret.trim()),
            ("redirect_uri", redirect_uri),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "google token exchange request failed");
            AppError::bad_request("Failed to contact Google OAuth token endpoint.")
        })?;

    if !token_resp.status().is_success() {
        let status = token_resp.status();
        let body = token_resp.text().await.unwrap_or_default();
        tracing::warn!(%status, %body, "google token exchange rejected");
        return Err(AppError::bad_request(
            "Google rejected the authorization code (it may be expired or already used). Please try Continue with Google again.",
        ));
    }

    let tokens: GoogleTokenResponse = token_resp
        .json()
        .await
        .map_err(|_| AppError::bad_request("Invalid token response from Google."))?;

    let userinfo_resp = http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(&tokens.access_token)
        .send()
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "google userinfo request failed");
            AppError::bad_request("Failed to fetch Google account profile.")
        })?;

    if !userinfo_resp.status().is_success() {
        return Err(AppError::bad_request(
            "Google refused to return the signed-in user profile.",
        ));
    }

    let profile: GoogleUserInfo = userinfo_resp
        .json()
        .await
        .map_err(|_| AppError::bad_request("Invalid profile response from Google."))?;

    let email = profile
        .email
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    if email.is_empty() || !email.contains('@') {
        return Err(AppError::bad_request(
            "Google did not return a valid email address.",
        ));
    }
    if !profile.email_verified.unwrap_or(false) {
        return Err(AppError::bad_request(
            "Your Google account email must be verified before signing in.",
        ));
    }

    let full_name = profile
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            email
                .split('@')
                .next()
                .unwrap_or("ModuIQ User")
                .to_string()
        });
    let full_name: String = full_name.chars().take(120).collect();

    let existing: Option<(Uuid, String, bool, String, Option<chrono::DateTime<Utc>>)> =
        sqlx::query_as(
            "SELECT id, password_hash, is_super_admin, status, email_verified_at \
             FROM security.lookup_user_for_login($1::text::extensions.citext)",
        )
        .bind(&email)
        .fetch_optional(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let user_id = match existing {
        Some((uid, _pw_hash, _is_super, _status, verified_at)) => {
            if verified_at.is_none() {
                let raw_tok = generate_opaque_token();
                let tok_hash = hash_opaque_token(&raw_tok);
                let exp = Utc::now() + Duration::minutes(10);
                sqlx::query_scalar::<_, Uuid>(
                    "SELECT security.create_email_verification_token($1, $2, $3)",
                )
                .bind(uid)
                .bind(&tok_hash)
                .bind(exp)
                .fetch_one(&state.auth_pool)
                .await
                .map_err(map_sqlx_error)?;
                sqlx::query_scalar::<_, Option<Uuid>>(
                    "SELECT security.consume_email_verification($1)",
                )
                .bind(&tok_hash)
                .fetch_one(&state.auth_pool)
                .await
                .map_err(map_sqlx_error)?;
            }
            uid
        }
        None => {
            let random_pw = format!("oauth-{}-{}", generate_opaque_token(), Uuid::new_v4());
            let password_hash =
                tokio::task::spawn_blocking(move || hash_password(&random_pw))
                    .await
                    .map_err(|_| AppError::internal())?
                    .map_err(|_| AppError::internal())?;

            let created: Option<Uuid> = sqlx::query_scalar(
                "SELECT security.register_user($1::text::extensions.citext, $2, $3)",
            )
            .bind(&email)
            .bind(&password_hash)
            .bind(&full_name)
            .fetch_one(&state.auth_pool)
            .await
            .map_err(map_sqlx_error)?;

            let uid = created.ok_or_else(AppError::internal)?;

            // Auto-verify because Google already verified email ownership.
            let raw_tok = generate_opaque_token();
            let tok_hash = hash_opaque_token(&raw_tok);
            let exp = Utc::now() + Duration::minutes(10);
            sqlx::query_scalar::<_, Uuid>(
                "SELECT security.create_email_verification_token($1, $2, $3)",
            )
            .bind(uid)
            .bind(&tok_hash)
            .bind(exp)
            .fetch_one(&state.auth_pool)
            .await
            .map_err(map_sqlx_error)?;
            sqlx::query_scalar::<_, Option<Uuid>>(
                "SELECT security.consume_email_verification($1)",
            )
            .bind(&tok_hash)
            .fetch_one(&state.auth_pool)
            .await
            .map_err(map_sqlx_error)?;

            uid
        }
    };

    let memberships = list_memberships(&state, user_id).await?;
    let active_tenant_id = select_active_tenant(&memberships, None)?;

    let family_id = Uuid::new_v4();
    let refresh_token = generate_opaque_token();
    let refresh_hash = hash_opaque_token(&refresh_token);
    let refresh_exp = Utc::now() + Duration::days(REFRESH_TOKEN_TTL_DAYS);

    sqlx::query_scalar::<_, Uuid>("SELECT security.issue_refresh_token($1, $2, $3, $4)")
        .bind(user_id)
        .bind(family_id)
        .bind(&refresh_hash)
        .bind(refresh_exp)
        .fetch_one(&state.auth_pool)
        .await
        .map_err(map_sqlx_error)?;

    let access_token = mint_access_token(&state.jwt_secret, user_id, active_tenant_id)
        .map_err(|_| AppError::internal())?;

    Ok(Json(AuthTokenResponse {
        access_token,
        refresh_token,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_MINUTES * 60,
        user_id,
        active_tenant_id,
        memberships,
    }))
}
