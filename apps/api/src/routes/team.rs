use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{with_tenant_tx, AppState};
use crate::error::{map_sqlx_error, AppError};
use crate::extractors::TenantUser;
use crate::routes::dynamic_modules::{is_valid_key, validate_manifest_v2};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TeamMemberDto {
    pub user_id: Uuid,
    pub full_name: String,
    pub email: String,
    pub role_name: String,
    pub status: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RoleDto {
    pub id: Uuid,
    pub name: String,
    pub is_system_role: bool,
    pub permission_codes: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct CreateRoleResponse {
    #[serde(flatten)]
    pub role: RoleDto,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_screen_slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_screen_title: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PendingInviteDto {
    pub id: Uuid,
    pub email: String,
    pub role_id: Uuid,
    pub role_name: String,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct TeamResponse {
    pub seat_limit: i32,
    pub active_members: i64,
    pub pending_invitations: i64,
    pub seats_used: i64,
    pub members: Vec<TeamMemberDto>,
    pub roles: Vec<RoleDto>,
    pub invitations: Vec<PendingInviteDto>,
    pub assignable_permissions: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateMemberRoleRequest {
    pub role_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct CreateRoleRequest {
    pub name: String,
    #[serde(default)]
    pub permission_codes: Vec<String>,
    #[serde(default)]
    pub auto_create_screen: bool,
}

#[derive(Debug, Deserialize)]
pub struct UpdateRolePermissionsRequest {
    pub permission_codes: Vec<String>,
}

struct GeneratedRoleScreen {
    slug: String,
    title: String,
    description: String,
    manifest_text: String,
}

fn sanitize_role_slug(tenant_id: Uuid, role_name: &str) -> String {
    let tid_hex = &tenant_id.simple().to_string()[..8];
    let mut s = format!("r_{tid_hex}_");
    let mut prev_underscore = true;
    for ch in role_name.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            s.push(lower);
            prev_underscore = false;
        } else if !prev_underscore {
            s.push('_');
            prev_underscore = true;
        }
        if s.len() >= 39 {
            break;
        }
    }
    let trimmed = s.trim_end_matches('_').to_string();
    if is_valid_key(&trimmed) && trimmed.len() > 11 {
        trimmed
    } else {
        format!("r_{tid_hex}_workspace")
    }
}

/// Builds a validated, closed-schema v2.0 screen tailored to a custom role name.
/// Stored strictly as JSONB in Neon PostgreSQL — never mutates application source files.
fn build_role_screen_spec(tenant_id: Uuid, role_name: &str) -> Result<GeneratedRoleScreen, AppError> {
    let slug = sanitize_role_slug(tenant_id, role_name);
    let lower = role_name.to_lowercase();

    let (title, description, icon, statuses, fields) =
        if lower.contains("clinic")
            || lower.contains("coordinator")
            || lower.contains("patient")
            || lower.contains("reception")
        {
            (
                format!("{role_name} Queue"),
                format!("Track appointments, follow-ups, and handoffs for {role_name}."),
                "clipboard_check",
                json!([
                    { "key": "scheduled", "label": "Scheduled" },
                    { "key": "checked_in", "label": "Checked In" },
                    { "key": "follow_up", "label": "Follow-up" },
                    { "key": "completed", "label": "Completed" }
                ]),
                json!([
                    { "key": "patient_name", "label": "Patient / Client", "type": "text", "required": true },
                    { "key": "provider", "label": "Assigned Doctor / Staff", "type": "text", "required": false },
                    { "key": "visit_date", "label": "Appointment Date", "type": "date", "required": false },
                    { "key": "priority", "label": "Priority", "type": "select", "options": ["Routine", "High", "Urgent"], "required": true }
                ]),
            )
        } else if lower.contains("dispatch")
            || lower.contains("fleet")
            || lower.contains("driver")
            || lower.contains("logistics")
            || lower.contains("warehouse")
        {
            (
                format!("{role_name} Board"),
                format!("Manage dispatches, vehicles, and delivery handoffs for {role_name}."),
                "package",
                json!([
                    { "key": "queued", "label": "Queued" },
                    { "key": "dispatched", "label": "Dispatched" },
                    { "key": "in_transit", "label": "In Transit" },
                    { "key": "delivered", "label": "Delivered" }
                ]),
                json!([
                    { "key": "load_ref", "label": "Order / Load Ref", "type": "text", "required": true },
                    { "key": "carrier", "label": "Vehicle / Carrier", "type": "text", "required": false },
                    { "key": "eta_date", "label": "ETA Date", "type": "date", "required": false },
                    { "key": "priority", "label": "Priority", "type": "select", "options": ["Standard", "Express", "Urgent"], "required": true }
                ]),
            )
        } else if lower.contains("account")
            || lower.contains("client")
            || lower.contains("sales")
            || lower.contains("success")
            || lower.contains("renewal")
        {
            (
                format!("{role_name} Accounts"),
                format!("Track client health, values, and upcoming renewals for {role_name}."),
                "briefcase",
                json!([
                    { "key": "onboarding", "label": "Onboarding" },
                    { "key": "active", "label": "Active" },
                    { "key": "renewal_due", "label": "Renewal Due" },
                    { "key": "at_risk", "label": "At Risk" }
                ]),
                json!([
                    { "key": "client_name", "label": "Client", "type": "text", "required": true },
                    { "key": "value_aed", "label": "Value (AED)", "type": "currency_aed", "required": false },
                    { "key": "renewal_date", "label": "Renewal Date", "type": "date", "required": false },
                    { "key": "health", "label": "Health", "type": "select", "options": ["Healthy", "Watch", "At Risk"], "required": true }
                ]),
            )
        } else if lower.contains("compliance")
            || lower.contains("kyc")
            || lower.contains("legal")
            || lower.contains("audit")
            || lower.contains("safety")
            || lower.contains("hse")
        {
            (
                format!("{role_name} Register"),
                format!("Review files, references, and deadlines for {role_name}."),
                "shield_alert",
                json!([
                    { "key": "pending", "label": "Pending" },
                    { "key": "in_review", "label": "In Review" },
                    { "key": "action_needed", "label": "Action Needed" },
                    { "key": "cleared", "label": "Cleared" }
                ]),
                json!([
                    { "key": "entity_name", "label": "Entity / File", "type": "text", "required": true },
                    { "key": "reference_no", "label": "Reference No.", "type": "text", "required": false },
                    { "key": "due_date", "label": "Due Date", "type": "date", "required": false },
                    { "key": "severity", "label": "Risk Level", "type": "select", "options": ["low", "medium", "high", "critical"], "required": true }
                ]),
            )
        } else if lower.contains("finance")
            || lower.contains("billing")
            || lower.contains("invoice")
            || lower.contains("collection")
        {
            (
                format!("{role_name} Queue"),
                format!("Track pending invoices, follow-ups, and collections for {role_name}."),
                "file_text",
                json!([
                    { "key": "pending", "label": "Pending" },
                    { "key": "follow_up", "label": "Follow-up Sent" },
                    { "key": "partial", "label": "Partial" },
                    { "key": "paid", "label": "Paid" }
                ]),
                json!([
                    { "key": "customer", "label": "Customer", "type": "text", "required": true },
                    { "key": "invoice_no", "label": "Invoice No.", "type": "text", "required": false },
                    { "key": "amount_aed", "label": "Amount (AED)", "type": "currency_aed", "required": false },
                    { "key": "due_date", "label": "Due Date", "type": "date", "required": false }
                ]),
            )
        } else if lower.contains("hr")
            || lower.contains("recruit")
            || lower.contains("talent")
            || lower.contains("people")
        {
            (
                format!("{role_name} Board"),
                format!("Track candidates, interviews, and onboarding for {role_name}."),
                "briefcase",
                json!([
                    { "key": "applied", "label": "Applied" },
                    { "key": "interview", "label": "Interview" },
                    { "key": "offer", "label": "Offer" },
                    { "key": "joined", "label": "Joined" }
                ]),
                json!([
                    { "key": "candidate", "label": "Candidate", "type": "text", "required": true },
                    { "key": "position", "label": "Position", "type": "text", "required": false },
                    { "key": "target_start", "label": "Target Start", "type": "date", "required": false }
                ]),
            )
        } else {
            (
                format!("{role_name} Workspace"),
                format!("Day-to-day queue, items, and status board for {role_name}."),
                "clipboard_check",
                json!([
                    { "key": "todo", "label": "To Do" },
                    { "key": "in_progress", "label": "In Progress" },
                    { "key": "review", "label": "Review" },
                    { "key": "done", "label": "Done" }
                ]),
                json!([
                    { "key": "owner_contact", "label": "Owner / Contact", "type": "text", "required": true },
                    { "key": "reference", "label": "Reference", "type": "text", "required": false },
                    { "key": "due_date", "label": "Due Date", "type": "date", "required": false },
                    { "key": "priority", "label": "Priority", "type": "select", "options": ["Low", "Medium", "High"], "required": true }
                ]),
            )
        };

    let manifest: Value = json!({
        "schema_version": "2.0",
        "module_slug": slug,
        "title": title,
        "description": description,
        "icon": icon,
        "statuses": statuses,
        "fields": fields,
        "widgets": [
            { "id": "kpi_total", "type": "kpi_card", "title": "Total Items", "metric": "count" },
            { "id": "chart_status", "type": "chart_bar", "title": "Items by Status", "group_by": "status" },
            { "id": "table_main", "type": "data_table", "title": title },
            { "id": "board_main", "type": "kanban_board", "title": "Workflow Board" }
        ]
    });

    let manifest_text = validate_manifest_v2(&manifest, &slug)?;
    Ok(GeneratedRoleScreen {
        slug,
        title,
        description,
        manifest_text,
    })
}

/// Returns members, roles (with permission codes), pending invitations, and live seat usage.
/// Enforces `members:read` inside `security.list_tenant_members()` & `security.list_invitations()`.
pub async fn get_team(
    State(state): State<AppState>,
    user: TenantUser,
) -> Result<Json<TeamResponse>, AppError> {
    let tid = user.tenant_id;

    let response = with_tenant_tx(&state, user.user_id, tid, move |tx| {
        Box::pin(async move {
            let members = sqlx::query_as::<_, TeamMemberDto>(
                "SELECT user_id, full_name, email, role_name, status \
                 FROM security.list_tenant_members()",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let invitations = sqlx::query_as::<_, PendingInviteDto>(
                "SELECT id, email, role_id, role_name, expires_at, created_at \
                 FROM security.list_invitations()",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let roles = sqlx::query_as::<_, RoleDto>(
                "SELECT r.id, r.name, r.is_system_role, \
                        COALESCE(ARRAY( \
                            SELECT p.code \
                            FROM platform.role_permissions rp \
                            JOIN platform.permissions p ON p.id = rp.permission_id \
                            WHERE rp.tenant_id = r.tenant_id \
                              AND rp.role_id = r.id \
                              AND p.is_platform_reserved = FALSE \
                            ORDER BY p.code ASC \
                        ), ARRAY[]::text[]) AS permission_codes \
                 FROM platform.roles r \
                 WHERE r.tenant_id = $1 \
                 ORDER BY r.is_system_role DESC, r.name ASC",
            )
            .bind(tid)
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let assignable_permissions: Vec<String> = sqlx::query_scalar(
                "SELECT p.code \
                 FROM platform.permissions p \
                 WHERE p.is_platform_reserved = FALSE \
                 ORDER BY p.code ASC",
            )
            .fetch_all(&mut **tx)
            .await
            .map_err(map_sqlx_error)?;

            let seat_limit: i32 = sqlx::query_scalar(
                "SELECT seat_limit FROM platform.subscriptions WHERE tenant_id = $1",
            )
            .bind(tid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx_error)?
            .unwrap_or(5);

            let active_members = members.iter().filter(|m| m.status == "active").count() as i64;
            let pending_invitations = invitations.len() as i64;
            let seats_used = active_members + pending_invitations;

            Ok(TeamResponse {
                seat_limit,
                active_members,
                pending_invitations,
                seats_used,
                members,
                roles,
                invitations,
                assignable_permissions,
            })
        })
    })
    .await?;

    Ok(Json(response))
}

/// Create a custom tenant-scoped role, assign non-reserved permissions, and optionally
/// provision a private tailored v2.0 workspace screen in the same transaction.
pub async fn create_role(
    State(state): State<AppState>,
    user: TenantUser,
    Json(req): Json<CreateRoleRequest>,
) -> Result<(StatusCode, Json<CreateRoleResponse>), AppError> {
    let clean_name = req.name.trim().to_string();
    if clean_name.len() < 2 || clean_name.len() > 48 {
        return Err(AppError::bad_request(
            "Role name must be between 2 and 48 characters.",
        ));
    }
    if clean_name.eq_ignore_ascii_case("owner") {
        return Err(AppError::bad_request("Cannot create another owner role."));
    }
    let codes: Vec<String> = req
        .permission_codes
        .into_iter()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .collect();

    let screen_spec = if req.auto_create_screen {
        Some(build_role_screen_spec(user.tenant_id, &clean_name)?)
    } else {
        None
    };

    let created_name = clean_name.clone();
    let created_codes = codes.clone();
    let created_screen_slug = screen_spec.as_ref().map(|s| s.slug.clone());
    let created_screen_title = screen_spec.as_ref().map(|s| s.title.clone());

    let role_id: Uuid = with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            let id: Uuid = sqlx::query_scalar("SELECT security.create_role($1)")
                .bind(&created_name)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;

            if !created_codes.is_empty() {
                sqlx::query("SELECT security.set_role_permissions($1, $2)")
                    .bind(id)
                    .bind(&created_codes)
                    .execute(&mut **tx)
                    .await
                    .map_err(map_sqlx_error)?;
            }

            if let Some(spec) = screen_spec {
                sqlx::query_scalar::<_, Uuid>(
                    "SELECT security.publish_private_module_manifest($1::text::extensions.citext, $2, $3, $4, $5)",
                )
                .bind(&spec.slug)
                .bind(&spec.title)
                .bind(&spec.description)
                .bind("1.0.0")
                .bind(&spec.manifest_text)
                .fetch_one(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            }

            Ok(id)
        })
    })
    .await?;

    Ok((
        StatusCode::CREATED,
        Json(CreateRoleResponse {
            role: RoleDto {
                id: role_id,
                name: clean_name,
                is_system_role: false,
                permission_codes: codes,
            },
            created_screen_slug,
            created_screen_title,
        }),
    ))
}

/// Update permissions for an existing non-owner role via `security.set_role_permissions`.
pub async fn set_role_permissions(
    State(state): State<AppState>,
    user: TenantUser,
    Path(role_id): Path<Uuid>,
    Json(req): Json<UpdateRolePermissionsRequest>,
) -> Result<StatusCode, AppError> {
    let codes: Vec<String> = req
        .permission_codes
        .into_iter()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
        .collect();

    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.set_role_permissions($1, $2)")
                .bind(role_id)
                .bind(&codes)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn set_member_role(
    State(state): State<AppState>,
    user: TenantUser,
    Path(target_user_id): Path<Uuid>,
    Json(req): Json<UpdateMemberRoleRequest>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.set_member_role($1, $2)")
                .bind(target_user_id)
                .bind(req.role_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn revoke_member(
    State(state): State<AppState>,
    user: TenantUser,
    Path(target_user_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    with_tenant_tx(&state, user.user_id, user.tenant_id, move |tx| {
        Box::pin(async move {
            sqlx::query("SELECT security.revoke_member($1)")
                .bind(target_user_id)
                .execute(&mut **tx)
                .await
                .map_err(map_sqlx_error)?;
            Ok(())
        })
    })
    .await?;

    Ok(StatusCode::NO_CONTENT)
}
