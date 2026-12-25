pub mod auth;
pub mod auth_rate_limit;
pub mod billing;
pub mod briefing;
pub mod connectors;
pub mod crm_migrate;
pub mod documents;
pub mod dynamic_modules;
pub mod health;
pub mod invitations;
pub mod lead_360;
pub mod leads;
pub mod marketplace;
pub mod mcp;
pub mod me;
pub mod oauth;
pub mod operations;
pub mod pipelines;
pub mod quotations;
pub mod safety;
pub mod sequences;
pub mod tasks;
pub mod team;
pub mod tenant_db;
pub mod tenants;
pub mod user_views;
pub mod webhooks;

use axum::routing::{delete, get, patch, post};
use axum::Router;

use crate::db::AppState;

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/health", get(health::get_health))
        // Auth routes (auth_pool / moduiq_auth ONLY)
        .route("/auth/register", post(auth::register))
        .route("/auth/verify-email", post(auth::verify_email))
        .route("/auth/login", post(auth::login))
        .route("/auth/refresh", post(auth::refresh))
        .route(
            "/auth/password-reset/request",
            post(auth::request_password_reset),
        )
        .route("/auth/password-reset/confirm", post(auth::reset_password))
        // Onboarding (auth_pool / moduiq_auth)
        .route("/tenants/onboard", post(tenants::onboard_tenant))
        // Invitations (create/list/revoke on runtime_pool via with_tenant_tx; accept on auth_pool)
        .route(
            "/invitations",
            post(invitations::create_invitation).get(invitations::list_invitations),
        )
        .route("/invitations/accept", post(invitations::accept_invitation))
        .route("/invitations/{id}", delete(invitations::revoke_invitation))
        // Dynamic sidebar context (runtime_pool via with_tenant_tx)
        .route("/me", get(me::get_me))
        // CRM Leads (runtime_pool via with_tenant_tx)
        .route("/leads", get(leads::list_leads).post(leads::create_lead))
        .route("/leads/import", post(leads::import_leads))
        .route("/crm/migrate/fetch", post(crm_migrate::fetch_and_import))
        .route(
            "/leads/{id}",
            get(leads::get_lead)
                .patch(leads::update_lead)
                .delete(leads::delete_lead),
        )
        .route("/leads/{id}/restore", post(leads::restore_lead))
        .route("/leads/{id}/360", get(lead_360::get_lead_360))
        .route("/leads/{id}/activities", post(lead_360::create_lead_activity))
        .route("/leads/{id}/score", post(lead_360::recalculate_lead_score))
        // Multi-Pipeline Deals & Stage Probabilities
        .route(
            "/pipelines",
            get(pipelines::list_pipelines).post(pipelines::create_pipeline),
        )
        .route("/pipelines/{id}", patch(pipelines::update_pipeline))
        // Email & WhatsApp Follow-Up Sequences
        .route(
            "/sequences",
            get(sequences::list_sequences).post(sequences::create_sequence),
        )
        .route(
            "/sequences/{id}",
            patch(sequences::update_sequence).delete(sequences::delete_sequence),
        )
        .route("/sequences/{id}/enroll", post(sequences::enroll_lead))
        .route("/enrollments/{id}", patch(sequences::update_enrollment))
        .route("/enrollments/{id}/advance", post(sequences::advance_enrollment))
        // Stockroom Fulfillment & Fleet Dispatch
        .route(
            "/operations/orders",
            get(operations::list_orders).post(operations::create_order),
        )
        .route("/operations/orders/{id}", patch(operations::update_order))
        .route("/operations/seed", post(operations::seed_sample_operations))
        // CRM Tasks & Follow-ups (runtime_pool via with_tenant_tx)
        .route("/tasks", get(tasks::list_tasks).post(tasks::create_task))
        .route(
            "/tasks/{id}",
            patch(tasks::update_task).delete(tasks::delete_task),
        )
        .route("/tasks/{id}/restore", post(tasks::restore_task))
        // Per-(tenant_id, user_id) JSONB layout persistence (runtime_pool via with_tenant_tx)
        .route(
            "/user-views/{view_key}",
            get(user_views::get_user_view).put(user_views::put_user_view),
        )
        // Feature Marketplace (runtime_pool via with_tenant_tx)
        .route("/marketplace", get(marketplace::list_marketplace))
        .route(
            "/marketplace/{slug}/toggle",
            post(marketplace::toggle_module),
        )
        // Declarative v2.0 Dynamic Modules & JSONB Records (runtime_pool via with_tenant_tx)
        .route(
            "/modules/active/manifests",
            get(dynamic_modules::list_active_manifests),
        )
        .route(
            "/modules/manifests",
            post(dynamic_modules::publish_manifest),
        )
        .route(
            "/modules/{slug}/records",
            get(dynamic_modules::list_records).post(dynamic_modules::create_record),
        )
        .route(
            "/modules/{slug}/records/{id}",
            patch(dynamic_modules::update_record).delete(dynamic_modules::delete_record),
        )
        .route(
            "/modules/{slug}/records/{id}/restore",
            post(dynamic_modules::restore_record),
        )
        // Screen builder drafts, publish, and rollback (runtime_pool via with_tenant_tx)
        .route(
            "/modules/{slug}/builder",
            get(dynamic_modules::get_screen_builder),
        )
        .route(
            "/modules/{slug}/draft",
            post(dynamic_modules::save_screen_draft),
        )
        .route(
            "/modules/{slug}/publish",
            post(dynamic_modules::publish_screen_draft),
        )
        .route(
            "/modules/{slug}/rollback",
            post(dynamic_modules::rollback_screen),
        )
        // Team & Roles (runtime_pool via with_tenant_tx)
        .route("/team", get(team::get_team))
        .route("/team/roles", post(team::create_role))
        .route(
            "/team/roles/{role_id}/permissions",
            patch(team::set_role_permissions),
        )
        .route("/team/members/{user_id}/role", post(team::set_member_role))
        .route("/team/members/{user_id}", delete(team::revoke_member))
        // Inbound WhatsApp / Meta Ads / n8n Webhook Receiver (Bearer token leads:write scope)
        .route("/webhooks/inbound", post(webhooks::inbound_webhook))
        // CRM Documents & Neon Object Storage (runtime_pool via with_tenant_tx)
        .route("/documents", get(documents::list_documents))
        .route("/documents/upload-url", post(documents::create_upload_url))
        .route(
            "/documents/{id}/download-url",
            get(documents::get_download_url),
        )
        .route("/documents/{id}", delete(documents::delete_document))
        // Quotations & Payment Tracking (runtime_pool via with_tenant_tx)
        .route(
            "/quotations",
            get(quotations::list_quotations).post(quotations::create_quotation),
        )
        .route(
            "/quotations/{id}",
            patch(quotations::update_quotation).delete(quotations::delete_quotation),
        )
        // Weekly Voice Call Briefing (runtime_pool via with_tenant_tx)
        .route("/briefing/weekly", get(briefing::get_weekly_briefing))
        .route("/briefing/weekly/call-now", post(briefing::trigger_weekly_call))
        // Hybrid Shared / Dedicated Tenant Database & Read-Only SQL Explorer
        .route(
            "/settings/database",
            get(tenant_db::get_database_settings).put(tenant_db::update_database_settings),
        )
        .route("/settings/database/query", post(tenant_db::run_readonly_sql))
        .route("/billing", get(billing::get_billing))
        .route("/audit-logs", get(billing::list_audit_logs))
        // HITL Safety Approval Queue (runtime_pool via with_tenant_tx)
        .route("/safety/pending-actions", get(safety::list_pending_actions))
        .route(
            "/safety/pending-actions/{id}/resolve",
            post(safety::resolve_pending_action),
        )
        // ModuIQ MCP Server (Streamable HTTP JSON-RPC 2.0 + RFC 9728 metadata + scoped PAT management)
        .route(
            "/.well-known/oauth-protected-resource",
            get(mcp::oauth_protected_resource),
        )
        .route(
            "/.well-known/oauth-protected-resource/mcp",
            get(mcp::oauth_protected_resource),
        )
        // OAuth 2.1 Authorization Server for MCP clients (RFC 8414 metadata, DCR, PKCE, refresh, revoke)
        .route(
            "/.well-known/oauth-authorization-server",
            get(oauth::authorization_server_metadata),
        )
        .route("/oauth/register", post(oauth::register_client))
        .route("/oauth/client/{client_id}", get(oauth::get_client))
        .route(
            "/oauth/authorize/approve",
            post(oauth::authorize_decision),
        )
        .route("/oauth/token", post(oauth::token))
        .route("/oauth/revoke", post(oauth::revoke))
        .route("/mcp", post(mcp::mcp_handler))
        .route(
            "/mcp/tokens",
            get(mcp::list_tokens).post(mcp::create_token),
        )
        .route("/mcp/tokens/{id}", delete(mcp::revoke_token))
        // Outbound MCP Client & Encrypted Connector Vault (runtime_pool via with_tenant_tx)
        .route(
            "/connectors",
            get(connectors::list_connectors).post(connectors::create_connector),
        )
        .route(
            "/connectors/{id}",
            patch(connectors::update_connector).delete(connectors::delete_connector),
        )
        .with_state(state)
}
