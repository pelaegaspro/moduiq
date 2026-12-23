use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use url::Url;
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;

type HmacSha256 = Hmac<Sha256>;

const MAX_DOC_BYTES: i64 = 10 * 1024 * 1024;
const PRESIGN_EXPIRES_SECS: u64 = 300;
const ALLOWED_MIME_TYPES: &[&str] = &[
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
    "text/plain",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

#[derive(Clone)]
struct S3Config {
    endpoint: Url,
    region: String,
    bucket: String,
    access_key: String,
    secret_key: String,
}

fn load_s3_config() -> Result<S3Config, AppError> {
    let endpoint_raw = std::env::var("AWS_ENDPOINT_URL_S3")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| AppError::service_unavailable("Document storage endpoint is not configured."))?;
    let endpoint = Url::parse(endpoint_raw.trim())
        .map_err(|_| AppError::service_unavailable("Document storage endpoint is invalid."))?;
    if endpoint.scheme() != "https" {
        return Err(AppError::service_unavailable("Document storage endpoint must use HTTPS."));
    }
    let region = std::env::var("AWS_REGION")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "eu-central-1".to_string());
    let bucket = std::env::var("STORAGE_BUCKET_NAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "moduiq-documents".to_string());
    let access_key = std::env::var("AWS_ACCESS_KEY_ID")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| AppError::service_unavailable("Document storage credentials are not configured."))?;
    let secret_key = std::env::var("AWS_SECRET_ACCESS_KEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| AppError::service_unavailable("Document storage credentials are not configured."))?;

    Ok(S3Config {
        endpoint,
        region,
        bucket,
        access_key,
        secret_key,
    })
}

fn rfc3986_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push('%');
                out.push_str(&format!("{b:02X}"));
            }
        }
    }
    out
}

