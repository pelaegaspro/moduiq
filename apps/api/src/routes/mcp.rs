use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration as StdDuration, Instant};

use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;
use crate::security::{generate_opaque_token, hash_opaque_token};

const TOOL_CALL_RATE_WINDOW: StdDuration = StdDuration::from_secs(60);
const MAX_TRACKED_RATE_KEYS: usize = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpRateLimitKind {
    Token,
    Workspace,
}

/// Simple in-memory per-token and per-workspace limits for MCP `tools/call`.
/// Fails closed: a poisoned lock, a full key table, or an exhausted bucket rejects the call.
pub struct McpRateLimiter {
    token_limit: usize,
    workspace_limit: usize,
    state: Mutex<RateState>,
}

struct RateState {
    per_token: HashMap<Uuid, VecDeque<Instant>>,
    per_workspace: HashMap<Uuid, VecDeque<Instant>>,
}

impl McpRateLimiter {
    pub fn new(token_per_min: usize, workspace_per_min: usize) -> Self {
        Self {
            token_limit: token_per_min,
            workspace_limit: workspace_per_min,
            state: Mutex::new(RateState {
                per_token: HashMap::new(),
                per_workspace: HashMap::new(),
            }),
        }
    }

    pub fn default_limits() -> Self {
        Self::new(60, 300)
    }

    pub fn token_limit(&self) -> usize {
        self.token_limit
    }

    pub fn workspace_limit(&self) -> usize {
        self.workspace_limit
    }

    pub fn check_tool_call(
        &self,
        token_id: Uuid,
        tenant_id: Uuid,
    ) -> Result<(), McpRateLimitKind> {
        let Ok(mut state) = self.state.lock() else {
            tracing::error!("MCP rate limiter lock is poisoned; rejecting call");
            return Err(McpRateLimitKind::Token);
        };
        let now = Instant::now();
        // Check both buckets before recording, so a workspace rejection does not
        // burn the caller's token budget.
        if !has_capacity(
            &mut state.per_token,
            token_id,
            self.token_limit,
            now,
        ) {
            return Err(McpRateLimitKind::Token);
        }
        if !has_capacity(
            &mut state.per_workspace,
            tenant_id,
            self.workspace_limit,
            now,
        ) {
            return Err(McpRateLimitKind::Workspace);
        }
        state.per_token.entry(token_id).or_default().push_back(now);
        state
            .per_workspace
            .entry(tenant_id)
            .or_default()
            .push_back(now);
        Ok(())
    }
}

fn has_capacity<K: Eq + std::hash::Hash>(
    map: &mut HashMap<K, VecDeque<Instant>>,
    key: K,
    limit: usize,
    now: Instant,
) -> bool {
    if !map.contains_key(&key) && map.len() >= MAX_TRACKED_RATE_KEYS {
        map.retain(|_, q| {
            q.back()
                .is_some_and(|t| now.saturating_duration_since(*t) < TOOL_CALL_RATE_WINDOW)
        });
        if map.len() >= MAX_TRACKED_RATE_KEYS {
            return false;
        }
    }
    let queue = map.entry(key).or_default();
    while let Some(&oldest) = queue.front() {
        if now.saturating_duration_since(oldest) >= TOOL_CALL_RATE_WINDOW {
            queue.pop_front();
        } else {
            break;
        }
    }
    queue.len() < limit
}

pub const ALLOWED_MCP_SCOPES: &[&str] = &[
    "leads:read",
    "leads:write",
    "tasks:read",
    "tasks:write",
    "modules:read",
    "modules:write",
    "marketplace:read",
];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct McpTokenDto {
    pub id: Uuid,
    pub user_id: Uuid,
    pub name: String,
    pub token_prefix: String,
    pub scopes: Vec<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateMcpTokenRequest {
    pub name: String,
    pub scopes: Vec<String>,
    pub expires_in_days: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct CreateMcpTokenResponse {
    pub id: Uuid,
    pub name: String,
    pub token_prefix: String,
    /// Returned ONLY once at creation time. Store securely; DB keeps SHA-256 hash only.
    pub token: String,
    pub scopes: Vec<String>,
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    #[serde(default)]
    pub id: Value,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Clone)]
pub(crate) struct McpPrincipal {
    pub(crate) token_id: Uuid,
    pub(crate) tenant_id: Uuid,
    pub(crate) user_id: Uuid,
    pub(crate) scopes: Vec<String>,
}

fn rpc_ok(id: Value, result: Value) -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result
        })),
    )
        .into_response()
}

fn rpc_err(id: Value, code: i64, message: impl Into<String>) -> Response {
    (
        StatusCode::OK,
        Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": code,
                "message": message.into()
            }
        })),
    )
        .into_response()
}

fn tool_text_result(val: Value, is_error: bool) -> Value {
    json!({
        "content": [{
            "type": "text",
            "text": serde_json::to_string_pretty(&val).unwrap_or_else(|_| val.to_string())
        }],
        "isError": is_error
    })
}

/// RFC 9728 OAuth 2.1 Protected Resource Metadata for MCP client discovery.
pub async fn oauth_protected_resource(State(state): State<AppState>) -> Json<Value> {
    let issuer = state.config.oauth_issuer.trim_end_matches('/');
    let web = state.config.cors_allow_origin.trim_end_matches('/');
    Json(json!({
        "resource": format!("{issuer}/mcp"),
        "authorization_servers": [issuer],
        "bearer_methods_supported": ["header"],
        "scopes_supported": ALLOWED_MCP_SCOPES,
        "resource_documentation": format!("{web}/settings/mcp")
    }))
}

/// Lists scoped MCP token metadata for the active tenant (requires `mcp:manage`). Never exposes hashes.
pub async fn list_tokens(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<Vec<McpTokenDto>>, AppError> {
    let tokens = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let rows = sqlx::query_as::<_, McpTokenDto>(
                "SELECT id, user_id, name, token_prefix, scopes, expires_at, \
                        last_used_at, revoked_at, created_at \
                 FROM security.list_mcp_tokens()",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(rows)
        })
    })
    .await?;

    Ok(Json(tokens))
}

/// Creates a new revocable scoped PAT for `POST /mcp` (raw token returned ONCE).
pub async fn create_token(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateMcpTokenRequest>,
) -> Result<(StatusCode, Json<CreateMcpTokenResponse>), AppError> {
    let name = req.name.trim().to_string();
    if name.is_empty() || name.len() > 80 {
        return Err(AppError::bad_request("Token name must be 1..=80 characters."));
    }
    if req.scopes.is_empty() {
        return Err(AppError::bad_request("Select at least one MCP scope."));
    }
    let mut clean_scopes = Vec::new();
    for s in &req.scopes {
        let trimmed = s.trim();
        if !ALLOWED_MCP_SCOPES.contains(&trimmed) {
            return Err(AppError::bad_request(format!("Invalid MCP scope '{trimmed}'.")));
        }
        if !clean_scopes.contains(&trimmed.to_string()) {
            clean_scopes.push(trimmed.to_string());
        }
    }

    let expires_at = req.expires_in_days.map(|days| {
        let clamped = days.clamp(1, 365);
        Utc::now() + Duration::days(clamped)
    });

    let raw_secret = format!("miq_mcp_{}", generate_opaque_token());
    let token_prefix = raw_secret.chars().take(16).collect::<String>();
    let token_hash = hash_opaque_token(&raw_secret);

    let name_clone = name.clone();
    let prefix_clone = token_prefix.clone();
    let scopes_clone = clean_scopes.clone();

    let id: Uuid = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let id: Uuid = sqlx::query_scalar(
                "SELECT security.create_mcp_token($1, $2, $3, $4, $5)",
            )
            .bind(&name_clone)
            .bind(&prefix_clone)
            .bind(&token_hash)
            .bind(&scopes_clone)
            .bind(expires_at)
            .fetch_one(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;
            Ok(id)
        })
    })
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(CreateMcpTokenResponse {
            id,
            name,
            token_prefix,
            token: raw_secret,
            scopes: clean_scopes,
            expires_at,
        }),
    ))
}

