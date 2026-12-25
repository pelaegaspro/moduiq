use std::net::IpAddr;

use sqlx::PgPool;

use crate::error::{map_sqlx_error, AppError};
use crate::security::hash_opaque_token;

/// Per-bucket limits for the public auth and password-reset routes.
/// Each value is the number of requests allowed per 60-second window.
#[derive(Debug, Clone, Copy)]
pub struct AuthRateLimits {
    pub register_ip: usize,
    pub login_ip: usize,
    pub login_email: usize,
    pub verify_ip: usize,
    pub refresh_ip: usize,
    pub reset_request_ip: usize,
    pub reset_request_email: usize,
    pub reset_confirm_ip: usize,
}

impl Default for AuthRateLimits {
    fn default() -> Self {
        Self {
            register_ip: 10,
            login_ip: 30,
            login_email: 10,
            verify_ip: 20,
            refresh_ip: 60,
            reset_request_ip: 5,
            reset_request_email: 3,
            reset_confirm_ip: 10,
        }
    }
}

/// Shared auth rate limiter backed by `security.check_auth_rate_limit(...)`.
/// Limits are stored in PostgreSQL so every API instance sees the same counters.
/// Database errors fail closed: the caller receives an error, not a bypass.
pub struct AuthRateLimiter {
    limits: AuthRateLimits,
}

impl AuthRateLimiter {
    pub fn new(limits: AuthRateLimits) -> Self {
        Self { limits }
    }

    pub fn default_limits() -> Self {
        Self::new(AuthRateLimits::default())
    }

    pub async fn allow_register(&self, pool: &PgPool, ip: IpAddr) -> Result<bool, AppError> {
        self.check(pool, "register_ip", &ip_key(ip), self.limits.register_ip)
            .await
    }

    pub async fn allow_login(
        &self,
        pool: &PgPool,
        ip: IpAddr,
        email: &str,
    ) -> Result<bool, AppError> {
        if !self
            .check(pool, "login_ip", &ip_key(ip), self.limits.login_ip)
            .await?
        {
            return Ok(false);
        }
        self.check(
            pool,
            "login_email",
            &email_key(email),
            self.limits.login_email,
        )
        .await
    }

    pub async fn allow_verify(&self, pool: &PgPool, ip: IpAddr) -> Result<bool, AppError> {
        self.check(pool, "verify_ip", &ip_key(ip), self.limits.verify_ip)
            .await
    }

    pub async fn allow_refresh(&self, pool: &PgPool, ip: IpAddr) -> Result<bool, AppError> {
        self.check(pool, "refresh_ip", &ip_key(ip), self.limits.refresh_ip)
            .await
    }

    pub async fn allow_reset_request(
        &self,
        pool: &PgPool,
        ip: IpAddr,
        email: &str,
    ) -> Result<bool, AppError> {
        if !self
            .check(
                pool,
                "reset_request_ip",
                &ip_key(ip),
                self.limits.reset_request_ip,
            )
            .await?
        {
            return Ok(false);
        }
        self.check(
            pool,
            "reset_request_email",
            &email_key(email),
            self.limits.reset_request_email,
        )
        .await
    }

    pub async fn allow_reset_confirm(&self, pool: &PgPool, ip: IpAddr) -> Result<bool, AppError> {
        self.check(
            pool,
            "reset_confirm_ip",
            &ip_key(ip),
            self.limits.reset_confirm_ip,
        )
        .await
    }

    async fn check(
        &self,
        pool: &PgPool,
        bucket: &str,
        subject: &str,
        limit: usize,
    ) -> Result<bool, AppError> {
        if limit == 0 {
            return Ok(false);
        }
        let limit = i32::try_from(limit).unwrap_or(i32::MAX);
        let allowed: bool =
            sqlx::query_scalar("SELECT security.check_auth_rate_limit($1, $2, $3)")
                .bind(bucket)
                .bind(subject)
                .bind(limit)
                .fetch_one(pool)
                .await
                .map_err(map_sqlx_error)?;
        Ok(allowed)
    }
}

fn ip_key(ip: IpAddr) -> String {
    format!("ip:{ip}")
}

fn email_key(email: &str) -> String {
    let normalized = email.trim().to_lowercase();
    format!("email:{}", hash_opaque_token(&normalized))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_key_is_hashed_and_case_insensitive() {
        let key = email_key("  User@Example.com ");
        assert!(key.starts_with("email:"));
        assert_eq!(key.len(), "email:".len() + 64);
        assert_eq!(key, email_key("user@example.com"));
        assert_ne!(key, email_key("other@example.com"));
        assert!(!key.contains("example.com"));
    }

    #[test]
    fn ip_key_is_stable() {
        let ip = IpAddr::V4(std::net::Ipv4Addr::new(203, 0, 113, 7));
        assert_eq!(ip_key(ip), "ip:203.0.113.7");
    }

    #[test]
    fn default_limits_are_positive() {
        let limits = AuthRateLimits::default();
        assert!(limits.register_ip > 0);
        assert!(limits.login_ip > 0);
        assert!(limits.login_email > 0);
        assert!(limits.verify_ip > 0);
        assert!(limits.refresh_ip > 0);
        assert!(limits.reset_request_ip > 0);
        assert!(limits.reset_request_email > 0);
        assert!(limits.reset_confirm_ip > 0);
    }
}
