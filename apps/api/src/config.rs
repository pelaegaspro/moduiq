use std::env;
use std::fmt;
use std::net::SocketAddr;

use url::Url;

pub const AUTH_ROLE: &str = "moduiq_auth";
pub const RUNTIME_ROLE: &str = "moduiq_runtime";

#[derive(Clone)]
pub struct AppConfig {
    pub auth_database_url: String,
    pub runtime_database_url: String,
    pub hmac_key_id: String,
    pub hmac_secret_bytes: Vec<u8>,
    pub bind_addr: SocketAddr,
    pub cors_allow_origin: String,
    /// Public base URL of this API, used as the OAuth issuer in MCP discovery metadata.
    pub oauth_issuer: String,
    /// Number of trusted reverse proxy hops that append `X-Forwarded-For`.
    /// `0` means use the direct connection IP and ignore forwarded headers.
    pub trusted_proxy_hops: usize,
}

// Redact credentials and secrets from any Debug output.
impl fmt::Debug for AppConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AppConfig")
            .field("auth_database_url", &"[REDACTED]")
            .field("runtime_database_url", &"[REDACTED]")
            .field("hmac_key_id", &self.hmac_key_id)
            .field("hmac_secret_bytes", &"[REDACTED]")
            .field("bind_addr", &self.bind_addr)
            .field("cors_allow_origin", &self.cors_allow_origin)
            .field("oauth_issuer", &self.oauth_issuer)
            .field("trusted_proxy_hops", &self.trusted_proxy_hops)
            .finish()
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("missing required environment variable: {0}")]
    MissingVar(&'static str),
    #[error("invalid environment variable {name}: {reason}")]
    InvalidVar { name: &'static str, reason: &'static str },
}

impl AppConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        let auth_url = required_var("AUTH_DATABASE_URL")?;
        let runtime_url = required_var("RUNTIME_DATABASE_URL")?;
        let hmac_key_id = required_var("HMAC_KEY_ID")?;
        let hmac_secret_hex = required_var("HMAC_SECRET_KEY")?;
        let bind_addr_raw =
            env::var("API_BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:8080".to_string());
        let cors_allow_origin =
            env::var("CORS_ALLOW_ORIGIN").unwrap_or_else(|_| "http://localhost:3000".to_string());

        let mut cfg = Self::validate(
            auth_url,
            runtime_url,
            hmac_key_id,
            hmac_secret_hex,
            bind_addr_raw,
            cors_allow_origin,
        )?;

        if let Ok(raw) = env::var("TRUSTED_PROXY_HOPS") {
            cfg.trusted_proxy_hops =
                parse_trusted_proxy_hops(&raw).ok_or(ConfigError::InvalidVar {
                    name: "TRUSTED_PROXY_HOPS",
                    reason: "must be an integer from 0 to 5",
                })?;
        }

        if let Ok(raw) = env::var("OAUTH_ISSUER") {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                cfg.oauth_issuer = normalize_issuer(trimmed).ok_or(ConfigError::InvalidVar {
                    name: "OAUTH_ISSUER",
                    reason: "must be an http(s) URL without query or fragment",
                })?;
            }
        }

        Ok(cfg)
    }

    pub fn validate(
        auth_database_url: String,
        runtime_database_url: String,
        hmac_key_id: String,
        hmac_secret_hex: String,
        bind_addr_raw: String,
        cors_allow_origin: String,
    ) -> Result<Self, ConfigError> {
        validate_db_url("AUTH_DATABASE_URL", &auth_database_url, AUTH_ROLE)?;
        validate_db_url("RUNTIME_DATABASE_URL", &runtime_database_url, RUNTIME_ROLE)?;

        if hmac_key_id.is_empty()
            || hmac_key_id.len() > 64
            || !hmac_key_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return Err(ConfigError::InvalidVar {
                name: "HMAC_KEY_ID",
                reason: "must be 1..=64 ASCII alphanumeric, underscore, or hyphen characters",
            });
        }

        let hmac_secret_bytes = hex::decode(hmac_secret_hex.trim()).map_err(|_| {
            ConfigError::InvalidVar {
                name: "HMAC_SECRET_KEY",
                reason: "must be valid hexadecimal",
            }
        })?;
        if hmac_secret_bytes.len() < 32 {
            return Err(ConfigError::InvalidVar {
                name: "HMAC_SECRET_KEY",
                reason: "must decode to at least 32 bytes (64 hex chars)",
            });
        }

        let bind_addr: SocketAddr = bind_addr_raw.parse().map_err(|_| ConfigError::InvalidVar {
            name: "API_BIND_ADDR",
            reason: "must be a valid socket address (e.g. 127.0.0.1:8080)",
        })?;

        Ok(Self {
            auth_database_url,
            runtime_database_url,
            hmac_key_id,
            hmac_secret_bytes,
            bind_addr,
            cors_allow_origin,
            oauth_issuer: format!("http://{bind_addr}"),
            trusted_proxy_hops: 0,
        })
    }
}

