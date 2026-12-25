use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct ErrorResponse {
    pub error: ErrorBody,
}

#[derive(Debug, Serialize)]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
}

#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct AppError {
    status: StatusCode,
    code: &'static str,
    message: String,
}

impl AppError {
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: "bad_request",
            message: message.into(),
        }
    }

    pub fn unauthorized() -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            code: "unauthorized",
            message: "Authentication required.".to_string(),
        }
    }

    pub fn forbidden() -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            code: "forbidden",
            message: "You do not have permission to perform this action.".to_string(),
        }
    }

    pub fn not_found() -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "not_found",
            message: "Requested resource was not found.".to_string(),
        }
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code: "conflict",
            message: message.into(),
        }
    }

    pub fn payment_required(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::PAYMENT_REQUIRED,
            code: "upgrade_required",
            message: message.into(),
        }
    }

    pub fn too_many_requests(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: "too_many_requests",
            message: message.into(),
        }
    }

    pub fn service_unavailable(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "service_unavailable",
            message: message.into(),
        }
    }

    pub fn internal() -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            code: "internal_error",
            message: "An unexpected internal error occurred.".to_string(),
        }
    }

    pub fn status(&self) -> StatusCode {
        self.status
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let body = ErrorResponse {
            error: ErrorBody {
                code: self.code,
                message: self.message,
            },
        };
        let mut response = (self.status, Json(body)).into_response();
        if self.status == StatusCode::TOO_MANY_REQUESTS {
            response.headers_mut().insert(
                axum::http::header::RETRY_AFTER,
                axum::http::HeaderValue::from_static("60"),
            );
        }
        response
    }
}

/// Map PostgreSQL database errors to sanitized HTTP errors without leaking SQL details.
pub fn map_sqlx_error(err: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(db_err) = &err {
        let code = db_err.code().unwrap_or_default();
        let msg = db_err.message();
        tracing::warn!(pg_code = %code, "database rejected operation");

        if code == "23505" {
            return AppError::conflict("Resource already exists.");
        }
        if code == "22P02" {
            return AppError::bad_request("Invalid input format.");
        }
        if msg.contains("Forbidden:") {
            return AppError::forbidden();
        }
        if msg.contains("Unauthorized:")
            || msg.contains("not active")
            || msg.contains("Invalid user context")
            || msg.contains("Context signature")
            || msg.contains("signing key")
        {
            return AppError::unauthorized();
        }
        if msg.contains("seat_limit") {
            return AppError::conflict("Subscription seat limit reached.");
        }
        if msg.contains("Upgrade required:") {
            return AppError::payment_required(
                "This module requires a Growth or Enterprise plan.",
            );
        }
        if msg.contains("Conflict:") {
            return AppError::conflict(
                "Conflict: this screen draft was changed since it was read. Fetch the latest updated_at and retry.",
            );
        }
        if msg.contains("Screen draft not found")
            || msg.contains("Screen version not found")
            || msg.contains("Screen not found")
        {
            return AppError::not_found();
        }
        if msg.contains("Primary blueprint")
            || msg.contains("Cannot demote")
            || msg.contains("Cannot remove")
            || msg.contains("already an active member")
            || msg.contains("Reserved tenant slug")
            || msg.contains("not found")
            || msg.contains("not installed")
            || msg.contains("must exist")
            || msg.contains("does not match")
            || msg.contains("no longer valid")
            || msg.contains("Invalid, expired")
            || msg.contains("expiry must be")
        {
            return AppError::bad_request("Operation rejected by policy.");
        }
    }
    tracing::error!(error = %err, "database error");
    AppError::internal()
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    #[tokio::test]
    async fn internal_error_is_sanitized_json() {
        let resp = AppError::internal().into_response();
        assert_eq!(resp.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let bytes = to_bytes(resp.into_body(), 1024).await.unwrap();
        let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(val["error"]["code"], "internal_error");
        assert_eq!(val["error"]["message"], "An unexpected internal error occurred.");
    }

    #[tokio::test]
    async fn unauthorized_and_forbidden_return_expected_statuses() {
        assert_eq!(AppError::unauthorized().into_response().status(), StatusCode::UNAUTHORIZED);
        assert_eq!(AppError::forbidden().into_response().status(), StatusCode::FORBIDDEN);
        assert_eq!(AppError::not_found().into_response().status(), StatusCode::NOT_FOUND);
        assert_eq!(AppError::conflict("exists").into_response().status(), StatusCode::CONFLICT);
        assert_eq!(
            AppError::bad_request("invalid input").into_response().status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            AppError::service_unavailable("down").into_response().status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test]
    async fn rate_limit_response_has_retry_after() {
        let resp = AppError::too_many_requests("slow down").into_response();
        assert_eq!(resp.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(
            resp.headers()
                .get(axum::http::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok()),
            Some("60")
        );
        let bytes = to_bytes(resp.into_body(), 1024).await.unwrap();
        let val: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(val["error"]["code"], "too_many_requests");
    }
}