fn encode_key_path(key: &str) -> String {
    key.split('/')
        .map(rfc3986_encode)
        .collect::<Vec<_>>()
        .join("/")
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// Pure-Rust AWS SigV4 path-style presigned URL generator for Neon Object Storage.
fn presign_s3_url(cfg: &S3Config, method: &str, object_key: &str, expires_secs: u64) -> Result<String, AppError> {
    let now = Utc::now();
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();

    let host = match (cfg.endpoint.host_str(), cfg.endpoint.port()) {
        (Some(h), Some(p)) => format!("{h}:{p}"),
        (Some(h), None) => h.to_string(),
        _ => return Err(AppError::internal()),
    };

    let base_path = cfg.endpoint.path().trim_end_matches('/');
    let canonical_uri = format!(
        "{}/{}/{}",
        base_path,
        rfc3986_encode(&cfg.bucket),
        encode_key_path(object_key)
    );

    let scope = format!("{date_stamp}/{}/s3/aws4_request", cfg.region);
    let credential = format!("{}/{scope}", cfg.access_key);

    let mut params = BTreeMap::new();
    params.insert("X-Amz-Algorithm", "AWS4-HMAC-SHA256".to_string());
    params.insert("X-Amz-Credential", credential);
    params.insert("X-Amz-Date", amz_date.clone());
    params.insert("X-Amz-Expires", expires_secs.to_string());
    params.insert("X-Amz-SignedHeaders", "host".to_string());

    let canonical_query = params
        .iter()
        .map(|(k, v)| format!("{}={}", rfc3986_encode(k), rfc3986_encode(v)))
        .collect::<Vec<_>>()
        .join("&");

    let canonical_headers = format!("host:{host}\n");
    let canonical_request = format!(
        "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\nhost\nUNSIGNED-PAYLOAD"
    );

    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(format!("AWS4{}", cfg.secret_key).as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, cfg.region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let scheme = cfg.endpoint.scheme();
    Ok(format!(
        "{scheme}://{host}{canonical_uri}?{canonical_query}&X-Amz-Signature={signature}"
    ))
}

fn sanitize_filename(raw: &str) -> String {
    let base = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("document")
        .trim();
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(['_', '.']);
    if trimmed.is_empty() {
        "document".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct DocumentDto {
    pub id: Uuid,
    pub tenant_id: Uuid,
    pub lead_id: Option<Uuid>,
    pub file_name: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub doc_type: String,
    pub is_verified: bool,
    pub expiry_date: Option<NaiveDate>,
    pub extracted_json: Value,
    pub uploaded_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListDocumentsQuery {
    pub lead_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct CreateUploadUrlRequest {
    pub lead_id: Option<Uuid>,
    pub file_name: String,
    pub content_type: String,
    pub size_bytes: i64,
    #[serde(default = "default_doc_type")]
    pub doc_type: String,
    #[serde(default)]
    pub is_verified: bool,
    pub expiry_date: Option<String>,
    #[serde(default = "default_obj")]
    pub extracted_json: Value,
}

fn default_doc_type() -> String {
    "General Document".to_string()
}

fn default_obj() -> Value {
    json!({})
}

#[derive(Debug, Serialize)]
pub struct UploadUrlResponse {
    pub document: DocumentDto,
    pub upload_url: String,
    pub expires_in: u64,
}

#[derive(Debug, Serialize)]
pub struct DownloadUrlResponse {
    pub id: Uuid,
    pub file_name: String,
    pub download_url: String,
    pub expires_in: u64,
}

const DOC_COLUMNS: &str = "\
    id, tenant_id, lead_id, file_name, content_type, size_bytes, \
    doc_type, is_verified, expiry_date, extracted_json, uploaded_by, created_at, updated_at";

pub async fn list_documents(
    State(state): State<AppState>,
    user: TenantUser,
    Query(query): Query<ListDocumentsQuery>,
) -> Result<Json<Vec<DocumentDto>>, AppError> {
    let tid = user.tenant_id;
    let lead_id = query.lead_id;
    let sql = format!(
        "SELECT {DOC_COLUMNS} FROM crm.documents \
         WHERE tenant_id = $1 AND deleted_at IS NULL \
           AND ($2::uuid IS NULL OR lead_id = $2) \
         ORDER BY created_at DESC LIMIT 200"
    );

    let docs = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let rows = sqlx::query_as::<_, DocumentDto>(&sql)
                .bind(tid)
                .bind(lead_id)
                .fetch_all(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(docs))
}

pub async fn create_upload_url(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateUploadUrlRequest>,
) -> Result<(StatusCode, Json<UploadUrlResponse>), AppError> {
    let cfg = load_s3_config()?;
    let content_type = req.content_type.trim().to_lowercase();
    if !ALLOWED_MIME_TYPES.contains(&content_type.as_str()) {
        return Err(AppError::bad_request(
            "Unsupported file type. Upload PDF, PNG, JPG, WebP, TXT, CSV, XLSX, or DOCX.",
        ));
    }
    if req.size_bytes <= 0 || req.size_bytes > MAX_DOC_BYTES {
        return Err(AppError::bad_request("File size must be between 1 byte and 10 MB."));
    }
    let clean_name = sanitize_filename(&req.file_name);
    let expiry_date = match req.expiry_date.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(
            NaiveDate::parse_from_str(raw, "%Y-%m-%d")
                .map_err(|_| AppError::bad_request("Expiry date must be YYYY-MM-DD."))?,
        ),
        None => None,
    };
    let doc_type = {
        let t = req.doc_type.trim();
        if t.is_empty() {
            "General Document".to_string()
        } else {
            t.chars().take(60).collect()
        }
    };
    let extracted_json = if req.extracted_json.is_object() {
        req.extracted_json
    } else {
        json!({})
    };

    let doc_id = Uuid::new_v4();
    let tid = user.tenant_id;
    let uid = user.user_id;
    let object_key = format!("tenants/{tid}/{doc_id}/{clean_name}");
    let upload_url = presign_s3_url(&cfg, "PUT", &object_key, PRESIGN_EXPIRES_SECS)?;

    let sql = format!(
        "INSERT INTO crm.documents \
         (id, tenant_id, lead_id, file_name, content_type, size_bytes, object_key, \
          doc_type, is_verified, expiry_date, extracted_json, uploaded_by) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) \
         RETURNING {DOC_COLUMNS}"
    );

    let key_for_audit = object_key.clone();
    let doc = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:write')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            // Confirm any linked lead exists in the caller's tenant (prevents cross-tenant FK linkage).
            if let Some(lid) = req.lead_id {
                let exists: Option<Uuid> = sqlx::query_scalar(
                    "SELECT id FROM crm.leads WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL",
                )
                .bind(lid)
                .bind(tid)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
                if exists.is_none() {
                    return Err(AppError::not_found());
                }
            }

            // Verify storage quota before inserting metadata row.
            let quota: Option<i64> = sqlx::query_scalar(
                "SELECT storage_quota_bytes FROM platform.subscriptions WHERE tenant_id = $1",
            )
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            let used: i64 = sqlx::query_scalar(
                "SELECT COALESCE(SUM(quantity), 0)::bigint FROM platform.usage_events \
                 WHERE tenant_id = $1 AND metric = 'storage_bytes'",
            )
            .bind(tid)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            if let Some(limit) = quota {
                if used + req.size_bytes > limit {
                    return Err(AppError::forbidden());
                }
            }

            let row = sqlx::query_as::<_, DocumentDto>(&sql)
                .bind(doc_id)
                .bind(tid)
                .bind(req.lead_id)
                .bind(&clean_name)
                .bind(&content_type)
                .bind(req.size_bytes)
                .bind(&object_key)
                .bind(&doc_type)
                .bind(req.is_verified)
                .bind(expiry_date)
                .bind(&extracted_json)
                .bind(uid)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.record_storage_usage($1, $2)")
                .bind(req.size_bytes)
                .bind(format!("doc:{doc_id}"))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            sqlx::query("SELECT security.write_crm_audit('document.create', 'document', $1, $2, NULL)")
                .bind(doc_id.to_string())
                .bind(json!({
                    "file_name": row.file_name,
                    "doc_type": row.doc_type,
                    "size_bytes": row.size_bytes,
                    "key_prefix": key_for_audit.chars().take(48).collect::<String>()
                }))
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            Ok(row)
        })
    })
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(UploadUrlResponse {
            document: doc,
            upload_url,
            expires_in: PRESIGN_EXPIRES_SECS,
        }),
    ))
}