fn normalize_issuer(raw: &str) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    if url.host_str().is_none() || url.query().is_some() || url.fragment().is_some() {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    Some(url.as_str().trim_end_matches('/').to_string())
}

fn parse_trusted_proxy_hops(raw: &str) -> Option<usize> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Some(0);
    }
    let hops: usize = trimmed.parse().ok()?;
    (hops <= 5).then_some(hops)
}

fn required_var(name: &'static str) -> Result<String, ConfigError> {
    let val = env::var(name).map_err(|_| ConfigError::MissingVar(name))?;
    if val.trim().is_empty() {
        return Err(ConfigError::MissingVar(name));
    }
    Ok(val)
}

fn validate_db_url(
    var_name: &'static str,
    raw_url: &str,
    expected_role: &'static str,
) -> Result<(), ConfigError> {
    let parsed = Url::parse(raw_url).map_err(|_| ConfigError::InvalidVar {
        name: var_name,
        reason: "must be a valid PostgreSQL connection URL",
    })?;

    match parsed.scheme() {
        "postgres" | "postgresql" => {}
        _ => {
            return Err(ConfigError::InvalidVar {
                name: var_name,
                reason: "scheme must be postgres:// or postgresql://",
            });
        }
    }

    if parsed.username() != expected_role {
        return Err(ConfigError::InvalidVar {
            name: var_name,
            reason: "URL username does not match the required least-privilege role",
        });
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD_KEY: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn valid_args() -> (String, String, String, String, String, String) {
        (
            "postgresql://moduiq_auth:pw@host-pooler.example/neondb?sslmode=require".into(),
            "postgresql://moduiq_runtime:pw@host-pooler.example/neondb?sslmode=require".into(),
            "k_2026_12_a".into(),
            GOOD_KEY.into(),
            "127.0.0.1:8080".into(),
            "http://localhost:3000".into(),
        )
    }

    #[test]
    fn accepts_valid_config_and_redacts_debug() {
        let (a, r, kid, sec, addr, cors) = valid_args();
        let cfg = AppConfig::validate(a, r, kid, sec, addr, cors).expect("should validate");
        let dbg = format!("{cfg:?}");
        assert!(!dbg.contains(GOOD_KEY));
        assert!(!dbg.contains("moduiq_auth:pw"));
        assert!(!dbg.contains("moduiq_runtime:pw"));
        assert!(dbg.contains("[REDACTED]"));
    }

    #[test]
    fn rejects_owner_or_swapped_role_urls() {
        let (_, r, kid, sec, addr, cors) = valid_args();
        let err = AppConfig::validate(
            "postgresql://neondb_owner:pw@host/neondb".into(),
            r.clone(),
            kid.clone(),
            sec.clone(),
            addr.clone(),
            cors.clone(),
        )
        .unwrap_err();
        assert!(err.to_string().contains("AUTH_DATABASE_URL"));

        let err2 = AppConfig::validate(
            r.clone(),
            r,
            kid,
            sec,
            addr,
            cors,
        )
        .unwrap_err();
        assert!(err2.to_string().contains("AUTH_DATABASE_URL"));
    }

    #[test]
    fn trusted_proxy_hops_are_bounded() {
        assert_eq!(parse_trusted_proxy_hops("0"), Some(0));
        assert_eq!(parse_trusted_proxy_hops(" 1 "), Some(1));
        assert_eq!(parse_trusted_proxy_hops("5"), Some(5));
        assert_eq!(parse_trusted_proxy_hops(""), Some(0));
        assert_eq!(parse_trusted_proxy_hops("6"), None);
        assert_eq!(parse_trusted_proxy_hops("-1"), None);
        assert_eq!(parse_trusted_proxy_hops("proxy"), None);
    }

    #[test]
    fn rejects_short_or_invalid_hmac_key_without_leaking() {
        let (a, r, kid, _, addr, cors) = valid_args();
        let bad = "not-hex-secret-value";
        let err = AppConfig::validate(a.clone(), r.clone(), kid.clone(), bad.into(), addr.clone(), cors.clone())
            .unwrap_err();
        assert!(!err.to_string().contains(bad));

        let short = "0123456789abcdef";
        let err2 = AppConfig::validate(a, r, kid, short.into(), addr, cors).unwrap_err();
        assert!(!err2.to_string().contains(short));
    }
}
