use argon2::password_hash::rand_core::OsRng as ArgonOsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::{Duration, Utc};
use hmac::{Hmac, Mac};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

type HmacSha256 = Hmac<Sha256>;

pub const ACCESS_TOKEN_TTL_MINUTES: i64 = 15;
pub const REFRESH_TOKEN_TTL_DAYS: i64 = 30;
pub const EMAIL_VERIFY_TTL_HOURS: i64 = 24;
pub const PASSWORD_RESET_TTL_MINUTES: i64 = 60;
pub const INVITE_TTL_DAYS: i64 = 7;
pub const DB_CTX_TTL_SECS: i64 = 60;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccessTokenClaims {
    pub sub: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tid: Option<Uuid>,
    pub iat: i64,
    pub exp: i64,
    pub jti: Uuid,
}

/// Derive a domain-separated HS256 key for access JWTs from the configured HMAC secret.
pub fn derive_jwt_key(hmac_secret_bytes: &[u8]) -> Vec<u8> {
    let mut mac =
        HmacSha256::new_from_slice(hmac_secret_bytes).expect("HMAC accepts any key length");
    mac.update(b"moduiq|access-jwt|v1");
    mac.finalize().into_bytes().to_vec()
}

/// Compute the HMAC-SHA256 hex signature expected by `security.begin_context(...)`.
/// Format matches `004_platform_security_enforcement.sql`:
/// `v1|user|{user_id}|{tenant_id}|{exp}`
pub fn sign_user_context(
    hmac_secret_bytes: &[u8],
    user_id: Uuid,
    tenant_id: Uuid,
    exp: i64,
) -> String {
    let payload = format!("v1|user|{user_id}|{tenant_id}|{exp}");
    let mut mac =
        HmacSha256::new_from_slice(hmac_secret_bytes).expect("HMAC accepts any key length");
    mac.update(payload.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
    let salt = SaltString::generate(&mut ArgonOsRng);
    let hash = Argon2::default().hash_password(password.as_bytes(), &salt)?;
    Ok(hash.to_string())
}

pub fn verify_password(password: &str, password_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(password_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Generate a 256-bit opaque token encoded as URL-safe base64 (no padding).
pub fn generate_opaque_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// SHA-256 hex digest stored in DB (`token_hash` columns).
pub fn hash_opaque_token(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    hex::encode(digest)
}

pub fn mint_access_token(
    jwt_secret: &[u8],
    user_id: Uuid,
    tenant_id: Option<Uuid>,
) -> Result<String, jsonwebtoken::errors::Error> {
    let now = Utc::now();
    let claims = AccessTokenClaims {
        sub: user_id,
        tid: tenant_id,
        iat: now.timestamp(),
        exp: (now + Duration::minutes(ACCESS_TOKEN_TTL_MINUTES)).timestamp(),
        jti: Uuid::new_v4(),
    };
    encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(jwt_secret),
    )
}

pub fn verify_access_token(
    jwt_secret: &[u8],
    token: &str,
) -> Result<AccessTokenClaims, jsonwebtoken::errors::Error> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = true;
    validation.required_spec_claims.insert("sub".to_string());
    validation.required_spec_claims.insert("exp".to_string());
    let data = decode::<AccessTokenClaims>(
        token,
        &DecodingKey::from_secret(jwt_secret),
        &validation,
    )?;
    Ok(data.claims)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_hash_and_verify_round_trip() {
        let hash = hash_password("StrongTestPass!2026").unwrap();
        assert!(verify_password("StrongTestPass!2026", &hash));
        assert!(!verify_password("WrongPassword!", &hash));
    }

    #[test]
    fn context_signature_is_64_lowercase_hex_and_sensitive() {
        let key = vec![0x42u8; 32];
        let u = Uuid::new_v4();
        let t = Uuid::new_v4();
        let s1 = sign_user_context(&key, u, t, 1_800_000_000);
        let s2 = sign_user_context(&key, u, t, 1_800_000_001);
        assert_eq!(s1.len(), 64);
        assert_ne!(s1, s2);
    }

    #[test]
    fn jwt_round_trip_and_tamper_rejected() {
        let key = derive_jwt_key(&[0x11u8; 32]);
        let u = Uuid::new_v4();
        let t = Uuid::new_v4();
        let tok = mint_access_token(&key, u, Some(t)).unwrap();
        let claims = verify_access_token(&key, &tok).unwrap();
        assert_eq!(claims.sub, u);
        assert_eq!(claims.tid, Some(t));

        let wrong_key = derive_jwt_key(&[0x22u8; 32]);
        assert!(verify_access_token(&wrong_key, &tok).is_err());
    }
}