/// Immediately revokes an MCP token for the active tenant.
pub async fn revoke_token(
    State(state): State<AppState>,
    user: TenantUser,
    Path(token_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let revoked: bool = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let ok: bool = sqlx::query_scalar("SELECT security.revoke_mcp_token($1)")
                .bind(token_id)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(ok)
        })
    })
    .await?;

    if !revoked {
        return Err(AppError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn authenticate_mcp(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<McpPrincipal, AppError> {
    let auth_header = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(AppError::unauthorized)?;

    let raw_token = auth_header
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|t| (t.starts_with("miq_mcp_") || t.starts_with("miq_oat_")) && t.len() >= 24)
        .ok_or_else(AppError::unauthorized)?;

    let token_hash = hash_opaque_token(raw_token);

    let row: Option<(Uuid, Uuid, Uuid, Vec<String>, String)> = sqlx::query_as(
        "SELECT token_id, tenant_id, user_id, scopes, token_prefix \
         FROM security.lookup_mcp_token($1)",
    )
    .bind(&token_hash)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(map_sqlx_error)?;

    let (token_id, tenant_id, user_id, scopes, _) = row.ok_or_else(AppError::unauthorized)?;

    // Best-effort touch last_used_at on auth_pool (do not fail the request if timestamp update races)
    let _ = sqlx::query("SELECT security.touch_mcp_token_used($1)")
        .bind(token_id)
        .execute(&state.auth_pool)
        .await;

    Ok(McpPrincipal {
        token_id,
        tenant_id,
        user_id,
        scopes,
    })
}

fn validate_origin(state: &AppState, headers: &HeaderMap) -> Result<(), AppError> {
    if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if origin != state.config.cors_allow_origin {
            return Err(AppError::forbidden());
        }
    }
    Ok(())
}

fn build_tool_catalog(scopes: &[String]) -> Vec<Value> {
    let has = |s: &str| scopes.iter().any(|x| x == s);
    let mut tools = Vec::new();

    if has("leads:read") {
        tools.push(json!({
            "name": "list_leads",
            "description": "List active CRM leads/records in the authorized ModuIQ workspace (excludes archived rows).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "stage": { "type": "string" },
                    "q": { "type": "string" }
                },
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "get_lead",
            "description": "Fetch a single active CRM lead by UUID.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
    }

    if has("leads:write") {
        tools.push(json!({
            "name": "create_lead",
            "description": "Create a new CRM lead inside the authorized workspace (logged with actor_type='mcp_client').",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "full_name": { "type": "string" },
                    "phone": { "type": "string" },
                    "company_name": { "type": "string" },
                    "source": { "type": "string", "enum": ["whatsapp", "meta_ads", "website", "manual", "referral"] },
                    "stage": { "type": "string", "enum": ["new", "qualified", "proposal", "negotiation", "won", "lost"] },
                    "estimated_value_aed": { "type": "number" },
                    "notes": { "type": "string" }
                },
                "required": ["full_name"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "update_lead",
            "description": "Edit an active CRM lead's contact fields, source, notes, or estimated value. Does not change the pipeline stage (use move_lead_stage).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "full_name": { "type": "string" },
                    "phone": { "type": "string" },
                    "email": { "type": "string" },
                    "company_name": { "type": "string" },
                    "source": { "type": "string", "enum": ["whatsapp", "meta_ads", "website", "manual", "referral"] },
                    "estimated_value_aed": { "type": "number" },
                    "notes": { "type": "string" },
                    "expected_updated_at": {
                        "type": "string",
                        "description": "The updated_at value read from get_lead/list_leads. Stale values are rejected with a conflict error."
                    }
                },
                "required": ["id", "expected_updated_at"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "move_lead_stage",
            "description": "Move an active CRM lead to a new pipeline stage and record the change in its activity log.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "lead_id": { "type": "string" },
                    "stage": { "type": "string", "enum": ["new", "qualified", "proposal", "negotiation", "won", "lost"] },
                    "expected_updated_at": {
                        "type": "string",
                        "description": "The updated_at value read from get_lead/list_leads. Stale values are rejected with a conflict error."
                    }
                },
                "required": ["lead_id", "stage", "expected_updated_at"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "propose_archive_lead",
            "description": "Submit a Human-in-the-Loop (HITL) approval request to archive (soft-delete) a lead. Never deletes directly.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "lead_id": { "type": "string" },
                    "reason": { "type": "string" }
                },
                "required": ["lead_id", "reason"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": true,
                "idempotentHint": false,
                "openWorldHint": false
            }
        }));
    }

    if has("tasks:read") {
        tools.push(json!({
            "name": "list_tasks",
            "description": "List active follow-up tasks in the authorized workspace.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string", "enum": ["open", "in_progress", "done"] }
                },
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
    }

    if has("tasks:write") {
        tools.push(json!({
            "name": "create_task",
            "description": "Create a follow-up task in the authorized workspace.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "priority": { "type": "string", "enum": ["low", "medium", "high", "urgent"] },
                    "lead_id": { "type": "string" },
                    "description": { "type": "string" }
                },
                "required": ["title"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "complete_task",
            "description": "Mark a follow-up task as done.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task_id": { "type": "string" },
                    "expected_updated_at": {
                        "type": "string",
                        "description": "The updated_at value read from list_tasks. Stale values are rejected with a conflict error."
                    }
                },
                "required": ["task_id", "expected_updated_at"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
    }

    if has("modules:read") {
        tools.push(json!({
            "name": "list_active_modules",
            "description": "List active v2.0 declarative modules (public and tenant-private) in this workspace.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "list_module_records",
            "description": "List active JSONB records for an installed v2.0 dynamic module slug.",
            "inputSchema": {
                "type": "object",
                "properties": { "module_slug": { "type": "string" } },
                "required": ["module_slug"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "describe_workspace",
            "description": "Describe the workspace screens so an agent can see what exists before building. Without arguments: compact list of active screens (slug, title, version, field keys, status keys, widgets, draft flag). With module_slug: full manifest, draft, and saved versions for one screen.",
            "inputSchema": {
                "type": "object",
                "properties": { "module_slug": { "type": "string" } },
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "get_custom_screen",
            "description": "Fetch one screen's full manifest (live or draft), its draft state with updated_at, and its saved versions for rollback.",
            "inputSchema": {
                "type": "object",
                "properties": { "module_slug": { "type": "string" } },
                "required": ["module_slug"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
    }

    if has("modules:write") {
        tools.push(json!({
            "name": "create_custom_screen",
            "description": "Create and publish a new private custom CRM screen inside the authorized workspace (appears immediately in the sidebar under Custom Modules). No source code is mutated. For safe edits, use save_custom_screen_draft and publish_custom_screen instead.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "module_slug": { "type": "string", "description": "lowercase snake_case identifier, e.g. supplier_audit" },
                    "title": { "type": "string", "description": "Human-friendly screen name, e.g. Supplier Audit" },
                    "description": { "type": "string" },
                    "icon": { "type": "string", "enum": ["shield_alert", "layers", "clipboard_check", "file_text", "activity", "briefcase", "package", "building", "sparkles"] },
                    "statuses": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "key": { "type": "string" },
                                "label": { "type": "string" }
                            },
                            "required": ["key", "label"]
                        }
                    },
                    "fields": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "key": { "type": "string" },
                                "label": { "type": "string" },
                                "type": { "type": "string", "enum": ["text", "number", "date", "select", "currency_aed", "boolean"] },
                                "required": { "type": "boolean" },
                                "options": { "type": "array", "items": { "type": "string" } }
                            },
                            "required": ["key", "label", "type"]
                        }
                    }
                },
                "widgets": {
                    "type": "array",
                    "description": "Optional KPI and layout widgets. If omitted, default KPI, chart, table, and board widgets are built from the fields.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": { "type": "string" },
                            "type": { "type": "string", "enum": ["kpi_card", "data_table", "kanban_board", "chart_bar", "status_summary"] },
                            "title": { "type": "string" },
                            "metric": { "type": "string", "enum": ["count", "field_equals", "sum_currency"] },
                            "field": { "type": "string", "description": "Field key, or 'status' for field_equals KPIs." },
                            "value": { "type": "string", "description": "Comma-separated target values for field_equals KPIs." },
                            "group_by": { "type": "string", "description": "'status' or a field key for charts." }
                        },
                        "required": ["id", "type", "title"],
                        "additionalProperties": false
                    }
                },
                "required": ["module_slug", "title", "statuses", "fields"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "save_custom_screen_draft",
            "description": "Create or replace a private screen draft (statuses, fields, widgets/KPIs) without changing the live screen. When a draft already exists, pass its updated_at as expected_updated_at; stale values are rejected with a conflict error. Use publish_custom_screen to go live.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "module_slug": { "type": "string", "description": "lowercase snake_case identifier, e.g. supplier_audit" },
                    "title": { "type": "string" },
                    "description": { "type": "string" },
                    "icon": { "type": "string", "enum": ["shield_alert", "layers", "clipboard_check", "file_text", "activity", "briefcase", "package", "building", "sparkles"] },
                    "statuses": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "key": { "type": "string" },
                                "label": { "type": "string" }
                            },
                            "required": ["key", "label"]
                        }
                    },
                    "fields": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "key": { "type": "string" },
                                "label": { "type": "string" },
                                "type": { "type": "string", "enum": ["text", "number", "date", "select", "currency_aed", "boolean"] },
                                "required": { "type": "boolean" },
                                "options": { "type": "array", "items": { "type": "string" } }
                            },
                            "required": ["key", "label", "type"]
                        }
                    },
                    "widgets": {
                        "type": "array",
                        "description": "Optional KPI and layout widgets. If omitted, default KPI, chart, table, and board widgets are built from the fields.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string" },
                                "type": { "type": "string", "enum": ["kpi_card", "data_table", "kanban_board", "chart_bar", "status_summary"] },
                                "title": { "type": "string" },
                                "metric": { "type": "string", "enum": ["count", "field_equals", "sum_currency"] },
                                "field": { "type": "string", "description": "Field key, or 'status' for field_equals KPIs." },
                                "value": { "type": "string", "description": "Comma-separated target values for field_equals KPIs." },
                                "group_by": { "type": "string", "description": "'status' or a field key for charts." }
                            },
                            "required": ["id", "type", "title"],
                            "additionalProperties": false
                        }
                    },
                    "expected_updated_at": {
                        "type": "string",
                        "description": "The draft updated_at returned by save_custom_screen_draft/get_custom_screen. Required when a draft already exists."
                    }
                },
                "required": ["module_slug", "title", "statuses", "fields"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "publish_custom_screen",
            "description": "Publish the saved draft of a private screen as the next version. Requires expected_updated_at from the draft; stale values are rejected with a conflict error.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "module_slug": { "type": "string" },
                    "expected_updated_at": {
                        "type": "string",
                        "description": "The draft updated_at returned by save_custom_screen_draft/get_custom_screen."
                    }
                },
                "required": ["module_slug", "expected_updated_at"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "rollback_custom_screen",
            "description": "Roll back a private screen to an earlier published version (see versions in get_custom_screen).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "module_slug": { "type": "string" },
                    "version": { "type": "string", "description": "Semver version to restore, e.g. 1.0.0" }
                },
                "required": ["module_slug", "version"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": true,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "create_module_record",
            "description": "Add a new entry inside an active custom CRM screen (validates fields against the screen schema).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "module_slug": { "type": "string" },
                    "title": { "type": "string" },
                    "status": { "type": "string" },
                    "data_json": { "type": "object" }
                },
                "required": ["module_slug", "title", "data_json"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            }
        }));
    }

    if has("leads:read") {
        tools.push(json!({
            "name": "list_crm_tables",
            "description": "List all tenant-scoped CRM database tables with live row counts inside your workspace (RLS-isolated).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
        tools.push(json!({
            "name": "query_crm_table",
            "description": "Read rows as JSON from any allowed CRM database table inside your workspace (RLS-isolated, sensitive hashes automatically stripped).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "table": {
                        "type": "string",
                        "description": "Table name (e.g. leads, companies, tasks, quotations, fulfillment_orders, fleet_pings, gps_devices, tickets, segments, ad_accounts, ad_campaigns, seo_pages, email_campaigns, sequences, workflows, message_templates, meeting_links, payment_gateways, payment_links, pipelines, domain_events)."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 100
                    }
                },
                "required": ["table"],
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false
            }
        }));
    }

    tools
}

