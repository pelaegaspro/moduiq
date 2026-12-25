use std::time::Duration;

use serde_json::json;

use crate::error::AppError;

fn env_trim(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

/// Raw dev tokens are only allowed in local/test environments.
pub fn is_dev_or_test() -> bool {
    matches!(
        std::env::var("MODUIQ_ENV").as_deref(),
        Ok("dev") | Ok("development") | Ok("test")
    )
}

pub fn delivery_configured() -> bool {
    env_trim("RESEND_API_KEY").is_some() && env_trim("EMAIL_FROM").is_some()
}

/// Production must have an email provider configured before creating auth tokens.
pub fn require_delivery_or_dev() -> Result<(), AppError> {
    if is_dev_or_test() || delivery_configured() {
        Ok(())
    } else {
        Err(AppError::service_unavailable(
            "Email delivery is not configured.",
        ))
    }
}

pub fn web_base_url() -> String {
    env_trim("WEB_APP_URL")
        .or_else(|| env_trim("CORS_ALLOW_ORIGIN"))
        .unwrap_or_else(|| "http://localhost:3000".to_string())
        .trim_end_matches('/')
        .to_string()
}

pub async fn send(to: &str, subject: &str, text: &str) -> Result<(), AppError> {
    let Some(api_key) = env_trim("RESEND_API_KEY") else {
        if is_dev_or_test() {
            tracing::info!(to, subject, "email delivery skipped in dev/test");
            return Ok(());
        }
        return Err(AppError::service_unavailable(
            "Email delivery is not configured.",
        ));
    };
    let Some(from) = env_trim("EMAIL_FROM") else {
        if is_dev_or_test() {
            tracing::info!(to, subject, "email delivery skipped in dev/test");
            return Ok(());
        }
        return Err(AppError::service_unavailable(
            "Email delivery is not configured.",
        ));
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| AppError::internal())?;

    let response = client
        .post("https://api.resend.com/emails")
        .bearer_auth(api_key)
        .json(&json!({
            "from": from,
            "to": [to],
            "subject": subject,
            "text": text,
        }))
        .send()
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "email provider request failed");
            AppError::service_unavailable("Email delivery failed.")
        })?;

    if !response.status().is_success() {
        tracing::error!(status = %response.status(), "email provider rejected request");
        return Err(AppError::service_unavailable("Email delivery failed."));
    }

    Ok(())
}