pub async fn get_download_url(
    State(state): State<AppState>,
    user: TenantUser,
    Path(doc_id): Path<Uuid>,
) -> Result<Json<DownloadUrlResponse>, AppError> {
    let cfg = load_s3_config()?;
    let tid = user.tenant_id;

    let row: Option<(String, String)> = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:read')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let found: Option<(String, String)> = sqlx::query_as(
                "SELECT file_name, object_key FROM crm.documents \
                 WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL",
            )
            .bind(doc_id)
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(found)
        })
    })
    .await?;

    let (file_name, object_key) = row.ok_or_else(AppError::not_found)?;
    let download_url = presign_s3_url(&cfg, "GET", &object_key, PRESIGN_EXPIRES_SECS)?;

    Ok(Json(DownloadUrlResponse {
        id: doc_id,
        file_name,
        download_url,
        expires_in: PRESIGN_EXPIRES_SECS,
    }))
}

pub async fn delete_document(
    State(state): State<AppState>,
    user: TenantUser,
    Path(doc_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let tid = user.tenant_id;
    let uid = user.user_id;

    let affected = with_tenant_tx(&state, uid, tid, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.require_permission('leads:delete')")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            let updated = sqlx::query(
                "UPDATE crm.documents \
                 SET deleted_at = NOW(), deleted_by = $2, deleted_by_actor_type = 'human' \
                 WHERE id = $1 AND tenant_id = $3 AND deleted_at IS NULL",
            )
            .bind(doc_id)
            .bind(uid)
            .bind(tid)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .rows_affected();

            if updated > 0 {
                sqlx::query(
                    "SELECT security.write_crm_audit('document.soft_delete', 'document', $1, '{}'::jsonb, NULL)",
                )
                .bind(doc_id.to_string())
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            }
            Ok(updated)
        })
    })
    .await?;

    if affected == 0 {
        return Err(AppError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}