/// Streamable HTTP MCP endpoint (`POST /mcp`, JSON-RPC 2.0).
/// Every tool call executes inside `with_tenant_tx(...)` with `app.actor_type = 'mcp_client'`.
/// `POST /tenants/onboard` and hard deletes are intentionally NOT exposed here.
pub async fn mcp_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> Response {
    if let Err(err) = validate_origin(&state, &headers) {
        return err.into_response();
    }

    let principal = match authenticate_mcp(&state, &headers).await {
        Ok(p) => p,
        Err(err) => {
            let mut resp = err.into_response();
            if resp.status() == StatusCode::UNAUTHORIZED {
                let metadata_url = format!(
                    "{}/.well-known/oauth-protected-resource",
                    state.config.oauth_issuer.trim_end_matches('/')
                );
                if let Ok(value) =
                    HeaderValue::from_str(&format!("Bearer resource_metadata=\"{metadata_url}\""))
                {
                    resp.headers_mut().insert(header::WWW_AUTHENTICATE, value);
                }
            }
            return resp;
        }
    };

    if req.jsonrpc != "2.0" {
        return rpc_err(req.id, -32600, "Invalid JSON-RPC version; expected '2.0'.");
    }

    match req.method.as_str() {
        "initialize" => rpc_ok(
            req.id,
            json!({
                "protocolVersion": "2025-03-26",
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "moduiq-crm", "version": "0.1.0" },
                "instructions": "Tenant-isolated ModuIQ CRM MCP server. All mutations are audited with actor_type='mcp_client' and destructive actions require human approval in Settings -> Billing."
            }),
        ),
        "notifications/initialized" => StatusCode::ACCEPTED.into_response(),
        "ping" => rpc_ok(req.id, json!({})),
        "tools/list" => rpc_ok(req.id, json!({ "tools": build_tool_catalog(&principal.scopes) })),
        "tools/call" => {
            if let Err(kind) = state
                .mcp_rate_limiter
                .check_tool_call(principal.token_id, principal.tenant_id)
            {
                let msg = match kind {
                    McpRateLimitKind::Token => format!(
                        "Rate limit exceeded: this token is limited to {} MCP tool calls per minute. Retry after 60 seconds.",
                        state.mcp_rate_limiter.token_limit()
                    ),
                    McpRateLimitKind::Workspace => format!(
                        "Rate limit exceeded: this workspace is limited to {} MCP tool calls per minute. Retry after 60 seconds.",
                        state.mcp_rate_limiter.workspace_limit()
                    ),
                };
                return rpc_err(req.id, -32003, msg);
            }
            let tool_name = req
                .params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let args = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            match execute_tool(&state, &principal, &tool_name, args).await {
                Ok(val) => rpc_ok(req.id, tool_text_result(val, false)),
                Err((code, msg)) => rpc_err(req.id, code, msg),
            }
        }
        _ => rpc_err(req.id, -32601, format!("Method '{}' not found.", req.method)),
    }
}

fn parse_expected_updated_at(args: &Value, tool: &str) -> Result<DateTime<Utc>, AppError> {
    let raw = args
        .get("expected_updated_at")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            AppError::bad_request(format!(
                "{tool} requires expected_updated_at. Read the record first and pass its updated_at value."
            ))
        })?;
    DateTime::parse_from_rfc3339(raw)
        .map(|dt| dt.with_timezone(&Utc))
        .map_err(|_| {
            AppError::bad_request(
                "expected_updated_at must be an ISO-8601 (RFC 3339) timestamp from updated_at.",
            )
        })
}

fn parse_optional_expected_updated_at(args: &Value) -> Result<Option<DateTime<Utc>>, AppError> {
    match args.get("expected_updated_at") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(None),
        Some(Value::String(s)) => DateTime::parse_from_rfc3339(s.trim())
            .map(|dt| Some(dt.with_timezone(&Utc)))
            .map_err(|_| {
                AppError::bad_request(
                    "expected_updated_at must be an ISO-8601 (RFC 3339) timestamp from updated_at.",
                )
            }),
        Some(_) => Err(AppError::bad_request(
            "expected_updated_at must be an ISO-8601 (RFC 3339) timestamp from updated_at.",
        )),
    }
}

fn parse_screen_slug(args: &Value) -> Result<String, AppError> {
    let slug = args
        .get("module_slug")
        .and_then(Value::as_str)
        .map(str::trim)
        .ok_or_else(|| AppError::bad_request("module_slug is required."))?
        .to_lowercase();
    if !crate::routes::dynamic_modules::is_valid_key(&slug) {
        return Err(AppError::bad_request(
            "module_slug must use lowercase snake_case.",
        ));
    }
    Ok(slug)
}

fn default_screen_widgets(title: &str, fields: &Value) -> Vec<Value> {
    let mut widgets = vec![json!({
        "id": "kpi_total",
        "type": "kpi_card",
        "title": format!("Total {title}").chars().take(60).collect::<String>(),
        "metric": "count"
    })];
    if let Some(arr) = fields.as_array() {
        if let Some(cf) = arr
            .iter()
            .find(|f| f.get("type").and_then(Value::as_str) == Some("currency_aed"))
        {
            if let Some(ck) = cf.get("key").and_then(Value::as_str) {
                let cl = cf.get("label").and_then(Value::as_str).unwrap_or("Value");
                widgets.push(json!({
                    "id": "kpi_amount",
                    "type": "kpi_card",
                    "title": format!("Total {cl}").chars().take(60).collect::<String>(),
                    "metric": "sum_currency",
                    "field": ck
                }));
            }
        }
    }
    widgets.push(json!({
        "id": "chart_status",
        "type": "chart_bar",
        "title": "Entries by Status",
        "group_by": "status"
    }));
    widgets.push(json!({
        "id": "table_main",
        "type": "data_table",
        "title": "Records"
    }));
    widgets.push(json!({
        "id": "board_main",
        "type": "kanban_board",
        "title": "Status Board"
    }));
    widgets
}

/// Builds and validates a closed-schema v2.0 screen manifest from MCP tool arguments.
/// Returns `(slug, title, description, canonical_manifest_text)`.
fn build_screen_manifest(
    args: &Value,
    default_description: &str,
) -> Result<(String, String, String, String), AppError> {
    let slug = parse_screen_slug(args)?;
    let title = args
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 80)
        .ok_or_else(|| AppError::bad_request("title is required (1..=80 characters)."))?
        .to_string();
    let description = args
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or(default_description)
        .trim()
        .chars()
        .take(300)
        .collect::<String>();
    let icon = args.get("icon").and_then(Value::as_str).unwrap_or("layers");
    let statuses = args
        .get("statuses")
        .cloned()
        .ok_or_else(|| AppError::bad_request("statuses array is required."))?;
    let fields = args
        .get("fields")
        .cloned()
        .ok_or_else(|| AppError::bad_request("fields array is required."))?;
    let widgets = match args.get("widgets") {
        None | Some(Value::Null) => default_screen_widgets(&title, &fields),
        Some(Value::Array(arr)) => arr.clone(),
        Some(_) => return Err(AppError::bad_request("widgets must be an array.")),
    };
    let manifest = json!({
        "schema_version": "2.0",
        "module_slug": slug,
        "title": title,
        "description": description,
        "icon": icon,
        "statuses": statuses,
        "fields": fields,
        "widgets": widgets
    });
    let manifest_text = crate::routes::dynamic_modules::validate_manifest_v2(&manifest, &slug)?;
    Ok((slug, title, description, manifest_text))
}

async fn execute_tool(
    state: &AppState,
    principal: &McpPrincipal,
    tool_name: &str,
    args: Value,
) -> Result<Value, (i64, String)> {
    let has = |s: &str| principal.scopes.iter().any(|x| x == s);
    let required_scope = match tool_name {
        "list_leads" | "get_lead" | "list_crm_tables" | "query_crm_table" => "leads:read",
        "create_lead" | "update_lead" | "move_lead_stage" | "propose_archive_lead" => "leads:write",
        "list_tasks" => "tasks:read",
        "create_task" | "complete_task" => "tasks:write",
        "list_active_modules" | "list_module_records" | "describe_workspace" | "get_custom_screen" => {
            "modules:read"
        }
        "create_custom_screen"
        | "save_custom_screen_draft"
        | "publish_custom_screen"
        | "rollback_custom_screen"
        | "create_module_record" => "modules:write",
        _ => return Err((-32602, format!("Unknown tool '{tool_name}'."))),
    };

    if !has(required_scope) {
        return Err((
            -32001,
            format!("Token missing required scope '{required_scope}'."),
        ));
    }

    let tid = principal.tenant_id;
    let uid = principal.user_id;
    let mcp_id = principal.token_id.to_string();
    let name = tool_name.to_string();

    let result = with_tenant_tx(state, uid, tid, move |tx| {
        Box::pin(async move {
            // Tag transaction so security.write_crm_audit attributes mutations to this MCP client
            sqlx::query("SELECT set_config('app.actor_type', 'mcp_client', true)")
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            sqlx::query("SELECT set_config('app.mcp_client_id', $1, true)")
                .bind(&mcp_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            match name.as_str() {
                "list_leads" => {
                    sqlx::query("SELECT security.require_permission('leads:read')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let stage = args.get("stage").and_then(Value::as_str).map(str::to_string);
                    let q = args
                        .get("q")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let rows: Vec<Value> = sqlx::query_scalar(
                        "SELECT jsonb_build_object(
                            'id', id, 'full_name', full_name, 'company_name', company_name,
                            'phone', phone, 'source', source, 'stage', stage,
                            'estimated_value_aed', estimated_value_aed::float8, 'ai_score', ai_score,
                            'updated_at', updated_at
                         ) FROM crm.leads
                         WHERE deleted_at IS NULL
                           AND ($1::text IS NULL OR stage = $1)
                           AND ($2::text IS NULL OR full_name ILIKE '%' || $2 || '%'
                                OR COALESCE(company_name, '') ILIKE '%' || $2 || '%')
                         ORDER BY created_at DESC LIMIT 50",
                    )
                    .bind(stage)
                    .bind(q)
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    Ok(json!({ "leads": rows }))
                }
                "get_lead" => {
                    sqlx::query("SELECT security.require_permission('leads:read')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let id_str = args
                        .get("id")
                        .and_then(Value::as_str)
                        .ok_or_else(|| AppError::bad_request("id is required."))?;
                    let lid = Uuid::parse_str(id_str)
                        .map_err(|_| AppError::bad_request("Invalid lead UUID."))?;
                    let row: Option<Value> = sqlx::query_scalar(
                        "SELECT jsonb_build_object(
                            'id', id, 'full_name', full_name, 'company_name', company_name,
                            'phone', phone, 'email', email::text, 'source', source, 'stage', stage,
                            'estimated_value_aed', estimated_value_aed::float8, 'notes', notes,
                            'custom_data', custom_data, 'updated_at', updated_at
                         ) FROM crm.leads WHERE id = $1 AND deleted_at IS NULL",
                    )
                    .bind(lid)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    row.ok_or_else(AppError::not_found)
                }
                "create_lead" => {
                    sqlx::query("SELECT security.require_permission('leads:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let full_name = args
                        .get("full_name")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && s.len() <= 160)
                        .ok_or_else(|| AppError::bad_request("full_name is required."))?;
                    let phone = args.get("phone").and_then(Value::as_str).map(str::to_string);
                    let company = args
                        .get("company_name")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    let source = args
                        .get("source")
                        .and_then(Value::as_str)
                        .filter(|s| matches!(*s, "whatsapp" | "meta_ads" | "website" | "manual" | "referral"))
                        .unwrap_or("whatsapp");
                    let stage = args
                        .get("stage")
                        .and_then(Value::as_str)
                        .filter(|s| matches!(*s, "new" | "qualified" | "proposal" | "negotiation" | "won" | "lost"))
                        .unwrap_or("new");
                    let val_aed = args
                        .get("estimated_value_aed")
                        .and_then(Value::as_f64)
                        .unwrap_or(0.0)
                        .max(0.0);
                    let notes = args.get("notes").and_then(Value::as_str).unwrap_or("");
                    let log = json!([{
                        "id": Uuid::new_v4(),
                        "kind": "created",
                        "message": format!("Created via MCP client {mcp_id}"),
                        "actor_user_id": uid,
                        "at": Utc::now().to_rfc3339()
                    }]);

                    let lead_id: Uuid = sqlx::query_scalar(
                        "INSERT INTO crm.leads \
                         (tenant_id, full_name, phone, company_name, source, stage, position, \
                          estimated_value_aed, notes, activity_log, created_by) \
                         VALUES ($1, $2, $3, $4, $5, $6, \
                                 COALESCE((SELECT MAX(position) + 1 FROM crm.leads WHERE tenant_id = $1 AND stage = $6 AND deleted_at IS NULL), 0), \
                                 $7::float8::numeric(19,2), $8, $9, $10) \
                         RETURNING id",
                    )
                    .bind(tid)
                    .bind(full_name)
                    .bind(phone)
                    .bind(company)
                    .bind(source)
                    .bind(stage)
                    .bind(val_aed)
                    .bind(notes)
                    .bind(log)
                    .bind(uid)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    sqlx::query("SELECT security.write_crm_audit('lead.create', 'lead', $1, $2, 'Created via MCP server')")
                        .bind(lead_id.to_string())
                        .bind(json!({ "full_name": full_name, "stage": stage, "source": source }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({ "id": lead_id, "full_name": full_name, "stage": stage, "status": "created" }))
                }
                "update_lead" => {
                    sqlx::query("SELECT security.require_permission('leads:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let id_str = args
                        .get("id")
                        .and_then(Value::as_str)
                        .ok_or_else(|| AppError::bad_request("id is required."))?;
                    let lid = Uuid::parse_str(id_str)
                        .map_err(|_| AppError::bad_request("Invalid lead UUID."))?;
                    let expected_updated_at = parse_expected_updated_at(&args, "update_lead")?;

                    let full_name = match args.get("full_name").and_then(Value::as_str) {
                        Some(s) => {
                            let t = s.trim();
                            if t.is_empty() || t.len() > 160 {
                                return Err(AppError::bad_request(
                                    "full_name must be 1..=160 characters.",
                                ));
                            }
                            Some(t.to_string())
                        }
                        None => None,
                    };
                    let phone = args
                        .get("phone")
                        .and_then(Value::as_str)
                        .map(|s| s.trim().to_string());
                    let email = match args
                        .get("email")
                        .and_then(Value::as_str)
                        .map(|s| s.trim().to_lowercase())
                        .filter(|s| !s.is_empty())
                    {
                        Some(e) => {
                            if !e.contains('@') || e.len() > 254 {
                                return Err(AppError::bad_request("Invalid email address."));
                            }
                            Some(e)
                        }
                        None => None,
                    };
                    let company_name = args
                        .get("company_name")
                        .and_then(Value::as_str)
                        .map(|s| s.trim().to_string());
                    let source = args.get("source").and_then(Value::as_str).map(str::to_string);
                    if let Some(ref s) = source {
                        if !matches!(
                            s.as_str(),
                            "whatsapp" | "meta_ads" | "website" | "manual" | "referral"
                        ) {
                            return Err(AppError::bad_request("Invalid lead source."));
                        }
                    }
                    let estimated_value_aed = match args
                        .get("estimated_value_aed")
                        .and_then(Value::as_f64)
                    {
                        Some(v) => {
                            if !v.is_finite() || v < 0.0 {
                                return Err(AppError::bad_request(
                                    "estimated_value_aed must be a non-negative number.",
                                ));
                            }
                            Some(v)
                        }
                        None => None,
                    };
                    let notes = args.get("notes").and_then(Value::as_str).map(str::to_string);

                    if full_name.is_none()
                        && phone.is_none()
                        && email.is_none()
                        && company_name.is_none()
                        && source.is_none()
                        && estimated_value_aed.is_none()
                        && notes.is_none()
                    {
                        return Err(AppError::bad_request(
                            "Provide at least one field to update.",
                        ));
                    }

                    let updated: Option<(
                        Uuid,
                        String,
                        Option<String>,
                        String,
                        f64,
                        String,
                        DateTime<Utc>,
                    )> = sqlx::query_as(
                        "UPDATE crm.leads SET \
                            full_name = COALESCE($2, full_name), \
                            phone = COALESCE($3, phone), \
                            email = COALESCE($4::text::extensions.citext, email), \
                            company_name = COALESCE($5, company_name), \
                            source = COALESCE($6, source), \
                            estimated_value_aed = COALESCE($7::float8::numeric(19,2), estimated_value_aed), \
                            notes = COALESCE($8, notes) \
                         WHERE id = $1 AND deleted_at IS NULL AND updated_at = $9::timestamptz \
                         RETURNING id, full_name, company_name, source, \
                                   estimated_value_aed::float8, stage, updated_at",
                    )
                    .bind(lid)
                    .bind(full_name)
                    .bind(phone)
                    .bind(email)
                    .bind(company_name)
                    .bind(source)
                    .bind(estimated_value_aed)
                    .bind(notes)
                    .bind(expected_updated_at)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    let Some((id, full_name, company_name, source, value_aed, stage, updated_at)) =
                        updated
                    else {
                        let exists: Option<Uuid> = sqlx::query_scalar(
                            "SELECT id FROM crm.leads WHERE id = $1 AND deleted_at IS NULL",
                        )
                        .bind(lid)
                        .fetch_optional(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                        if exists.is_some() {
                            return Err(AppError::conflict(
                                "Conflict: this lead was changed since it was read. Fetch the latest updated_at and retry.",
                            ));
                        }
                        return Err(AppError::not_found());
                    };

                    sqlx::query("SELECT security.write_crm_audit('lead.update', 'lead', $1, $2, 'Updated via MCP server')")
                        .bind(id.to_string())
                        .bind(json!({
                            "full_name": full_name,
                            "company_name": company_name,
                            "source": source,
                            "estimated_value_aed": value_aed,
                            "stage": stage
                        }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({
                        "id": id,
                        "full_name": full_name,
                        "stage": stage,
                        "status": "updated",
                        "updated_at": updated_at
                    }))
                }
                "move_lead_stage" => {
                    sqlx::query("SELECT security.require_permission('leads:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let id_str = args
                        .get("lead_id")
                        .and_then(Value::as_str)
                        .ok_or_else(|| AppError::bad_request("lead_id is required."))?;
                    let lid = Uuid::parse_str(id_str)
                        .map_err(|_| AppError::bad_request("Invalid lead_id UUID."))?;
                    let expected_updated_at =
                        parse_expected_updated_at(&args, "move_lead_stage")?;
                    let stage = args
                        .get("stage")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| {
                            matches!(
                                *s,
                                "new" | "qualified" | "proposal" | "negotiation" | "won" | "lost"
                            )
                        })
                        .ok_or_else(|| AppError::bad_request("Invalid pipeline stage."))?
                        .to_string();

                    let prev: Option<(String, Value, DateTime<Utc>)> = sqlx::query_as(
                        "SELECT stage, activity_log, updated_at FROM crm.leads \
                         WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
                    )
                    .bind(lid)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    let (prev_stage, log_val, current_updated_at) =
                        prev.ok_or_else(AppError::not_found)?;
                    if current_updated_at != expected_updated_at {
                        return Err(AppError::conflict(
                            "Conflict: this lead was changed since it was read. Fetch the latest updated_at and retry.",
                        ));
                    }

                    if prev_stage == stage {
                        return Ok(json!({
                            "id": lid,
                            "stage": stage,
                            "previous_stage": prev_stage,
                            "status": "unchanged",
                            "updated_at": current_updated_at
                        }));
                    }

                    let mut events = log_val.as_array().cloned().unwrap_or_default();
                    events.push(json!({
                        "id": Uuid::new_v4(),
                        "kind": "stage_change",
                        "message": format!("Moved from '{prev_stage}' to '{stage}' (via MCP)"),
                        "actor_user_id": uid,
                        "at": Utc::now().to_rfc3339()
                    }));
                    if events.len() > 100 {
                        let excess = events.len() - 100;
                        events.drain(0..excess);
                    }

                    let updated_at: DateTime<Utc> = sqlx::query_scalar(
                        "UPDATE crm.leads SET stage = $2, activity_log = $3 \
                         WHERE id = $1 AND deleted_at IS NULL \
                         RETURNING updated_at",
                    )
                    .bind(lid)
                    .bind(&stage)
                    .bind(Value::Array(events))
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    sqlx::query("SELECT security.write_crm_audit('lead.update', 'lead', $1, $2, 'Stage moved via MCP server')")
                        .bind(lid.to_string())
                        .bind(json!({ "prev_stage": prev_stage, "next_stage": stage }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({
                        "id": lid,
                        "stage": stage,
                        "previous_stage": prev_stage,
                        "status": "moved",
                        "updated_at": updated_at
                    }))
                }
                "propose_archive_lead" => {
                    sqlx::query("SELECT security.require_permission('leads:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let id_str = args
                        .get("lead_id")
                        .and_then(Value::as_str)
                        .ok_or_else(|| AppError::bad_request("lead_id is required."))?;
                    let lid = Uuid::parse_str(id_str)
                        .map_err(|_| AppError::bad_request("Invalid lead_id UUID."))?;
                    let reason = args
                        .get("reason")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| AppError::bad_request("reason is required."))?
                        .chars()
                        .take(300)
                        .collect::<String>();

                    let exists: Option<String> = sqlx::query_scalar(
                        "SELECT full_name FROM crm.leads WHERE id = $1 AND deleted_at IS NULL",
                    )
                    .bind(lid)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    let lead_name = exists.ok_or_else(AppError::not_found)?;

                    let payload = json!({ "lead_id": lid, "lead_name": lead_name, "reason": reason });
                    let payload_hash = hash_opaque_token(&payload.to_string());

                    let action_id: Uuid = sqlx::query_scalar(
                        "INSERT INTO security.pending_actions \
                         (tenant_id, requested_by, actor_type, mcp_client_id, action_type, \
                          resource_type, resource_id, payload_json, payload_hash, reason, expires_at) \
                         VALUES ($1, $2, 'mcp_client', $3, 'lead.soft_delete', 'lead', $4, $5, $6, $7, NOW() + INTERVAL '24 hours') \
                         RETURNING id",
                    )
                    .bind(tid)
                    .bind(uid)
                    .bind(&mcp_id)
                    .bind(lid.to_string())
                    .bind(&payload)
                    .bind(&payload_hash)
                    .bind(&reason)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    sqlx::query("SELECT security.write_crm_audit('pending_action.create', 'pending_action', $1, $2, $3)")
                        .bind(action_id.to_string())
                        .bind(&payload)
                        .bind(&reason)
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({
                        "status": "confirmation_required",
                        "pending_action_id": action_id,
                        "message": "Lead was NOT deleted. An owner/admin must approve this request in Settings -> Billing & Audit Logs."
                    }))
                }
                "list_tasks" => {
                    sqlx::query("SELECT security.require_permission('tasks:read')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let status = args.get("status").and_then(Value::as_str).map(str::to_string);
                    let rows: Vec<Value> = sqlx::query_scalar(
                        "SELECT jsonb_build_object(
                            'id', id, 'title', title, 'status', status,
                            'priority', priority, 'due_date', due_date, 'lead_id', lead_id,
                            'updated_at', updated_at
                         ) FROM crm.tasks
                         WHERE deleted_at IS NULL
                           AND ($1::text IS NULL OR status = $1)
                         ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT 50",
                    )
                    .bind(status)
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    Ok(json!({ "tasks": rows }))
                }
                "create_task" => {
                    sqlx::query("SELECT security.require_permission('tasks:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let title = args
                        .get("title")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && s.len() <= 200)
                        .ok_or_else(|| AppError::bad_request("title is required."))?;
                    let priority = args
                        .get("priority")
                        .and_then(Value::as_str)
                        .filter(|p| matches!(*p, "low" | "medium" | "high" | "urgent"))
                        .unwrap_or("medium");
                    let desc = args.get("description").and_then(Value::as_str).unwrap_or("");
                    let lead_id = match args.get("lead_id").and_then(Value::as_str) {
                        Some(s) if !s.trim().is_empty() => Some(
                            Uuid::parse_str(s.trim())
                                .map_err(|_| AppError::bad_request("Invalid lead_id UUID."))?,
                        ),
                        _ => None,
                    };

                    let task_id: Uuid = sqlx::query_scalar(
                        "INSERT INTO crm.tasks \
                         (tenant_id, lead_id, title, description, status, priority, assigned_to, created_by) \
                         VALUES ($1, $2, $3, $4, 'open', $5, $6, $6) \
                         RETURNING id",
                    )
                    .bind(tid)
                    .bind(lead_id)
                    .bind(title)
                    .bind(desc)
                    .bind(priority)
                    .bind(uid)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    sqlx::query("SELECT security.write_crm_audit('task.create', 'task', $1, $2, 'Created via MCP server')")
                        .bind(task_id.to_string())
                        .bind(json!({ "title": title, "priority": priority }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({ "id": task_id, "title": title, "status": "created" }))
                }
                "complete_task" => {
                    sqlx::query("SELECT security.require_permission('tasks:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let id_str = args
                        .get("task_id")
                        .and_then(Value::as_str)
                        .ok_or_else(|| AppError::bad_request("task_id is required."))?;
                    let task_id = Uuid::parse_str(id_str)
                        .map_err(|_| AppError::bad_request("Invalid task_id UUID."))?;
                    let expected_updated_at = parse_expected_updated_at(&args, "complete_task")?;

                    let updated: Option<(String, String, DateTime<Utc>)> = sqlx::query_as(
                        "UPDATE crm.tasks SET status = 'done', \
                            completed_at = COALESCE(completed_at, NOW()) \
                         WHERE id = $1 AND deleted_at IS NULL AND updated_at = $2::timestamptz \
                         RETURNING title, status, updated_at",
                    )
                    .bind(task_id)
                    .bind(expected_updated_at)
                    .fetch_optional(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    let Some((title, status, updated_at)) = updated else {
                        let exists: Option<Uuid> = sqlx::query_scalar(
                            "SELECT id FROM crm.tasks WHERE id = $1 AND deleted_at IS NULL",
                        )
                        .bind(task_id)
                        .fetch_optional(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                        if exists.is_some() {
                            return Err(AppError::conflict(
                                "Conflict: this task was changed since it was read. Fetch the latest updated_at and retry.",
                            ));
                        }
                        return Err(AppError::not_found());
                    };

                    sqlx::query("SELECT security.write_crm_audit('task.update', 'task', $1, $2, 'Completed via MCP server')")
                        .bind(task_id.to_string())
                        .bind(json!({ "title": title, "status": status }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({
                        "id": task_id,
                        "title": title,
                        "status": status,
                        "updated_at": updated_at
                    }))
                }
                "list_active_modules" => {
                    let rows: Vec<Value> = sqlx::query_scalar(
                        "SELECT DISTINCT ON (m.id) jsonb_build_object(
                            'slug', m.slug::text, 'title', m.display_name,
                            'visibility', m.visibility, 'version', mv.version
                         )
                         FROM application_engine.tenant_installations ti
                         JOIN application_engine.modules m ON m.id = ti.module_id
                         JOIN application_engine.module_versions mv ON mv.module_id = m.id
                         WHERE ti.tenant_id = $1 AND ti.status = 'active'
                           AND mv.manifest_schema_version = '2.0' AND mv.is_published = TRUE
                         ORDER BY m.id, mv.published_at DESC NULLS LAST",
                    )
                    .bind(tid)
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    Ok(json!({ "modules": rows }))
                }
                "list_module_records" => {
                    let slug = args
                        .get("module_slug")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| AppError::bad_request("module_slug is required."))?
                        .to_lowercase();
                    let rows: Vec<Value> = sqlx::query_scalar(
                        "SELECT jsonb_build_object(
                            'id', id, 'title', title, 'status', status, 'data_json', data_json
                         ) FROM crm.module_records
                         WHERE module_slug = $1::text::extensions.citext AND deleted_at IS NULL
                         ORDER BY created_at DESC LIMIT 50",
                    )
                    .bind(&slug)
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    Ok(json!({ "module_slug": slug, "records": rows }))
                }
                "describe_workspace" | "get_custom_screen" => {
                    sqlx::query("SELECT security.require_permission('leads:read')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let slug = args
                        .get("module_slug")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_lowercase);
                    if name == "get_custom_screen" && slug.is_none() {
                        return Err(AppError::bad_request("module_slug is required."));
                    }
                    if let Some(slug) = slug {
                        if !crate::routes::dynamic_modules::is_valid_key(&slug) {
                            return Err(AppError::bad_request(
                                "module_slug must use lowercase snake_case.",
                            ));
                        }
                        let screen: Option<Value> = sqlx::query_scalar(
                            "SELECT jsonb_build_object(\n                                'module_slug', m.slug::text,\n                                'title', COALESCE(sd.display_name, m.display_name),\n                                'visibility', m.visibility,\n                                'version', mv.version,\n                                'manifest', COALESCE(sd.manifest_json, mv.manifest_json),\n                                'live_manifest', mv.manifest_json,\n                                'draft', CASE WHEN sd.id IS NULL THEN NULL ELSE jsonb_build_object(\n                                    'title', sd.display_name, 'description', sd.description,\n                                    'manifest', sd.manifest_json, 'updated_at', sd.updated_at\n                                ) END,\n                                'updated_at', COALESCE(sd.updated_at, mv.published_at),\n                                'url', '/modules/' || m.slug::text\n                             )\n                             FROM application_engine.modules m\n                             LEFT JOIN LATERAL (\n                                 SELECT mv.version, mv.manifest_json, mv.published_at\n                                 FROM application_engine.tenant_installations ti\n                                 JOIN application_engine.module_versions mv ON mv.id = ti.module_version_id\n                                 WHERE ti.tenant_id = $1 AND ti.module_id = m.id AND ti.status = 'active'\n                                   AND mv.is_published = TRUE AND mv.manifest_schema_version = '2.0'\n                                 LIMIT 1\n                             ) mv ON TRUE\n                             LEFT JOIN application_engine.screen_drafts sd\n                               ON sd.tenant_id = $1 AND sd.module_id = m.id\n                             WHERE m.slug = $2::text::extensions.citext\n                               AND m.module_type = 'addon'\n                               AND (m.visibility = 'public' OR EXISTS (\n                                    SELECT 1 FROM application_engine.module_grants g\n                                    WHERE g.module_id = m.id AND g.tenant_id = $1))",
                        )
                        .bind(tid)
                        .bind(&slug)
                        .fetch_optional(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                        let Some(mut screen) = screen else {
                            return Err(AppError::not_found());
                        };
                        let versions: Vec<Value> = sqlx::query_scalar(
                            "SELECT jsonb_build_object(\n                                'version', mv.version, 'version_id', mv.id,\n                                'is_current', mv.id = ti.module_version_id,\n                                'deprecated', mv.deprecated_at IS NOT NULL,\n                                'published_at', mv.published_at\n                             )\n                             FROM application_engine.tenant_installations ti\n                             JOIN application_engine.modules m ON m.id = ti.module_id\n                             JOIN application_engine.module_versions mv ON mv.module_id = m.id\n                             WHERE ti.tenant_id = $1 AND m.slug = $2::text::extensions.citext\n                               AND mv.is_published = TRUE AND mv.manifest_schema_version = '2.0'\n                             ORDER BY\n                               COALESCE(NULLIF(split_part(mv.version, '.', 1), '')::int, 0) DESC,\n                               COALESCE(NULLIF(split_part(mv.version, '.', 2), '')::int, 0) DESC,\n                               COALESCE(NULLIF(split_part(mv.version, '.', 3), '')::int, 0) DESC",
                        )
                        .bind(tid)
                        .bind(&slug)
                        .fetch_all(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                        screen["versions"] = Value::Array(versions);
                        return Ok(json!({ "screen": screen }));
                    }
                    let rows: Vec<Value> = sqlx::query_scalar(
                        "SELECT jsonb_build_object(\n                            'slug', m.slug::text, 'title', m.display_name,\n                            'visibility', m.visibility, 'version', mv.version,\n                            'icon', mv.manifest_json->>'icon',\n                            'statuses', COALESCE((SELECT jsonb_agg(s->>'key') FROM jsonb_array_elements(mv.manifest_json->'statuses') s), '[]'::jsonb),\n                            'fields', COALESCE((SELECT jsonb_agg(f->>'key') FROM jsonb_array_elements(mv.manifest_json->'fields') f), '[]'::jsonb),\n                            'widgets', COALESCE(mv.manifest_json->'widgets', '[]'::jsonb),\n                            'has_draft', EXISTS (SELECT 1 FROM application_engine.screen_drafts sd WHERE sd.tenant_id = $1 AND sd.module_id = m.id)\n                         )\n                         FROM application_engine.tenant_installations ti\n                         JOIN application_engine.modules m ON m.id = ti.module_id\n                         JOIN application_engine.module_versions mv ON mv.id = ti.module_version_id\n                         WHERE ti.tenant_id = $1 AND ti.status = 'active' AND m.module_type = 'addon'\n                           AND mv.is_published = TRUE AND mv.manifest_schema_version = '2.0'\n                           AND mv.deprecated_at IS NULL\n                         ORDER BY m.display_name",
                    )
                    .bind(tid)
                    .fetch_all(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    Ok(json!({ "screens": rows }))
                }
                "save_custom_screen_draft" => {
                    sqlx::query("SELECT security.require_permission('modules:manage')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let (slug, title, description, manifest_text) =
                        build_screen_manifest(&args, "Custom screen built by an authorized agent.")?;
                    let expected = parse_optional_expected_updated_at(&args)?;
                    let (module_id, updated_at, status): (Uuid, DateTime<Utc>, String) =
                        sqlx::query_as(
                            "SELECT module_id, draft_updated_at, status \
                             FROM security.save_screen_draft($1::text::extensions.citext, $2, $3, $4, $5)",
                        )
                        .bind(&slug)
                        .bind(&title)
                        .bind(&description)
                        .bind(&manifest_text)
                        .bind(expected)
                        .fetch_one(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    Ok(json!({
                        "status": status,
                        "draft": true,
                        "module_id": module_id,
                        "module_slug": slug,
                        "title": title,
                        "updated_at": updated_at,
                        "url": format!("/modules/{slug}"),
                        "message": "Draft saved. The live screen is unchanged. Pass this updated_at as expected_updated_at for the next save or publish."
                    }))
                }
                "publish_custom_screen" => {
                    sqlx::query("SELECT security.require_permission('modules:manage')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let slug = parse_screen_slug(&args)?;
                    let expected = parse_expected_updated_at(&args, "publish_custom_screen")?;
                    let (version_id, version, published_at): (Uuid, String, DateTime<Utc>) =
                        sqlx::query_as(
                            "SELECT version_id, version, published_at \
                             FROM security.publish_screen_draft($1::text::extensions.citext, $2)",
                        )
                        .bind(&slug)
                        .bind(expected)
                        .fetch_one(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    Ok(json!({
                        "status": "published",
                        "module_slug": slug,
                        "version": version,
                        "version_id": version_id,
                        "published_at": published_at,
                        "url": format!("/modules/{slug}")
                    }))
                }
                "rollback_custom_screen" => {
                    sqlx::query("SELECT security.require_permission('modules:manage')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let slug = parse_screen_slug(&args)?;
                    let version = args
                        .get("version")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && s.len() <= 32)
                        .ok_or_else(|| AppError::bad_request("version is required (X.Y.Z)."))?
                        .to_string();
                    let (restored, version_id, previous_version, status): (
                        String,
                        Uuid,
                        String,
                        String,
                    ) = sqlx::query_as(
                        "SELECT version, version_id, previous_version, status \
                         FROM security.rollback_screen_version($1::text::extensions.citext, $2)",
                    )
                    .bind(&slug)
                    .bind(&version)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    Ok(json!({
                        "status": status,
                        "module_slug": slug,
                        "version": restored,
                        "version_id": version_id,
                        "previous_version": previous_version,
                        "url": format!("/modules/{slug}")
                    }))
                }
                "create_custom_screen" => {
                    sqlx::query("SELECT security.require_permission('modules:manage')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    let (slug, title, description, manifest_text) = build_screen_manifest(
                        &args,
                        "Custom screen created by an authorized agent.",
                    )?;

                    let version_id: Uuid = sqlx::query_scalar(
                        "SELECT security.publish_private_module_manifest($1::text::extensions.citext, $2, $3, '1.0.0', $4)",
                    )
                    .bind(&slug)
                    .bind(&title)
                    .bind(&description)
                    .bind(&manifest_text)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    Ok(json!({
                        "status": "created",
                        "version_id": version_id,
                        "module_slug": slug,
                        "url": format!("/modules/{slug}"),
                        "visibility": "private"
                    }))
                }
                "create_module_record" => {
                    sqlx::query("SELECT security.require_permission('leads:write')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    let slug = args
                        .get("module_slug")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| AppError::bad_request("module_slug is required."))?
                        .to_lowercase();
                    let title = args
                        .get("title")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && s.len() <= 200)
                        .ok_or_else(|| AppError::bad_request("title is required."))?
                        .to_string();
                    let data_raw = args.get("data_json").cloned().unwrap_or_else(|| json!({}));

                    let manifest =
                        crate::routes::dynamic_modules::load_active_manifest(tx, tid, &slug).await?;
                    let statuses =
                        crate::routes::dynamic_modules::allowed_statuses(&manifest.manifest);
                    let status = args
                        .get("status")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_else(|| {
                            statuses.first().cloned().unwrap_or_else(|| "open".to_string())
                        });
                    if !statuses.contains(&status) {
                        return Err(AppError::bad_request("Invalid record status."));
                    }
                    let clean_data = crate::routes::dynamic_modules::validate_record_data(
                        &manifest.manifest,
                        &data_raw,
                        true,
                    )?;

                    let rec_id: Uuid = sqlx::query_scalar(
                        "INSERT INTO crm.module_records (tenant_id, module_slug, title, status, data_json, created_by) \
                         VALUES ($1, $2::text::extensions.citext, $3, $4, $5, $6) \
                         RETURNING id",
                    )
                    .bind(tid)
                    .bind(&slug)
                    .bind(&title)
                    .bind(&status)
                    .bind(&clean_data)
                    .bind(uid)
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;

                    sqlx::query("SELECT security.write_crm_audit('module_record.create', $1, $2, $3, 'Created via MCP agent')")
                        .bind(format!("module:{slug}"))
                        .bind(rec_id.to_string())
                        .bind(json!({ "title": title, "status": status }))
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    Ok(json!({
                        "status": "created",
                        "id": rec_id,
                        "module_slug": slug,
                        "title": title
                    }))
                }
                "list_crm_tables" => {
                    sqlx::query("SELECT security.require_permission('leads:read')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    const ALLOWED_TABLES: &[&str] = &[
                        "leads",
                        "companies",
                        "tasks",
                        "quotations",
                        "fulfillment_orders",
                        "fleet_pings",
                        "gps_devices",
                        "tickets",
                        "segments",
                        "ad_accounts",
                        "ad_campaigns",
                        "seo_pages",
                        "email_campaigns",
                        "sequences",
                        "workflows",
                        "message_templates",
                        "meeting_links",
                        "payment_gateways",
                        "payment_links",
                        "pipelines",
                        "domain_events",
                    ];

                    let mut summary = Vec::with_capacity(ALLOWED_TABLES.len());
                    for tbl in ALLOWED_TABLES {
                        let sql = format!("SELECT COUNT(*)::bigint FROM crm.{tbl}");
                        let count: i64 = sqlx::query_scalar(&sql)
                            .fetch_one(&mut **tx)
                            .await
                            .unwrap_or(0);
                        summary.push(json!({ "table": tbl, "rows": count }));
                    }
                    Ok(json!({ "tables": summary }))
                }
                "query_crm_table" => {
                    sqlx::query("SELECT security.require_permission('leads:read')")
                        .execute(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;

                    const ALLOWED_TABLES: &[&str] = &[
                        "leads",
                        "companies",
                        "tasks",
                        "quotations",
                        "fulfillment_orders",
                        "fleet_pings",
                        "gps_devices",
                        "tickets",
                        "segments",
                        "ad_accounts",
                        "ad_campaigns",
                        "seo_pages",
                        "email_campaigns",
                        "sequences",
                        "workflows",
                        "message_templates",
                        "meeting_links",
                        "payment_gateways",
                        "payment_links",
                        "pipelines",
                        "domain_events",
                    ];

                    let raw_table = args
                        .get("table")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_lowercase();
                    let tbl = raw_table.strip_prefix("crm.").unwrap_or(&raw_table);
                    if !ALLOWED_TABLES.contains(&tbl) {
                        return Err(AppError::bad_request(
                            "Table not in allowed CRM MCP list.",
                        ));
                    }
                    let limit = args
                        .get("limit")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(25)
                        .clamp(1, 100);

                    let sql = format!(
                        "SELECT COALESCE(jsonb_agg(row_data), '[]'::jsonb) FROM (\
                            SELECT (to_jsonb(t) - 'webhook_secret_hash') AS row_data \
                            FROM crm.{tbl} t \
                            LIMIT $1\
                        ) sub"
                    );
                    let rows: Value = sqlx::query_scalar(&sql)
                        .bind(limit)
                        .fetch_one(&mut **tx)
                        .await
                        .map_err(map_sqlx_error)?;
                    let count = rows.as_array().map_or(0, Vec::len);
                    Ok(json!({
                        "table": tbl,
                        "row_count": count,
                        "rows": rows
                    }))
                }
                _ => Err(AppError::bad_request("Unknown tool.")),
            }
        })
    })
    .await;

    result.map_err(|err| {
        if err.status() == StatusCode::CONFLICT {
            (-32004, err.to_string())
        } else {
            (-32000, err.to_string())
        }
    })
}
