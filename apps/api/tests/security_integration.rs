use std::time::Duration;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use chrono::Utc;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tokio::task::JoinSet;
use tower::ServiceExt;
use uuid::Uuid;

use moduiq_api::config::AppConfig;
use moduiq_api::db::{with_signed_context_tx, with_tenant_tx, AppState};
use moduiq_api::routes;
use moduiq_api::security::{sign_user_context, DB_CTX_TTL_SECS};

/// Cap on integration tests that hold database pools at the same time.
/// The database role has a limited connection budget, so 20 parallel tests
/// exhaust it and fail with `PoolTimedOut`.
const MAX_CONCURRENT_DB_TESTS: usize = 4;

static DB_TEST_SEMAPHORE: tokio::sync::Semaphore =
    tokio::sync::Semaphore::const_new(MAX_CONCURRENT_DB_TESTS);

/// Returns the shared test state plus a permit. Keep the permit alive for the
/// whole test (bind it to a variable) so no more than `MAX_CONCURRENT_DB_TESTS`
/// tests use the database at once.
async fn test_state() -> (AppState, tokio::sync::SemaphorePermit<'static>) {
    let permit = DB_TEST_SEMAPHORE
        .acquire()
        .await
        .expect("test semaphore closed");
    if dotenvy::dotenv().is_err() {
        let _ = dotenvy::from_filename("../../.env");
    }
    let config = AppConfig::from_env().expect("valid .env config required for integration tests");
    let state = AppState::init(config)
        .await
        .expect("failed to initialize dual pools");
    (state, permit)
}

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    bearer: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(tok) = bearer {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = match body {
        Some(val) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(val.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let mut req = req;
    // Use a unique client IP per request so shared rate-limit rows from one
    // test run do not block another test or a rerun in the same minute.
    let random = Uuid::new_v4();
    let bytes = random.as_bytes();
    let ip = std::net::IpAddr::V4(std::net::Ipv4Addr::new(
        10, bytes[0], bytes[1], bytes[2],
    ));
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo(std::net::SocketAddr::new(
            ip,
            40000,
        )));

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, json)
}

async fn mcp_call_tool(
    app: &axum::Router,
    token: &str,
    id: i64,
    name: &str,
    args: Value,
) -> Value {
    let (_, resp) = send_json(
        app,
        Method::POST,
        "/mcp",
        Some(token),
        Some(json!({
            "jsonrpc": "2.0", "id": id, "method": "tools/call",
            "params": { "name": name, "arguments": args }
        })),
    )
    .await;
    resp
}

async fn mcp_tools_call(
    app: &axum::Router,
    token: &str,
    id: i64,
) -> (StatusCode, Value) {
    send_json(
        app,
        Method::POST,
        "/mcp",
        Some(token),
        Some(json!({
            "jsonrpc": "2.0", "id": id, "method": "tools/call",
            "params": { "name": "list_leads", "arguments": {} }
        })),
    )
    .await
}

async fn send_json_from_ip(
    app: &axum::Router,
    uri: &str,
    ip: std::net::SocketAddr,
    body: Value,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let req = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let mut req = req;
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo(ip));
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, headers, json)
}

async fn send_json_from_ip_with_xff(
    app: &axum::Router,
    uri: &str,
    ip: std::net::SocketAddr,
    forwarded_for: &str,
    body: Value,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let req = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .header("x-forwarded-for", forwarded_for)
        .body(Body::from(body.to_string()))
        .unwrap();
    let mut req = req;
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo(ip));
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, headers, json)
}

async fn send_form_from_ip(
    app: &axum::Router,
    uri: &str,
    ip: std::net::SocketAddr,
    fields: &[(&str, &str)],
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in fields {
        ser.append_pair(k, v);
    }
    let req = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(Body::from(ser.finish()))
        .unwrap();
    let mut req = req;
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo(ip));
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, headers, json)
}

async fn send_form(
    app: &axum::Router,
    uri: &str,
    fields: &[(&str, &str)],
) -> (StatusCode, Value) {
    let mut ser = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in fields {
        ser.append_pair(k, v);
    }
    let req = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(Body::from(ser.finish()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(Value::Null)
    };
    (status, json)
}

async fn register_verify_login(app: &axum::Router, label: &str) -> (Uuid, String, String, String) {
    let uniq = Uuid::new_v4().simple().to_string();
    let email = format!("{label}-{uniq}@moduiq-test.local");
    let password = "ModuIQ!StrongTestPassword2026";

    let (reg_status, reg_body) = send_json(
        app,
        Method::POST,
        "/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": password,
            "full_name": format!("Test {label}")
        })),
    )
    .await;
    assert_eq!(reg_status, StatusCode::CREATED, "register failed: {reg_body}");
    let user_id = Uuid::parse_str(reg_body["user_id"].as_str().unwrap()).unwrap();
    let verify_tok = reg_body["dev_verification_token"]
        .as_str()
        .expect("dev verification token missing")
        .to_string();

    let (ver_status, ver_body) = send_json(
        app,
        Method::POST,
        "/auth/verify-email",
        None,
        Some(json!({ "token": verify_tok })),
    )
    .await;
    assert_eq!(ver_status, StatusCode::OK, "verify failed: {ver_body}");
    assert_eq!(ver_body["verified"], true);

    let (login_status, login_body) = send_json(
        app,
        Method::POST,
        "/auth/login",
        None,
        Some(json!({ "email": email, "password": password })),
    )
    .await;
    assert_eq!(login_status, StatusCode::OK, "login failed: {login_body}");
    let access = login_body["access_token"].as_str().unwrap().to_string();
    let refresh = login_body["refresh_token"].as_str().unwrap().to_string();

    (user_id, email, access, refresh)
}

async fn onboard(
    app: &axum::Router,
    bearer: &str,
    label: &str,
    blueprint: &str,
) -> (Uuid, String) {
    let uniq = Uuid::new_v4().simple().to_string();
    let slug = format!("t-{label}-{}", &uniq[..10]);
    let (status, body) = send_json(
        app,
        Method::POST,
        "/tenants/onboard",
        Some(bearer),
        Some(json!({
            "name": format!("ModuIQ {label} Workspace"),
            "slug": slug,
            "blueprint_slug": blueprint
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "onboard failed: {body}");
    let tid = Uuid::parse_str(body["tenant_id"].as_str().unwrap()).unwrap();
    let tok = body["access_token"].as_str().unwrap().to_string();
    (tid, tok)
}

#[tokio::test]
async fn test_auth_onboard_me_and_cross_tenant_isolation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (user_a, _email_a, tok_a_no_tid, _ref_a) = register_verify_login(&app, "iso-a").await;
    let (tenant_a, tok_a) = onboard(&app, &tok_a_no_tid, "a", "fleet").await;

    let (_user_b, _email_b, tok_b_no_tid, _ref_b) = register_verify_login(&app, "iso-b").await;
    let (tenant_b, tok_b) = onboard(&app, &tok_b_no_tid, "b", "education").await;

    // GET /me returns owner role, non-reserved permissions, and tenant-specific active module.
    let (me_a_status, me_a) = send_json(&app, Method::GET, "/me", Some(&tok_a), None).await;
    assert_eq!(me_a_status, StatusCode::OK, "GET /me failed: {me_a}");
    assert_eq!(me_a["role"]["name"], "owner");
    assert_eq!(me_a["tenant"]["id"], tenant_a.to_string());
    let perms_a: Vec<&str> = me_a["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert!(perms_a.contains(&"roles:manage"));
    assert!(perms_a.contains(&"modules:manage"));
    assert!(perms_a.contains(&"members:invite"));
    assert!(!perms_a.contains(&"platform:super_admin"));
    assert!(!perms_a.contains(&"billing:override"));
    let mods_a: Vec<&str> = me_a["active_modules"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["slug"].as_str().unwrap())
        .collect();
    assert_eq!(mods_a, vec!["fleet", "risk_register"]);

    let (me_b_status, me_b) = send_json(&app, Method::GET, "/me", Some(&tok_b), None).await;
    assert_eq!(me_b_status, StatusCode::OK, "GET /me B failed: {me_b}");
    let mods_b: Vec<&str> = me_b["active_modules"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["slug"].as_str().unwrap())
        .collect();
    assert_eq!(mods_b, vec!["education", "retainer_renewals"]);

    // Cross-tenant isolation: inside User A + Tenant A context, Tenant B rows MUST be 0.
    let (tenants_seen, members_seen, installs_seen) =
        with_tenant_tx(&state, user_a, tenant_a, move |tx| {
            Box::pin(async move {
                let t: i64 =
                    sqlx::query_scalar("SELECT COUNT(*) FROM platform.tenants WHERE id = $1")
                        .bind(tenant_b)
                        .fetch_one(&mut **tx)
                        .await?;
                let m: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM platform.tenant_memberships WHERE tenant_id = $1",
                )
                .bind(tenant_b)
                .fetch_one(&mut **tx)
                .await?;
                let i: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM application_engine.tenant_installations WHERE tenant_id = $1",
                )
                .bind(tenant_b)
                .fetch_one(&mut **tx)
                .await?;
                Ok((t, m, i))
            })
        })
        .await
        .expect("tenant A tx should succeed");
    assert_eq!(tenants_seen, 0, "cross-tenant leak in platform.tenants");
    assert_eq!(members_seen, 0, "cross-tenant leak in platform.tenant_memberships");
    assert_eq!(installs_seen, 0, "cross-tenant leak in tenant_installations");

    // User A attempting to open a signed context for Tenant B MUST fail closed.
    let cross_res = with_tenant_tx(&state, user_a, tenant_b, |_tx| {
        Box::pin(async move { Ok::<(), _>(()) })
    })
    .await;
    assert!(cross_res.is_err(), "user A must not enter tenant B context");
}

#[tokio::test]
async fn test_missing_and_invalid_hmac_rejected_with_zero_rows() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (user_a, _email, tok_a_no_tid, _ref) = register_verify_login(&app, "hmac").await;
    let (tenant_a, _tok_a) = onboard(&app, &tok_a_no_tid, "hmac", "fleet").await;

    // 1. Missing context on runtime_pool returns 0 rows on FORCE RLS tables.
    let mut conn = state.runtime_pool.acquire().await.unwrap();
    let t_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM platform.tenants")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    let m_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM platform.tenant_memberships")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    let i_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM application_engine.tenant_installations")
            .fetch_one(&mut *conn)
            .await
            .unwrap();
    assert_eq!(t_count, 0, "missing HMAC must see 0 tenants");
    assert_eq!(m_count, 0, "missing HMAC must see 0 memberships");
    assert_eq!(i_count, 0, "missing HMAC must see 0 installations");

    let now = Utc::now().timestamp();
    let exp_ok = now + DB_CTX_TTL_SECS;

    // 2. Invalid signature rejected.
    let bad_sig = "0".repeat(64);
    let res_bad_sig = with_signed_context_tx(
        &state,
        &state.config.hmac_key_id,
        user_a,
        tenant_a,
        exp_ok,
        &bad_sig,
        |_tx| Box::pin(async move { Ok(()) }),
    )
    .await;
    assert_eq!(res_bad_sig.unwrap_err().status(), StatusCode::UNAUTHORIZED);

    // 3. Unknown key_id rejected.
    let good_sig = sign_user_context(&state.config.hmac_secret_bytes, user_a, tenant_a, exp_ok);
    let res_bad_key = with_signed_context_tx(
        &state,
        "unknown_key_id",
        user_a,
        tenant_a,
        exp_ok,
        &good_sig,
        |_tx| Box::pin(async move { Ok(()) }),
    )
    .await;
    assert_eq!(res_bad_key.unwrap_err().status(), StatusCode::UNAUTHORIZED);

    // 4. Expired timestamp rejected.
    let exp_past = now - 5;
    let sig_past = sign_user_context(&state.config.hmac_secret_bytes, user_a, tenant_a, exp_past);
    let res_expired = with_signed_context_tx(
        &state,
        &state.config.hmac_key_id,
        user_a,
        tenant_a,
        exp_past,
        &sig_past,
        |_tx| Box::pin(async move { Ok(()) }),
    )
    .await;
    assert_eq!(res_expired.unwrap_err().status(), StatusCode::UNAUTHORIZED);

    // 5. Over-long TTL (>120s) rejected.
    let exp_far = now + 300;
    let sig_far = sign_user_context(&state.config.hmac_secret_bytes, user_a, tenant_a, exp_far);
    let res_far = with_signed_context_tx(
        &state,
        &state.config.hmac_key_id,
        user_a,
        tenant_a,
        exp_far,
        &sig_far,
        |_tx| Box::pin(async move { Ok(()) }),
    )
    .await;
    assert_eq!(res_far.unwrap_err().status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_refresh_token_rotation_and_reuse_revokes_family() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_uid, _email, _access1, refresh1) = register_verify_login(&app, "refresh").await;

    // First rotation succeeds.
    let (rot_status, rot_body) = send_json(
        &app,
        Method::POST,
        "/auth/refresh",
        None,
        Some(json!({ "refresh_token": refresh1 })),
    )
    .await;
    assert_eq!(rot_status, StatusCode::OK, "first refresh failed: {rot_body}");
    let refresh2 = rot_body["refresh_token"].as_str().unwrap().to_string();
    assert_ne!(refresh1, refresh2);

    // Wait past the 10-second concurrent-request grace window in rotate_refresh_token().
    tokio::time::sleep(Duration::from_secs(11)).await;

    // Replaying refresh1 MUST fail with 401 AND revoke the entire family.
    let (reuse_status, _reuse_body) = send_json(
        &app,
        Method::POST,
        "/auth/refresh",
        None,
        Some(json!({ "refresh_token": refresh1 })),
    )
    .await;
    assert_eq!(reuse_status, StatusCode::UNAUTHORIZED, "reused token must fail");

    // Now the legitimate rotated token refresh2 MUST also fail with 401 (family revoked).
    let (family_status, _family_body) = send_json(
        &app,
        Method::POST,
        "/auth/refresh",
        None,
        Some(json!({ "refresh_token": refresh2 })),
    )
    .await;
    assert_eq!(
        family_status,
        StatusCode::UNAUTHORIZED,
        "entire refresh family must be revoked after reuse"
    );
}

#[tokio::test]
async fn test_concurrent_seat_limit_enforcement_at_limit_minus_one() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (owner_id, _email, tok_no_tid, _ref) = register_verify_login(&app, "seat").await;
    let (tenant_id, owner_tok) = onboard(&app, &tok_no_tid, "seat", "fleet").await;

    // Confirm default seat_limit=5 and look up the seeded `member` role ID.
    let (seat_limit, member_role_id): (i32, Uuid) =
        with_tenant_tx(&state, owner_id, tenant_id, move |tx| {
            Box::pin(async move {
                let limit: i32 = sqlx::query_scalar(
                    "SELECT seat_limit FROM platform.subscriptions WHERE tenant_id = $1",
                )
                .bind(tenant_id)
                .fetch_one(&mut **tx)
                .await?;
                let role_id: Uuid = sqlx::query_scalar(
                    "SELECT id FROM platform.roles WHERE tenant_id = $1 AND name = 'member'",
                )
                .bind(tenant_id)
                .fetch_one(&mut **tx)
                .await?;
                Ok((limit, role_id))
            })
        })
        .await
        .unwrap();
    assert_eq!(seat_limit, 5, "expected default starter seat_limit=5");

    // Owner occupies 1 seat; create (seat_limit - 2) = 3 invitations so used = 4 (seat_limit - 1).
    for i in 0..3 {
        let email = format!("pre-{i}-{}@moduiq-test.local", Uuid::new_v4().simple());
        let (status, body) = send_json(
            &app,
            Method::POST,
            "/invitations",
            Some(&owner_tok),
            Some(json!({ "email": email, "role_id": member_role_id })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "pre-invite {i} failed: {body}");
    }

    // Fire 5 concurrent invitations for the single remaining seat.
    let mut set = JoinSet::new();
    for i in 0..5 {
        let app_clone = app.clone();
        let tok_clone = owner_tok.clone();
        let email = format!("race-{i}-{}@moduiq-test.local", Uuid::new_v4().simple());
        set.spawn(async move {
            send_json(
                &app_clone,
                Method::POST,
                "/invitations",
                Some(&tok_clone),
                Some(json!({ "email": email, "role_id": member_role_id })),
            )
            .await
            .0
        });
    }

    let mut created = 0usize;
    let mut rejected = 0usize;
    while let Some(res) = set.join_next().await {
        match res.unwrap() {
            StatusCode::CREATED => created += 1,
            StatusCode::CONFLICT => rejected += 1,
            other => panic!("unexpected HTTP status in seat-limit race: {other}"),
        }
    }

    assert_eq!(created, 1, "exactly 1 concurrent invite must succeed at seat_limit - 1");
    assert_eq!(rejected, 4, "all other 4 concurrent invites must be rejected with 409");

    // Verify GET /invitations shows exactly 4 pending invites (1 owner + 4 invites = 5).
    let (list_status, list_body) =
        send_json(&app, Method::GET, "/invitations", Some(&owner_tok), None).await;
    assert_eq!(list_status, StatusCode::OK);
    assert_eq!(list_body.as_array().unwrap().len(), 4);
}

#[tokio::test]
async fn test_crm_crud_user_views_and_isolation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    // Tenant A owner
    let (owner_a, _email_a, tok_a_no_tid, _ref_a) = register_verify_login(&app, "crm-a").await;
    let (tenant_a, tok_a) = onboard(&app, &tok_a_no_tid, "crm-a", "fleet").await;

    // Second user inside SAME Tenant A (tests per-(tenant_id, user_id) isolation on user_views)
    let (_member_a2, email_a2, tok_a2_no_tid, _ref_a2) =
        register_verify_login(&app, "crm-a2").await;
    let member_role_id: Uuid = with_tenant_tx(&state, owner_a, tenant_a, move |tx| {
        Box::pin(async move {
            let rid: Uuid = sqlx::query_scalar(
                "SELECT id FROM platform.roles WHERE tenant_id = $1 AND name = 'member'",
            )
            .bind(tenant_a)
            .fetch_one(&mut **tx)
            .await?;
            Ok(rid)
        })
    })
    .await
    .unwrap();
    let (inv_status, inv_body) = send_json(
        &app,
        Method::POST,
        "/invitations",
        Some(&tok_a),
        Some(json!({ "email": email_a2, "role_id": member_role_id })),
    )
    .await;
    assert_eq!(inv_status, StatusCode::CREATED, "invite failed: {inv_body}");
    let inv_token = inv_body["dev_invite_token"].as_str().unwrap();
    let (acc_status, acc_body) = send_json(
        &app,
        Method::POST,
        "/invitations/accept",
        Some(&tok_a2_no_tid),
        Some(json!({ "token": inv_token })),
    )
    .await;
    assert_eq!(acc_status, StatusCode::OK, "accept failed: {acc_body}");
    let tok_a2 = acc_body["access_token"].as_str().unwrap().to_string();

    // Tenant B owner
    let (_owner_b, _email_b, tok_b_no_tid, _ref_b) = register_verify_login(&app, "crm-b").await;
    let (_tenant_b, tok_b) = onboard(&app, &tok_b_no_tid, "crm-b", "education").await;

    // 1. Owner A creates lead
    let (lead_status, lead_body) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&tok_a),
        Some(json!({
            "full_name": "Tariq Al-Zaabi",
            "company_name": "Dubai Freight Co",
            "phone": "+971501234567",
            "source": "whatsapp",
            "stage": "new",
            "estimated_value_aed": 45000.50,
            "ai_score": 88,
            "notes": "Interested in 12 fleet trackers"
        })),
    )
    .await;
    assert_eq!(lead_status, StatusCode::CREATED, "create lead failed: {lead_body}");
    let lead_id = Uuid::parse_str(lead_body["id"].as_str().unwrap()).unwrap();
    assert_eq!(lead_body["stage"], "new");
    assert_eq!(lead_body["activity_log"].as_array().unwrap().len(), 1);

    // 2. Owner A moves stage & appends WhatsApp note
    let (patch_status, patch_body) = send_json(
        &app,
        Method::PATCH,
        &format!("/leads/{lead_id}"),
        Some(&tok_a),
        Some(json!({
            "stage": "qualified",
            "position": 0,
            "append_note": "AI qualification confirmed budget > 40k AED",
            "append_kind": "whatsapp"
        })),
    )
    .await;
    assert_eq!(patch_status, StatusCode::OK, "patch lead failed: {patch_body}");
    assert_eq!(patch_body["stage"], "qualified");
    assert_eq!(patch_body["activity_log"].as_array().unwrap().len(), 3);

    // 3. Owner A creates linked task & marks done
    let (task_status, task_body) = send_json(
        &app,
        Method::POST,
        "/tasks",
        Some(&tok_a),
        Some(json!({
            "lead_id": lead_id,
            "title": "Send VAT invoice quote",
            "priority": "high",
            "due_date": "2026-12-22"
        })),
    )
    .await;
    assert_eq!(task_status, StatusCode::CREATED, "create task failed: {task_body}");
    let task_id = Uuid::parse_str(task_body["id"].as_str().unwrap()).unwrap();
    assert_eq!(task_body["lead_name"], "Tariq Al-Zaabi");

    let (done_status, done_body) = send_json(
        &app,
        Method::PATCH,
        &format!("/tasks/{task_id}"),
        Some(&tok_a),
        Some(json!({ "status": "done" })),
    )
    .await;
    assert_eq!(done_status, StatusCode::OK, "update task failed: {done_body}");
    assert!(done_body["completed_at"].is_string());

    // 4. Owner A saves JSONB user view
    let layout = json!({ "stage_order": ["qualified", "new", "proposal", "negotiation", "won", "lost"] });
    let (put_status, put_body) = send_json(
        &app,
        Method::PUT,
        "/user-views/leads_kanban",
        Some(&tok_a),
        Some(json!({ "layout_json": layout })),
    )
    .await;
    assert_eq!(put_status, StatusCode::OK, "put user view failed: {put_body}");
    assert_eq!(put_body["layout_json"], layout);

    // 5. Same-tenant cross-user isolation on user_views: Member A2 sees {} (empty object)!
    let (a2_view_status, a2_view) = send_json(
        &app,
        Method::GET,
        "/user-views/leads_kanban",
        Some(&tok_a2),
        None,
    )
    .await;
    assert_eq!(a2_view_status, StatusCode::OK);
    assert_eq!(a2_view["layout_json"], json!({}));

    // 6. Cross-tenant isolation: Tenant B sees 0 leads, 0 tasks, 404 on lead_id, {} on user_views.
    let (b_leads_status, b_leads) =
        send_json(&app, Method::GET, "/leads", Some(&tok_b), None).await;
    assert_eq!(b_leads_status, StatusCode::OK);
    assert_eq!(b_leads.as_array().unwrap().len(), 0);

    let (b_lead_status, _) =
        send_json(&app, Method::GET, &format!("/leads/{lead_id}"), Some(&tok_b), None).await;
    assert_eq!(b_lead_status, StatusCode::NOT_FOUND);

    let (b_tasks_status, b_tasks) =
        send_json(&app, Method::GET, "/tasks", Some(&tok_b), None).await;
    assert_eq!(b_tasks_status, StatusCode::OK);
    assert_eq!(b_tasks.as_array().unwrap().len(), 0);

    let (b_view_status, b_view) = send_json(
        &app,
        Method::GET,
        "/user-views/leads_kanban",
        Some(&tok_b),
        None,
    )
    .await;
    assert_eq!(b_view_status, StatusCode::OK);
    assert_eq!(b_view["layout_json"], json!({}));

    // 7. Owner A deletes task and lead cleanly.
    let (del_task, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/tasks/{task_id}"),
        Some(&tok_a),
        None,
    )
    .await;
    assert_eq!(del_task, StatusCode::NO_CONTENT);

    let (del_lead, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/leads/{lead_id}"),
        Some(&tok_a),
        None,
    )
    .await;
    assert_eq!(del_lead, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn test_marketplace_team_billing_and_audit_rbac() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (owner_id, _email_o, tok_o_no_tid, _ref_o) = register_verify_login(&app, "mkt-o").await;
    let (tenant_id, owner_tok) = onboard(&app, &tok_o_no_tid, "mkt-o", "fleet").await;

    // 1. Marketplace lists seeded blueprints + add-ons.
    let (mkt_status, mkt) = send_json(&app, Method::GET, "/marketplace", Some(&owner_tok), None).await;
    assert_eq!(mkt_status, StatusCode::OK, "marketplace failed: {mkt}");
    assert_eq!(mkt["plan_code"], "starter");
    assert!(mkt["modules"].as_array().unwrap().len() >= 5);

    // 2. Owner enables then disables free add-on `whatsapp_ai`.
    let (en_status, en_body) = send_json(
        &app,
        Method::POST,
        "/marketplace/whatsapp_ai/toggle",
        Some(&owner_tok),
        Some(json!({ "enable": true })),
    )
    .await;
    assert_eq!(en_status, StatusCode::OK, "enable failed: {en_body}");
    assert_eq!(en_body["status"], "active");

    let (me_status, me_body) = send_json(&app, Method::GET, "/me", Some(&owner_tok), None).await;
    assert_eq!(me_status, StatusCode::OK);
    assert!(me_body["active_modules"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["slug"] == "whatsapp_ai"));

    let (dis_status, dis_body) = send_json(
        &app,
        Method::POST,
        "/marketplace/whatsapp_ai/toggle",
        Some(&owner_tok),
        Some(json!({ "enable": false })),
    )
    .await;
    assert_eq!(dis_status, StatusCode::OK, "disable failed: {dis_body}");
    assert_eq!(dis_body["status"], "disabled");

    // 3. Cannot disable primary blueprint `fleet`.
    let (prim_status, _) = send_json(
        &app,
        Method::POST,
        "/marketplace/fleet/toggle",
        Some(&owner_tok),
        Some(json!({ "enable": false })),
    )
    .await;
    assert_eq!(prim_status, StatusCode::BAD_REQUEST);

    // 4. Paid add-on `n8n_automations` blocked on starter plan (402 Payment Required).
    let (paid_status, _) = send_json(
        &app,
        Method::POST,
        "/marketplace/n8n_automations/toggle",
        Some(&owner_tok),
        Some(json!({ "enable": true })),
    )
    .await;
    assert_eq!(paid_status, StatusCode::PAYMENT_REQUIRED);

    // 5. Team & Billing show exact seat usage.
    let (team_status, team_body) = send_json(&app, Method::GET, "/team", Some(&owner_tok), None).await;
    assert_eq!(team_status, StatusCode::OK, "team failed: {team_body}");
    assert_eq!(team_body["seat_limit"], 5);
    assert_eq!(team_body["seats_used"], 1);

    let (bill_status, bill_body) =
        send_json(&app, Method::GET, "/billing", Some(&owner_tok), None).await;
    assert_eq!(bill_status, StatusCode::OK, "billing failed: {bill_body}");
    assert_eq!(bill_body["plan_code"], "starter");
    assert_eq!(bill_body["seats"]["used"], 1);
    assert_eq!(bill_body["seats"]["limit"], 5);

    // 6. Invite a `member` and verify RBAC blocks audit logs & module toggle for member.
    let (_member_id, member_email, member_tok_no_tid, _ref_m) =
        register_verify_login(&app, "mkt-m").await;
    let member_role_id: Uuid = with_tenant_tx(&state, owner_id, tenant_id, move |tx| {
        Box::pin(async move {
            let rid: Uuid = sqlx::query_scalar(
                "SELECT id FROM platform.roles WHERE tenant_id = $1 AND name = 'member'",
            )
            .bind(tenant_id)
            .fetch_one(&mut **tx)
            .await?;
            Ok(rid)
        })
    })
    .await
    .unwrap();
    let (_, inv_body) = send_json(
        &app,
        Method::POST,
        "/invitations",
        Some(&owner_tok),
        Some(json!({ "email": member_email, "role_id": member_role_id })),
    )
    .await;
    let (_, acc_body) = send_json(
        &app,
        Method::POST,
        "/invitations/accept",
        Some(&member_tok_no_tid),
        Some(json!({ "token": inv_body["dev_invite_token"].as_str().unwrap() })),
    )
    .await;
    let member_tok = acc_body["access_token"].as_str().unwrap().to_string();

    let (mem_audit, _) =
        send_json(&app, Method::GET, "/audit-logs", Some(&member_tok), None).await;
    assert_eq!(mem_audit, StatusCode::FORBIDDEN, "member must not read audit logs");

    let (mem_toggle, _) = send_json(
        &app,
        Method::POST,
        "/marketplace/whatsapp_ai/toggle",
        Some(&member_tok),
        Some(json!({ "enable": true })),
    )
    .await;
    assert_eq!(mem_toggle, StatusCode::FORBIDDEN, "member must not toggle modules");

    // 7. Owner reads audit logs and sees module.enable / module.disable / tenant.onboard.
    let (own_audit_status, own_audit) =
        send_json(&app, Method::GET, "/audit-logs", Some(&owner_tok), None).await;
    assert_eq!(own_audit_status, StatusCode::OK, "owner audit failed: {own_audit}");
    let actions: Vec<&str> = own_audit
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["action"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"tenant.onboard"));
    assert!(actions.contains(&"module.enable"));
    assert!(actions.contains(&"module.disable"));
}

#[tokio::test]
async fn test_sector_blueprint_onboarding_and_custom_data() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_uid, _email, tok_no_tid, _ref) = register_verify_login(&app, "hc-owner").await;
    let (_tenant_id, hc_tok) = onboard(&app, &tok_no_tid, "hc", "healthcare").await;

    // GET /me returns rich Healthcare blueprint manifest from PostgreSQL.
    let (me_status, me) = send_json(&app, Method::GET, "/me", Some(&hc_tok), None).await;
    assert_eq!(me_status, StatusCode::OK, "me failed: {me}");
    assert_eq!(me["blueprint"]["slug"], "healthcare");
    assert_eq!(
        me["blueprint"]["manifest"]["record_label_plural"],
        "Patients"
    );
    assert_eq!(
        me["blueprint"]["manifest"]["pipeline_label"],
        "Patient Pipeline"
    );

    // Creating a Healthcare patient saves UAE-specific custom_data safely under FORCE RLS.
    let (lead_status, lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&hc_tok),
        Some(json!({
            "full_name": "Mariam Al-Suwaidi",
            "phone": "+971504445566",
            "source": "whatsapp",
            "stage": "new",
            "estimated_value_aed": 12500,
            "ai_score": 90,
            "custom_data": {
                "emirates_id": "784-1990-1234567-1",
                "insurance_tpa": "Daman",
                "treatment_type": "Dental Veneers"
            }
        })),
    )
    .await;
    assert_eq!(lead_status, StatusCode::CREATED, "create patient failed: {lead}");
    assert_eq!(lead["custom_data"]["insurance_tpa"], "Daman");
    let lead_id = lead["id"].as_str().unwrap();

    // PATCH merges new custom_data keys without wiping existing ones.
    let (patch_status, patched) = send_json(
        &app,
        Method::PATCH,
        &format!("/leads/{lead_id}"),
        Some(&hc_tok),
        Some(json!({ "custom_data": { "preferred_doctor": "Dr. Layla" } })),
    )
    .await;
    assert_eq!(patch_status, StatusCode::OK, "patch custom_data failed: {patched}");
    assert_eq!(patched["custom_data"]["emirates_id"], "784-1990-1234567-1");
    assert_eq!(patched["custom_data"]["preferred_doctor"], "Dr. Layla");
}

#[tokio::test]
async fn test_phase_a_soft_delete_rbac_audit_and_hitl() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    // 1. Onboard owner workspace (tenant A) + isolated tenant B
    let (owner_uid, _owner_email, owner_tok_no_tid, _ref) =
        register_verify_login(&app, "pa-owner").await;
    let (tenant_a, owner_tok) = onboard(&app, &owner_tok_no_tid, "pa-a", "logistics").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) =
        register_verify_login(&app, "pa-b-owner").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "pa-b", "real_estate").await;

    // 2. Owner creates a lead and a task
    let (ls, lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&owner_tok),
        Some(json!({
            "full_name": "Safe Archive Lead",
            "source": "whatsapp",
            "stage": "new",
            "estimated_value_aed": 18000
        })),
    )
    .await;
    assert_eq!(ls, StatusCode::CREATED, "create lead failed: {lead}");
    let lead_id = lead["id"].as_str().unwrap().to_string();

    let (ts, task) = send_json(
        &app,
        Method::POST,
        "/tasks",
        Some(&owner_tok),
        Some(json!({
            "lead_id": lead_id,
            "title": "Follow up safe archive",
            "priority": "high"
        })),
    )
    .await;
    assert_eq!(ts, StatusCode::CREATED, "create task failed: {task}");
    let task_id = task["id"].as_str().unwrap().to_string();

    // 3. Direct hard DELETE on crm.leads / crm.tasks as moduiq_runtime MUST fail (42501 privilege revoked)
    let hard_del_lead = with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
        let lid = Uuid::parse_str(&lead_id).unwrap();
        Box::pin(async move {
            let res = sqlx::query("DELETE FROM crm.leads WHERE id = $1")
                .bind(lid)
                .execute(&mut **tx)
                .await;
            Ok(res.err().map(|e| e.to_string()))
        })
    })
    .await
    .unwrap();
    assert!(
        hard_del_lead.is_some(),
        "hard DELETE on crm.leads must be revoked from moduiq_runtime"
    );

    let lead_id_str = lead["id"].as_str().unwrap();

    // 4. Invite a member -> member can read/create/update, but CANNOT delete, restore, or view archive
    let (_, team_body) = send_json(&app, Method::GET, "/team", Some(&owner_tok), None).await;
    let member_role_id = team_body["roles"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "member")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_m_uid, member_email, member_tok_no_tid, _m_ref) =
        register_verify_login(&app, "pa-member").await;
    let (inv_s, inv_body) = send_json(
        &app,
        Method::POST,
        "/invitations",
        Some(&owner_tok),
        Some(json!({ "email": member_email, "role_id": member_role_id })),
    )
    .await;
    assert_eq!(inv_s, StatusCode::CREATED, "invite failed: {inv_body}");
    let (acc_s, acc_body) = send_json(
        &app,
        Method::POST,
        "/invitations/accept",
        Some(&member_tok_no_tid),
        Some(json!({ "token": inv_body["dev_invite_token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(acc_s, StatusCode::OK, "accept failed: {acc_body}");
    let member_tok = acc_body["access_token"].as_str().unwrap().to_string();

    let (mem_list, _) = send_json(&app, Method::GET, "/leads", Some(&member_tok), None).await;
    assert_eq!(mem_list, StatusCode::OK);

    let (mem_arch_list, _) = send_json(
        &app,
        Method::GET,
        "/leads?include_deleted=true",
        Some(&member_tok),
        None,
    )
    .await;
    assert_eq!(
        mem_arch_list,
        StatusCode::FORBIDDEN,
        "member must not view archived leads"
    );

    let (mem_del_lead, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/leads/{lead_id_str}"),
        Some(&member_tok),
        None,
    )
    .await;
    assert_eq!(
        mem_del_lead,
        StatusCode::FORBIDDEN,
        "member must not soft-delete leads"
    );

    let (mem_del_task, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/tasks/{task_id}"),
        Some(&member_tok),
        None,
    )
    .await;
    assert_eq!(
        mem_del_task,
        StatusCode::FORBIDDEN,
        "member must not soft-delete tasks"
    );

    // 5. Owner soft-deletes lead + task -> hidden by default, visible via include_deleted=true, then restored!
    let (del_s, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/leads/{lead_id_str}?reason=Duplicate+inquiry"),
        Some(&owner_tok),
        None,
    )
    .await;
    assert_eq!(del_s, StatusCode::NO_CONTENT);

    let (_, active_leads) = send_json(&app, Method::GET, "/leads", Some(&owner_tok), None).await;
    assert!(
        !active_leads
            .as_array()
            .unwrap()
            .iter()
            .any(|l| l["id"] == lead_id_str),
        "soft-deleted lead must be hidden by default"
    );

    let (_, all_leads) = send_json(
        &app,
        Method::GET,
        "/leads?include_deleted=true",
        Some(&owner_tok),
        None,
    )
    .await;
    let archived_row = all_leads
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["id"] == lead_id_str)
        .expect("soft-deleted lead must appear in archive");
    assert_eq!(archived_row["delete_reason"], "Duplicate inquiry");
    assert_eq!(archived_row["deleted_by_actor_type"], "human");

    let (res_s, restored) = send_json(
        &app,
        Method::POST,
        &format!("/leads/{lead_id_str}/restore"),
        Some(&owner_tok),
        None,
    )
    .await;
    assert_eq!(res_s, StatusCode::OK, "restore failed: {restored}");
    assert!(restored["deleted_at"].is_null());

    // 6. Audit logs record lead.create, lead.soft_delete, lead.restore with actor_type='human'
    let (aud_s, audits) = send_json(&app, Method::GET, "/audit-logs", Some(&owner_tok), None).await;
    assert_eq!(aud_s, StatusCode::OK);
    let actions: Vec<&str> = audits
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["action"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"lead.create"));
    assert!(actions.contains(&"lead.soft_delete"));
    assert!(actions.contains(&"lead.restore"));
    assert_eq!(audits[0]["actor_type"], "human");

    // 7. Disallowed audit action forgery is rejected by security.write_crm_audit
    let forge_err = with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let res = sqlx::query(
                "SELECT security.write_crm_audit('tenant.onboard', 'tenant', 'fake', '{}'::jsonb, NULL)",
            )
            .execute(&mut **tx)
            .await;
            Ok(res.err().map(|e| e.to_string()))
        })
    })
    .await
    .unwrap();
    assert!(forge_err.is_some(), "forging non-CRM audit action must fail");

    // 8. Billing includes storage quota object (500 MB starter default)
    let (bill_s, billing) = send_json(&app, Method::GET, "/billing", Some(&owner_tok), None).await;
    assert_eq!(bill_s, StatusCode::OK);
    assert_eq!(billing["storage"]["limit"], 524288000);

    // 9. HITL Pending Actions: insert real lead.soft_delete in tenant A, verify cross-tenant isolation & execution on approve
    let (h_st, h_lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&owner_tok),
        Some(json!({ "full_name": "HITL Archive Target", "source": "whatsapp", "stage": "new" })),
    )
    .await;
    assert_eq!(h_st, StatusCode::CREATED);
    let h_lead_id = h_lead["id"].as_str().unwrap().to_string();
    let h_lead_id_for_db = h_lead_id.clone();

    let pending_id: Uuid = with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO security.pending_actions \
                 (tenant_id, requested_by, actor_type, action_type, resource_type, resource_id, payload_json, payload_hash, reason, expires_at) \
                 VALUES ($1, $2, 'ai_agent', 'lead.soft_delete', 'lead', $3, '{}'::jsonb, repeat('a', 64), 'AI cleanup proposal', NOW() + INTERVAL '1 hour') \
                 RETURNING id",
            )
            .bind(tenant_a)
            .bind(owner_uid)
            .bind(&h_lead_id_for_db)
            .fetch_one(&mut **tx)
            .await
            .unwrap();
            Ok(id)
        })
    })
    .await
    .unwrap();

    // Tenant B must see 0 pending actions from Tenant A
    let (_, b_pending) =
        send_json(&app, Method::GET, "/safety/pending-actions", Some(&b_tok), None).await;
    assert_eq!(b_pending.as_array().unwrap().len(), 0);

    // Member in Tenant A gets 403
    let (mem_pend, _) = send_json(
        &app,
        Method::GET,
        "/safety/pending-actions",
        Some(&member_tok),
        None,
    )
    .await;
    assert_eq!(mem_pend, StatusCode::FORBIDDEN);

    // Owner approves pending action -> actually soft-deletes the targeted lead
    let (app_s, resolved) = send_json(
        &app,
        Method::POST,
        &format!("/safety/pending-actions/{pending_id}/resolve"),
        Some(&owner_tok),
        Some(json!({ "decision": "approved" })),
    )
    .await;
    assert_eq!(app_s, StatusCode::OK, "resolve failed: {resolved}");
    assert_eq!(resolved["status"], "approved");

    let (gone_s, _) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{h_lead_id}"),
        Some(&owner_tok),
        None,
    )
    .await;
    assert_eq!(gone_s, StatusCode::NOT_FOUND, "approved HITL lead.soft_delete must archive lead");

    // Double resolve returns 409 Conflict
    let (dup_s, _) = send_json(
        &app,
        Method::POST,
        &format!("/safety/pending-actions/{pending_id}/resolve"),
        Some(&owner_tok),
        Some(json!({ "decision": "rejected" })),
    )
    .await;
    assert_eq!(dup_s, StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_expired_pending_action_commits_expired_status_and_returns_conflict() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (owner_uid, _email, tok_no_tid, _ref) = register_verify_login(&app, "exp-own").await;
    let (tenant_a, owner_tok) = onboard(&app, &tok_no_tid, "exp-a", "logistics").await;

    let (l_st, lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&owner_tok),
        Some(json!({ "full_name": "Expiry Target", "source": "whatsapp", "stage": "new" })),
    )
    .await;
    assert_eq!(l_st, StatusCode::CREATED, "create lead failed: {lead}");
    let lead_id = lead["id"].as_str().unwrap().to_string();
    let lead_id_for_db = lead_id.clone();

    let expired_id: Uuid = with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let id: Uuid = sqlx::query_scalar(
                "INSERT INTO security.pending_actions \
                 (tenant_id, requested_by, actor_type, action_type, resource_type, resource_id, payload_json, payload_hash, reason, expires_at) \
                 VALUES ($1, $2, 'ai_agent', 'lead.soft_delete', 'lead', $3, '{}'::jsonb, repeat('b', 64), 'Expired cleanup proposal', NOW() - INTERVAL '1 minute') \
                 RETURNING id",
            )
            .bind(tenant_a)
            .bind(owner_uid)
            .bind(&lead_id_for_db)
            .fetch_one(&mut **tx)
            .await
            .unwrap();
            Ok(id)
        })
    })
    .await
    .unwrap();

    // Approving an expired action returns 409 Conflict and performs no delete.
    let (exp_s, _) = send_json(
        &app,
        Method::POST,
        &format!("/safety/pending-actions/{expired_id}/resolve"),
        Some(&owner_tok),
        Some(json!({ "decision": "approved" })),
    )
    .await;
    assert_eq!(exp_s, StatusCode::CONFLICT, "expired action must return 409 Conflict");

    let (still_s, _) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_id}"),
        Some(&owner_tok),
        None,
    )
    .await;
    assert_eq!(still_s, StatusCode::OK, "expired action must not archive the lead");

    // The 'expired' status update must be committed (not rolled back).
    let status: String = with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let s: String = sqlx::query_scalar(
                "SELECT status FROM security.pending_actions WHERE id = $1",
            )
            .bind(expired_id)
            .fetch_one(&mut **tx)
            .await
            .unwrap();
            Ok(s)
        })
    })
    .await
    .unwrap();
    assert_eq!(status, "expired", "expired status must persist after 409 Conflict");
}

#[tokio::test]
async fn test_phase_b_dynamic_modules_isolation_and_validation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "pb-a").await;
    let (tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "pb-a", "healthcare").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "pb-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "pb-b", "logistics").await;

    // 1. Reject dangerous HTML/JS injection inside a v2.0 manifest
    let (bad_s, _) = send_json(
        &app,
        Method::POST,
        "/modules/manifests",
        Some(&a_tok),
        Some(json!({
            "module_slug": "bad_mod",
            "display_name": "Bad Mod",
            "description": "Attempted XSS",
            "version": "1.0.0",
            "manifest": {
                "schema_version": "2.0",
                "module_slug": "bad_mod",
                "title": "<script>alert(1)</script>",
                "statuses": [{ "key": "open", "label": "Open" }],
                "fields": [{ "key": "note", "label": "Note", "type": "text" }],
                "widgets": [{ "id": "tbl", "type": "data_table", "title": "List" }]
            }
        })),
    )
    .await;
    assert_eq!(bad_s, StatusCode::BAD_REQUEST, "XSS manifest must be rejected");

    // 2. Reject unknown properties (additionalProperties: false)
    let (unk_s, _) = send_json(
        &app,
        Method::POST,
        "/modules/manifests",
        Some(&a_tok),
        Some(json!({
            "module_slug": "unk_mod",
            "display_name": "Unk Mod",
            "description": "Unknown key",
            "version": "1.0.0",
            "manifest": {
                "schema_version": "2.0",
                "module_slug": "unk_mod",
                "title": "Unknown Key Mod",
                "evil_sql": "DROP TABLE crm.leads",
                "statuses": [{ "key": "open", "label": "Open" }],
                "fields": [{ "key": "note", "label": "Note", "type": "text" }],
                "widgets": [{ "id": "tbl", "type": "data_table", "title": "List" }]
            }
        })),
    )
    .await;
    assert_eq!(unk_s, StatusCode::BAD_REQUEST);

    // 3. Tenant A publishes a private declarative custom module (vendor_audit)
    let slug = format!("audit_{}", &Uuid::new_v4().simple().to_string()[..8]);
    let (pub_s, pub_body) = send_json(
        &app,
        Method::POST,
        "/modules/manifests",
        Some(&a_tok),
        Some(json!({
            "module_slug": slug,
            "display_name": "Supplier Audit",
            "description": "Private AI-drafted supplier compliance module",
            "version": "1.0.0",
            "manifest": {
                "schema_version": "2.0",
                "module_slug": slug,
                "title": "Supplier Audit",
                "icon": "clipboard_check",
                "statuses": [
                    { "key": "scheduled", "label": "Scheduled" },
                    { "key": "passed", "label": "Passed" }
                ],
                "fields": [
                    { "key": "vendor", "label": "Vendor", "type": "text", "required": true },
                    { "key": "score", "label": "Audit Score", "type": "number", "required": false },
                    { "key": "risk_level", "label": "Risk Level", "type": "select", "options": ["low", "high"], "required": true }
                ],
                "widgets": [
                    { "id": "kpi_all", "type": "kpi_card", "title": "Total Audits", "metric": "count" },
                    { "id": "tbl_all", "type": "data_table", "title": "Audits" }
                ]
            }
        })),
    )
    .await;
    assert_eq!(pub_s, StatusCode::CREATED, "publish failed: {pub_body}");
    assert_eq!(pub_body["visibility"], "private");

    // 4. Tenant A sees it; Tenant B MUST NOT see Tenant A's private module
    let (_, a_mods) = send_json(
        &app,
        Method::GET,
        "/modules/active/manifests",
        Some(&a_tok),
        None,
    )
    .await;
    assert!(a_mods.as_array().unwrap().iter().any(|m| m["slug"] == slug));

    let (_, b_mods) = send_json(
        &app,
        Method::GET,
        "/modules/active/manifests",
        Some(&b_tok),
        None,
    )
    .await;
    assert!(
        !b_mods.as_array().unwrap().iter().any(|m| m["slug"] == slug),
        "Tenant B must never see Tenant A's private module"
    );

    // 5. Record creation validates required & select fields
    let (bad_rec, _) = send_json(
        &app,
        Method::POST,
        &format!("/modules/{slug}/records"),
        Some(&a_tok),
        Some(json!({
            "title": "Bad Option Audit",
            "data_json": { "vendor": "Gulf Co", "risk_level": "invalid" }
        })),
    )
    .await;
    assert_eq!(bad_rec, StatusCode::BAD_REQUEST);

    let (ok_rec_s, rec) = send_json(
        &app,
        Method::POST,
        &format!("/modules/{slug}/records"),
        Some(&a_tok),
        Some(json!({
            "title": "Q4 Vendor Audit",
            "status": "scheduled",
            "data_json": { "vendor": "Dubai Med Supply", "score": 92, "risk_level": "low" }
        })),
    )
    .await;
    assert_eq!(ok_rec_s, StatusCode::CREATED, "create record failed: {rec}");
    let rec_id = rec["id"].as_str().unwrap().to_string();

    // 6. Direct hard DELETE on crm.module_records MUST fail for moduiq_runtime
    let del_err = with_tenant_tx(&state, a_uid, tenant_a, move |tx| {
        let rid = Uuid::parse_str(&rec_id).unwrap();
        Box::pin(async move {
            let res = sqlx::query("DELETE FROM crm.module_records WHERE id = $1")
                .bind(rid)
                .execute(&mut **tx)
                .await;
            Ok(res.err().map(|e| e.to_string()))
        })
    })
    .await
    .unwrap();
    assert!(del_err.is_some(), "hard DELETE on crm.module_records must be revoked");

    // 7. Tenant B cannot read Tenant A's records (404 because module is invisible)
    let (b_rec_s, _) = send_json(
        &app,
        Method::GET,
        &format!("/modules/{slug}/records"),
        Some(&b_tok),
        None,
    )
    .await;
    assert_eq!(b_rec_s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_phase_c_mcp_server_auth_scopes_and_hitl() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "pc-a").await;
    let (_tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "pc-a", "real_estate").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "pc-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "pc-b", "oil_gas").await;

    // Seed a lead in Tenant B so we can prove Tenant A's MCP token never sees it
    let (bs, _) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&b_tok),
        Some(json!({ "full_name": "Secret Tenant B Lead", "source": "manual" })),
    )
    .await;
    assert_eq!(bs, StatusCode::CREATED);

    // 1. Missing or invalid token gets 401 on POST /mcp
    let (unauth, _) = send_json(
        &app,
        Method::POST,
        "/mcp",
        None,
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" })),
    )
    .await;
    assert_eq!(unauth, StatusCode::UNAUTHORIZED);

    // 2. Owner creates a READ-ONLY MCP token (`leads:read`)
    let (ro_s, ro_tok_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "RO Agent", "scopes": ["leads:read"], "expires_in_days": 7 })),
    )
    .await;
    assert_eq!(ro_s, StatusCode::CREATED, "create ro token failed: {ro_tok_body}");
    let ro_token = ro_tok_body["token"].as_str().unwrap().to_string();
    let ro_id = ro_tok_body["id"].as_str().unwrap().to_string();

    // 3. Unknown Origin header rejected (anti-DNS-rebinding)
    let bad_origin_req = Request::builder()
        .method(Method::POST)
        .uri("/mcp")
        .header(header::AUTHORIZATION, format!("Bearer {ro_token}"))
        .header(header::ORIGIN, "https://evil.example")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }).to_string(),
        ))
        .unwrap();
    let bad_origin_resp = app.clone().oneshot(bad_origin_req).await.unwrap();
    assert_eq!(bad_origin_resp.status(), StatusCode::FORBIDDEN);

    // 4. Read-only token sees only read-only lead tools, and CANNOT call create_lead
    let (tl_s, tl_body) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&ro_token),
        Some(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })),
    )
    .await;
    assert_eq!(tl_s, StatusCode::OK);
    let names: Vec<&str> = tl_body["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"list_leads"));
    assert!(!names.contains(&"create_lead"));

    let (_, denied_call) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&ro_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": { "name": "create_lead", "arguments": { "full_name": "Should Fail" } }
        })),
    )
    .await;
    assert!(denied_call["error"].is_object(), "RO token must fail on create_lead");

    // 5. Read-write token creates lead (audited as mcp_client) + propose_archive_lead queues HITL
    let (rw_s, rw_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "RW Agent", "scopes": ["leads:read", "leads:write"] })),
    )
    .await;
    assert_eq!(rw_s, StatusCode::CREATED);
    let rw_token = rw_body["token"].as_str().unwrap().to_string();

    let (_, created_resp) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": {
                "name": "create_lead",
                "arguments": { "full_name": "MCP Lead Dubai", "estimated_value_aed": 45000 }
            }
        })),
    )
    .await;
    let text_payload = created_resp["result"]["content"][0]["text"].as_str().unwrap();
    let parsed_lead: Value = serde_json::from_str(text_payload).unwrap();
    let created_lead_id = parsed_lead["id"].as_str().unwrap().to_string();

    // Verify Tenant A MCP list_leads sees its own lead and NEVER Tenant B's lead
    let (_, list_resp) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 5, "method": "tools/call",
            "params": { "name": "list_leads", "arguments": {} }
        })),
    )
    .await;
    let list_text = list_resp["result"]["content"][0]["text"].as_str().unwrap();
    assert!(list_text.contains("MCP Lead Dubai"));
    assert!(!list_text.contains("Secret Tenant B Lead"));

    // propose_archive_lead MUST NOT delete the lead directly — queues pending_actions
    let (_, prop_resp) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 6, "method": "tools/call",
            "params": {
                "name": "propose_archive_lead",
                "arguments": { "lead_id": created_lead_id, "reason": "Duplicate WhatsApp contact" }
            }
        })),
    )
    .await;
    assert!(prop_resp["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("confirmation_required"));

    let (still_there, _) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{created_lead_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(still_there, StatusCode::OK, "lead must NOT be deleted before HITL approval");

    // Audit log proves actor_type='mcp_client'
    let (_, audits) = send_json(&app, Method::GET, "/audit-logs", Some(&a_tok), None).await;
    assert!(audits
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["action"] == "lead.create" && a["actor_type"] == "mcp_client" && a["mcp_client_id"].is_string()));

    // 6. Revoke RO token -> immediate 401
    let (rev_s, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/mcp/tokens/{ro_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(rev_s, StatusCode::NO_CONTENT);

    let (after_rev, _) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&ro_token),
        Some(json!({ "jsonrpc": "2.0", "id": 7, "method": "ping" })),
    )
    .await;
    assert_eq!(after_rev, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn test_mcp_update_tools_edit_lead_move_stage_complete_task() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (owner_uid, _email, a_tok_no_tid, _ref) = register_verify_login(&app, "mcpw-a").await;
    let (tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "mcpw-a", "logistics").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "mcpw-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "mcpw-b", "education").await;

    // Tenant B lead that Tenant A's token must never touch
    let (bs, b_lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&b_tok),
        Some(json!({ "full_name": "Tenant B Protected Lead", "source": "manual" })),
    )
    .await;
    assert_eq!(bs, StatusCode::CREATED);
    let b_lead_id = b_lead["id"].as_str().unwrap().to_string();

    // Tenant A lead + task
    let (ls, lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&a_tok),
        Some(json!({ "full_name": "Original Lead", "source": "whatsapp", "stage": "new" })),
    )
    .await;
    assert_eq!(ls, StatusCode::CREATED);
    let lead_id = lead["id"].as_str().unwrap().to_string();

    let (ts, task) = send_json(
        &app,
        Method::POST,
        "/tasks",
        Some(&a_tok),
        Some(json!({ "lead_id": lead_id, "title": "Call the lead", "priority": "high" })),
    )
    .await;
    assert_eq!(ts, StatusCode::CREATED);
    let task_id = task["id"].as_str().unwrap().to_string();

    // 1. Read-only token must not list or call the new write tools
    let (ro_s, ro_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "RO Update Check", "scopes": ["leads:read", "tasks:read"] })),
    )
    .await;
    assert_eq!(ro_s, StatusCode::CREATED);
    let ro_token = ro_body["token"].as_str().unwrap().to_string();

    let (_, ro_tools) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&ro_token),
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })),
    )
    .await;
    let ro_names: Vec<&str> = ro_tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    for hidden in ["update_lead", "move_lead_stage", "complete_task"] {
        assert!(!ro_names.contains(&hidden), "read-only token must not list {hidden}");
    }
    for (i, (tool, args)) in [
        ("update_lead", json!({ "id": lead_id, "full_name": "Nope" })),
        ("move_lead_stage", json!({ "lead_id": lead_id, "stage": "won" })),
        ("complete_task", json!({ "task_id": task_id })),
    ]
    .into_iter()
    .enumerate()
    {
        let (_, denied) = send_json(
            &app,
            Method::POST,
            "/mcp",
            Some(&ro_token),
            Some(json!({
                "jsonrpc": "2.0", "id": 10 + i, "method": "tools/call",
                "params": { "name": tool, "arguments": args }
            })),
        )
        .await;
        assert!(denied["error"].is_object(), "read-only token must fail on {tool}: {denied}");
    }

    // 2. Read-write token sees and calls the new tools
    let (rw_s, rw_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({
            "name": "RW Updates",
            "scopes": ["leads:read", "leads:write", "tasks:read", "tasks:write"]
        })),
    )
    .await;
    assert_eq!(rw_s, StatusCode::CREATED);
    let rw_token = rw_body["token"].as_str().unwrap().to_string();

    let (_, rw_tools) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({ "jsonrpc": "2.0", "id": 20, "method": "tools/list" })),
    )
    .await;
    let rw_names: Vec<&str> = rw_tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    for shown in ["update_lead", "move_lead_stage", "complete_task"] {
        assert!(rw_names.contains(&shown), "write token must list {shown}");
    }

    // 3. Read the lead version first, then update_lead edits the lead fields
    let got_v = mcp_call_tool(&app, &rw_token, 20, "get_lead", json!({ "id": lead_id })).await;
    let got_v_json: Value =
        serde_json::from_str(got_v["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let lead_version = got_v_json["updated_at"]
        .as_str()
        .expect("get_lead must return updated_at")
        .to_string();

    let (_, upd) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 21, "method": "tools/call",
            "params": {
                "name": "update_lead",
                "arguments": {
                    "id": lead_id,
                    "full_name": "Edited Lead",
                    "email": "Edited@Example.com",
                    "estimated_value_aed": 99000,
                    "notes": "Edited by AI",
                    "expected_updated_at": lead_version
                }
            }
        })),
    )
    .await;
    let upd_json: Value =
        serde_json::from_str(upd["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(upd_json["status"], "updated", "update_lead failed: {upd}");
    assert_eq!(upd_json["full_name"], "Edited Lead");
    let v1 = upd_json["updated_at"]
        .as_str()
        .expect("update_lead must return updated_at")
        .to_string();
    assert_ne!(v1, lead_version);

    let (g_s, got) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(g_s, StatusCode::OK);
    assert_eq!(got["full_name"], "Edited Lead");
    assert_eq!(got["email"], "edited@example.com");
    assert_eq!(got["estimated_value_aed"].as_f64().unwrap(), 99000.0);
    assert_eq!(got["notes"], "Edited by AI");

    // 4. move_lead_stage moves the lead and appends an activity event
    let (_, mv) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 22, "method": "tools/call",
            "params": { "name": "move_lead_stage", "arguments": { "lead_id": lead_id, "stage": "proposal", "expected_updated_at": v1 } }
        })),
    )
    .await;
    let mv_json: Value =
        serde_json::from_str(mv["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(mv_json["status"], "moved", "move_lead_stage failed: {mv}");
    assert_eq!(mv_json["previous_stage"], "new");
    assert_eq!(mv_json["stage"], "proposal");
    let v2 = mv_json["updated_at"]
        .as_str()
        .expect("move_lead_stage must return updated_at")
        .to_string();
    assert_ne!(v2, v1);

    let (_, got2) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(got2["stage"], "proposal");
    assert!(got2["activity_log"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["kind"] == "stage_change"
            && e["message"].as_str().unwrap().contains("proposal")));

    // 5. Invalid stage is rejected and does not change the lead
    let (_, bad_stage) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 23, "method": "tools/call",
            "params": { "name": "move_lead_stage", "arguments": { "lead_id": lead_id, "stage": "dancing", "expected_updated_at": v2 } }
        })),
    )
    .await;
    assert!(bad_stage["error"].is_object(), "invalid stage must fail: {bad_stage}");
    let (_, got3) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(got3["stage"], "proposal");

    // 6. complete_task closes the task using the updated_at from list_tasks
    let list_tasks = mcp_call_tool(&app, &rw_token, 23, "list_tasks", json!({})).await;
    let list_tasks_json: Value =
        serde_json::from_str(list_tasks["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let task_version = list_tasks_json["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == task_id)
        .expect("task must appear in list_tasks")["updated_at"]
        .as_str()
        .expect("list_tasks must return updated_at")
        .to_string();

    let (_, done) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&rw_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 24, "method": "tools/call",
            "params": { "name": "complete_task", "arguments": { "task_id": task_id, "expected_updated_at": task_version } }
        })),
    )
    .await;
    let done_json: Value =
        serde_json::from_str(done["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(done_json["status"], "done", "complete_task failed: {done}");
    assert!(done_json["updated_at"].is_string());

    let task_rows: Vec<(String, Option<chrono::DateTime<chrono::Utc>>)> =
        with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
            Box::pin(async move {
                let rows = sqlx::query_as(
                    "SELECT status, completed_at FROM crm.tasks WHERE id = $1",
                )
                .bind(Uuid::parse_str(&task_id).unwrap())
                .fetch_all(&mut **tx)
                .await
                .unwrap();
                Ok(rows)
            })
        })
        .await
        .unwrap();
    assert_eq!(task_rows.len(), 1);
    assert_eq!(task_rows[0].0, "done");
    assert!(task_rows[0].1.is_some(), "completed_at must be set when a task is closed");

    // 7. Cross-tenant: Tenant A token cannot edit or move Tenant B's lead
    for (tool, args) in [
        ("update_lead", json!({ "id": b_lead_id, "full_name": "Hijacked", "expected_updated_at": v2 })),
        ("move_lead_stage", json!({ "lead_id": b_lead_id, "stage": "won", "expected_updated_at": v2 })),
    ] {
        let (_, blocked) = send_json(
            &app,
            Method::POST,
            "/mcp",
            Some(&rw_token),
            Some(json!({
                "jsonrpc": "2.0", "id": 30, "method": "tools/call",
                "params": { "name": tool, "arguments": args }
            })),
        )
        .await;
        assert!(blocked["error"].is_object(), "cross-tenant {tool} must fail: {blocked}");
    }
    let (_, b_got) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{b_lead_id}"),
        Some(&b_tok),
        None,
    )
    .await;
    assert_eq!(b_got["full_name"], "Tenant B Protected Lead");
    assert_eq!(b_got["stage"], "new");

    // 8. Audit log records both updates as mcp_client
    let (_, audits) = send_json(&app, Method::GET, "/audit-logs", Some(&a_tok), None).await;
    let audit_arr = audits.as_array().unwrap();
    for action in ["lead.update", "task.update"] {
        assert!(
            audit_arr.iter().any(|a| a["action"] == action
                && a["actor_type"] == "mcp_client"
                && a["mcp_client_id"].is_string()),
            "audit log must contain mcp_client {action}"
        );
    }
}

#[tokio::test]
async fn test_mcp_update_tools_reject_stale_writes() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (owner_uid, _email, tok_no_tid, _ref) = register_verify_login(&app, "mcpv-a").await;
    let (tenant_a, a_tok) = onboard(&app, &tok_no_tid, "mcpv-a", "logistics").await;

    let (ls, lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&a_tok),
        Some(json!({ "full_name": "Version Lead", "source": "whatsapp", "stage": "new" })),
    )
    .await;
    assert_eq!(ls, StatusCode::CREATED);
    let lead_id = lead["id"].as_str().unwrap().to_string();
    let lead_version = lead["updated_at"].as_str().unwrap().to_string();

    let (ts, task) = send_json(
        &app,
        Method::POST,
        "/tasks",
        Some(&a_tok),
        Some(json!({ "lead_id": lead_id, "title": "Version Task", "priority": "medium" })),
    )
    .await;
    assert_eq!(ts, StatusCode::CREATED);
    let task_id = task["id"].as_str().unwrap().to_string();
    let task_version = task["updated_at"].as_str().unwrap().to_string();

    let (rw_s, rw_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({
            "name": "Version Token",
            "scopes": ["leads:read", "leads:write", "tasks:read", "tasks:write"]
        })),
    )
    .await;
    assert_eq!(rw_s, StatusCode::CREATED);
    let rw_token = rw_body["token"].as_str().unwrap().to_string();

    // Missing expected_updated_at is rejected with a clear error and no change
    let missing = mcp_call_tool(
        &app,
        &rw_token,
        1,
        "update_lead",
        json!({ "id": lead_id, "full_name": "No Version" }),
    )
    .await;
    assert!(
        missing["error"]["message"]
            .as_str()
            .unwrap()
            .contains("expected_updated_at"),
        "missing version must be rejected: {missing}"
    );

    // A human edits the lead after the agent read it
    tokio::time::sleep(Duration::from_millis(5)).await;
    let (hs, human) = send_json(
        &app,
        Method::PATCH,
        &format!("/leads/{lead_id}"),
        Some(&a_tok),
        Some(json!({ "notes": "Human edit" })),
    )
    .await;
    assert_eq!(hs, StatusCode::OK, "human edit failed: {human}");
    let human_version = human["updated_at"].as_str().unwrap().to_string();
    assert_ne!(human_version, lead_version);

    // Stale update_lead returns JSON-RPC conflict error -32004 and changes nothing
    let stale = mcp_call_tool(
        &app,
        &rw_token,
        2,
        "update_lead",
        json!({
            "id": lead_id,
            "full_name": "Stale AI Edit",
            "expected_updated_at": lead_version
        }),
    )
    .await;
    assert_eq!(
        stale["error"]["code"], -32004,
        "stale update_lead must return conflict: {stale}"
    );
    let msg = stale["error"]["message"].as_str().unwrap();
    assert!(
        msg.contains("Conflict") && msg.contains("updated_at"),
        "conflict message must be clear: {msg}"
    );
    let (_, after_stale) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(
        after_stale["full_name"], "Version Lead",
        "stale write must not change the lead"
    );
    assert_eq!(after_stale["notes"], "Human edit");

    // Stale move_lead_stage is rejected too
    let stale_move = mcp_call_tool(
        &app,
        &rw_token,
        3,
        "move_lead_stage",
        json!({
            "lead_id": lead_id,
            "stage": "won",
            "expected_updated_at": lead_version
        }),
    )
    .await;
    assert_eq!(
        stale_move["error"]["code"], -32004,
        "stale move_lead_stage must return conflict: {stale_move}"
    );
    let (_, after_move) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(
        after_move["stage"], "new",
        "stale stage move must not change the lead"
    );

    // Fresh version succeeds and returns a new updated_at
    let fresh = mcp_call_tool(
        &app,
        &rw_token,
        4,
        "update_lead",
        json!({
            "id": lead_id,
            "full_name": "Fresh AI Edit",
            "expected_updated_at": human_version
        }),
    )
    .await;
    let fresh_json: Value =
        serde_json::from_str(fresh["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(fresh_json["status"], "updated", "fresh update_lead failed: {fresh}");
    let fresh_version = fresh_json["updated_at"].as_str().unwrap().to_string();
    assert_ne!(fresh_version, human_version);

    // Task: a human moves it to in_progress, then a stale complete_task is rejected
    tokio::time::sleep(Duration::from_millis(5)).await;
    let (h_ts, human_task) = send_json(
        &app,
        Method::PATCH,
        &format!("/tasks/{task_id}"),
        Some(&a_tok),
        Some(json!({ "status": "in_progress" })),
    )
    .await;
    assert_eq!(h_ts, StatusCode::OK, "human task edit failed: {human_task}");
    let task_human_version = human_task["updated_at"].as_str().unwrap().to_string();
    assert_ne!(task_human_version, task_version);

    let stale_done = mcp_call_tool(
        &app,
        &rw_token,
        5,
        "complete_task",
        json!({ "task_id": task_id, "expected_updated_at": task_version }),
    )
    .await;
    assert_eq!(
        stale_done["error"]["code"], -32004,
        "stale complete_task must return conflict: {stale_done}"
    );

    let task_id_for_db = task_id.clone();
    let task_rows: Vec<(String,)> = with_tenant_tx(&state, owner_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let rows = sqlx::query_as("SELECT status FROM crm.tasks WHERE id = $1")
                .bind(Uuid::parse_str(&task_id_for_db).unwrap())
                .fetch_all(&mut **tx)
                .await
                .unwrap();
            Ok(rows)
        })
    })
    .await
    .unwrap();
    assert_eq!(
        task_rows[0].0, "in_progress",
        "stale complete_task must not close the task"
    );

    let fresh_done = mcp_call_tool(
        &app,
        &rw_token,
        6,
        "complete_task",
        json!({ "task_id": task_id, "expected_updated_at": task_human_version }),
    )
    .await;
    let fresh_done_json: Value = serde_json::from_str(
        fresh_done["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        fresh_done_json["status"], "done",
        "fresh complete_task failed: {fresh_done}"
    );
    assert!(fresh_done_json["updated_at"].is_string());
}

#[tokio::test]
async fn test_oauth_mcp_signin_flow_and_security() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (_uid, _email, tok_no_tid, _ref) = register_verify_login(&app, "oauth-own").await;
    let (_tenant_a, owner_tok) = onboard(&app, &tok_no_tid, "oauth-a", "logistics").await;

    let base = state.config.oauth_issuer.trim_end_matches('/').to_string();
    let web = state.config.cors_allow_origin.trim_end_matches('/').to_string();

    // 1. Discovery metadata advertises the OAuth 2.1 endpoints and issuer
    let (ms, meta) = send_json(
        &app,
        Method::GET,
        "/.well-known/oauth-authorization-server",
        None,
        None,
    )
    .await;
    assert_eq!(ms, StatusCode::OK);
    assert_eq!(meta["issuer"], base);
    assert_eq!(meta["token_endpoint"], format!("{base}/oauth/token"));
    assert_eq!(meta["registration_endpoint"], format!("{base}/oauth/register"));
    assert_eq!(meta["authorization_endpoint"], format!("{web}/mcp/authorize"));
    assert_eq!(meta["code_challenge_methods_supported"][0], "S256");
    assert!(meta["scopes_supported"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s == "leads:write"));

    let (rs, res_meta) = send_json(
        &app,
        Method::GET,
        "/.well-known/oauth-protected-resource",
        None,
        None,
    )
    .await;
    assert_eq!(rs, StatusCode::OK);
    assert_eq!(res_meta["resource"], format!("{base}/mcp"));
    assert_eq!(res_meta["authorization_servers"][0], base);

    // 2. Unauthenticated /mcp returns 401 with WWW-Authenticate pointing at the metadata
    let req = Request::builder()
        .method(Method::POST)
        .uri("/mcp")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    let www = resp
        .headers()
        .get(header::WWW_AUTHENTICATE)
        .expect("WWW-Authenticate header missing")
        .to_str()
        .unwrap()
        .to_string();
    assert!(
        www.contains("oauth-protected-resource"),
        "WWW-Authenticate must point to protected resource metadata: {www}"
    );

    // 3. Dynamic client registration: reject unsafe redirect URIs, accept public localhost client
    for bad in [
        "http://evil.example/cb",
        "https://client.example/cb#frag",
        "javascript:alert(1)",
    ] {
        let (bs, body) = send_json(
            &app,
            Method::POST,
            "/oauth/register",
            None,
            Some(json!({ "client_name": "Bad Client", "redirect_uris": [bad] })),
        )
        .await;
        assert_eq!(bs, StatusCode::BAD_REQUEST, "bad redirect must fail: {bad}: {body}");
    }
    let (reg_s, reg) = send_json(
        &app,
        Method::POST,
        "/oauth/register",
        None,
        Some(json!({
            "client_name": "Claude Test Desktop",
            "redirect_uris": ["http://localhost:33418/callback"]
        })),
    )
    .await;
    assert_eq!(reg_s, StatusCode::CREATED, "register failed: {reg}");
    assert_eq!(reg["token_endpoint_auth_method"], "none");
    let client_id = reg["client_id"].as_str().unwrap().to_string();
    let redirect_uri = "http://localhost:33418/callback";

    let (cs, cinfo) = send_json(
        &app,
        Method::GET,
        &format!("/oauth/client/{client_id}"),
        None,
        None,
    )
    .await;
    assert_eq!(cs, StatusCode::OK);
    assert_eq!(cinfo["client_name"], "Claude Test Desktop");
    assert!(cinfo.get("redirect_uris").is_none());

    // 4. Consent endpoint checks session, redirect URI, scope, PKCE method, and role
    let verifier = "a".repeat(64);
    let challenge = {
        use base64::Engine as _;
        use sha2::Digest as _;
        base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(sha2::Sha256::digest(verifier.as_bytes()))
    };
    let approve_body = |decision: &str, scopes: Vec<&str>| {
        json!({
            "decision": decision,
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scopes": scopes,
            "state": "xyz-state",
            "code_challenge": challenge,
            "code_challenge_method": "S256"
        })
    };

    let (unauth_s, _) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        None,
        Some(approve_body("approve", vec!["leads:read"])),
    )
    .await;
    assert_eq!(unauth_s, StatusCode::UNAUTHORIZED);

    let (bad_redir_s, _) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        Some(&owner_tok),
        Some(json!({
            "decision": "approve",
            "client_id": client_id,
            "redirect_uri": "https://evil.example/cb",
            "scopes": ["leads:read"],
            "code_challenge": challenge,
            "code_challenge_method": "S256"
        })),
    )
    .await;
    assert_eq!(bad_redir_s, StatusCode::BAD_REQUEST);

    let (bad_scope_s, _) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        Some(&owner_tok),
        Some(approve_body("approve", vec!["leads:delete"])),
    )
    .await;
    assert_eq!(bad_scope_s, StatusCode::BAD_REQUEST);

    let (plain_s, _) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        Some(&owner_tok),
        Some(json!({
            "decision": "approve",
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scopes": ["leads:read"],
            "code_challenge": challenge,
            "code_challenge_method": "plain"
        })),
    )
    .await;
    assert_eq!(plain_s, StatusCode::BAD_REQUEST);

    // A member without mcp:manage cannot approve
    let (_, team_body) = send_json(&app, Method::GET, "/team", Some(&owner_tok), None).await;
    let member_role_id = team_body["roles"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "member")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (_m_uid, member_email, member_tok_no_tid, _ref) =
        register_verify_login(&app, "oauth-member").await;
    let (inv_s, inv_body) = send_json(
        &app,
        Method::POST,
        "/invitations",
        Some(&owner_tok),
        Some(json!({ "email": member_email, "role_id": member_role_id })),
    )
    .await;
    assert_eq!(inv_s, StatusCode::CREATED);
    let (acc_s, acc_body) = send_json(
        &app,
        Method::POST,
        "/invitations/accept",
        Some(&member_tok_no_tid),
        Some(json!({ "token": inv_body["dev_invite_token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(acc_s, StatusCode::OK);
    let member_tok = acc_body["access_token"].as_str().unwrap().to_string();
    let (mem_app_s, _) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        Some(&member_tok),
        Some(approve_body("approve", vec!["leads:read"])),
    )
    .await;
    assert_eq!(
        mem_app_s,
        StatusCode::FORBIDDEN,
        "member without mcp:manage must not authorize MCP clients"
    );

    // Deny returns an access_denied redirect without a code
    let (deny_s, deny) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        Some(&owner_tok),
        Some(approve_body("deny", vec![])),
    )
    .await;
    assert_eq!(deny_s, StatusCode::OK);
    let deny_to = deny["redirect_to"].as_str().unwrap();
    assert!(deny_to.starts_with(redirect_uri));
    assert!(deny_to.contains("error=access_denied"));
    assert!(!deny_to.contains("code="));

    // Approve returns a redirect with code + state
    let (ok_s, ok) = send_json(
        &app,
        Method::POST,
        "/oauth/authorize/approve",
        Some(&owner_tok),
        Some(approve_body("approve", vec!["leads:read", "leads:write"])),
    )
    .await;
    assert_eq!(ok_s, StatusCode::OK, "approve failed: {ok}");
    let redirect_to = ok["redirect_to"].as_str().unwrap();
    assert!(redirect_to.starts_with(redirect_uri));
    assert!(redirect_to.contains("state=xyz-state"));
    let parsed = url::Url::parse(redirect_to).unwrap();
    let code = parsed
        .query_pairs()
        .find(|(k, _)| k == "code")
        .expect("code param missing")
        .1
        .to_string();

    // Audit log records the authorization decision
    let (_, audits) = send_json(&app, Method::GET, "/audit-logs", Some(&owner_tok), None).await;
    assert!(audits.as_array().unwrap().iter().any(|a| {
        a["action"] == "mcp.oauth.authorize" && a["actor_type"] == "human"
    }));

    // 5. Token exchange: wrong verifier is rejected and does not burn the code
    let bad_verifier = "b".repeat(64);
    let (bv_s, bv) = send_form(
        &app,
        "/oauth/token",
        &[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect_uri),
            ("client_id", client_id.as_str()),
            ("code_verifier", bad_verifier.as_str()),
        ],
    )
    .await;
    assert_eq!(bv_s, StatusCode::BAD_REQUEST);
    assert_eq!(bv["error"], "invalid_grant");

    let (ts, tokens) = send_form(
        &app,
        "/oauth/token",
        &[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect_uri),
            ("client_id", client_id.as_str()),
            ("code_verifier", verifier.as_str()),
        ],
    )
    .await;
    assert_eq!(ts, StatusCode::OK, "token exchange failed: {tokens}");
    assert_eq!(tokens["token_type"], "Bearer");
    assert_eq!(tokens["expires_in"], 3600);
    assert_eq!(tokens["scope"], "leads:read leads:write");
    let access_token = tokens["access_token"].as_str().unwrap().to_string();
    let refresh_token = tokens["refresh_token"].as_str().unwrap().to_string();
    assert!(access_token.starts_with("miq_oat_"));
    assert!(refresh_token.starts_with("miq_ort_"));

    // Authorization code is single-use
    let (reuse_s, reuse) = send_form(
        &app,
        "/oauth/token",
        &[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", redirect_uri),
            ("client_id", client_id.as_str()),
            ("code_verifier", verifier.as_str()),
        ],
    )
    .await;
    assert_eq!(reuse_s, StatusCode::BAD_REQUEST);
    assert_eq!(reuse["error"], "invalid_grant");

    // 6. OAuth access token works on /mcp with only the granted scopes
    let (_, tools) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&access_token),
        Some(json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/list" })),
    )
    .await;
    let names: Vec<&str> = tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"create_lead"));
    assert!(!names.contains(&"complete_task"), "tasks:write was not granted");
    assert!(!names.contains(&"create_custom_screen"), "modules:write was not granted");

    let (_, created) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&access_token),
        Some(json!({
            "jsonrpc": "2.0", "id": 8, "method": "tools/call",
            "params": { "name": "create_lead", "arguments": { "full_name": "OAuth Lead Dubai" } }
        })),
    )
    .await;
    assert!(
        created["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("created"),
        "create_lead via OAuth failed: {created}"
    );

    let (_, audits2) = send_json(&app, Method::GET, "/audit-logs", Some(&owner_tok), None).await;
    assert!(audits2.as_array().unwrap().iter().any(|a| {
        a["action"] == "lead.create"
            && a["actor_type"] == "mcp_client"
            && a["mcp_client_id"].is_string()
    }));
    let (_, toks) = send_json(&app, Method::GET, "/mcp/tokens", Some(&owner_tok), None).await;
    let oauth_row = toks
        .as_array()
        .unwrap()
        .iter()
        .find(|t| {
            t["name"]
                .as_str()
                .unwrap_or("")
                .starts_with("OAuth: Claude Test Desktop")
        })
        .expect("OAuth token must be listed for revocation");
    assert!(oauth_row["token_prefix"]
        .as_str()
        .unwrap()
        .starts_with("miq_oat_"));

    // 7. Refresh rotates both tokens; the old access token stops working
    let (rf_s, rotated) = send_form(
        &app,
        "/oauth/token",
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
            ("client_id", client_id.as_str()),
        ],
    )
    .await;
    assert_eq!(rf_s, StatusCode::OK, "refresh failed: {rotated}");
    let new_access = rotated["access_token"].as_str().unwrap().to_string();
    let new_refresh = rotated["refresh_token"].as_str().unwrap().to_string();
    assert_ne!(new_access, access_token);
    assert_ne!(new_refresh, refresh_token);

    let (old_s, _) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&access_token),
        Some(json!({ "jsonrpc": "2.0", "id": 9, "method": "ping" })),
    )
    .await;
    assert_eq!(
        old_s,
        StatusCode::UNAUTHORIZED,
        "old access token must stop working after refresh"
    );
    let (new_s, new_ping) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&new_access),
        Some(json!({ "jsonrpc": "2.0", "id": 10, "method": "ping" })),
    )
    .await;
    assert_eq!(new_s, StatusCode::OK);
    assert!(new_ping["result"].is_object());

    let (rr_s, rr) = send_form(
        &app,
        "/oauth/token",
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token.as_str()),
            ("client_id", client_id.as_str()),
        ],
    )
    .await;
    assert_eq!(rr_s, StatusCode::BAD_REQUEST);
    assert_eq!(rr["error"], "invalid_grant");

    // 8. Revocation kills the access token and its refresh token
    let (rv_s, _) = send_form(&app, "/oauth/revoke", &[("token", new_access.as_str())]).await;
    assert_eq!(rv_s, StatusCode::OK);
    let (revoked_s, _) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&new_access),
        Some(json!({ "jsonrpc": "2.0", "id": 11, "method": "ping" })),
    )
    .await;
    assert_eq!(revoked_s, StatusCode::UNAUTHORIZED);
    let (rr2_s, _) = send_form(
        &app,
        "/oauth/token",
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", new_refresh.as_str()),
            ("client_id", client_id.as_str()),
        ],
    )
    .await;
    assert_eq!(rr2_s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_oauth_public_endpoints_rate_limited_per_ip() {
    use moduiq_api::routes::oauth::OAuthRateLimiter;
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};
    use std::sync::Arc;

    let (mut state, _permit) = test_state().await;
    state.oauth_rate_limiter = Arc::new(OAuthRateLimiter::new(2, 2, 2));
    let app = routes::build_router(state);

    let ip_a = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1)), 40000);
    let ip_b = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 2)), 40000);
    let register_body = |n: usize| {
        json!({
            "client_name": format!("Rate Limit Client {n}"),
            "redirect_uris": ["http://localhost:33418/callback"]
        })
    };

    // Register: 2 allowed per minute per IP, then 429 with Retry-After and no side effect
    for i in 0..2 {
        let (s, _, body) =
            send_json_from_ip(&app, "/oauth/register", ip_a, register_body(i)).await;
        assert_eq!(s, StatusCode::CREATED, "register {i} should pass: {body}");
    }
    let (s, headers, body) =
        send_json_from_ip(&app, "/oauth/register", ip_a, register_body(3)).await;
    assert_eq!(
        s,
        StatusCode::TOO_MANY_REQUESTS,
        "third register from the same IP must be blocked: {body}"
    );
    assert_eq!(body["error"], "too_many_requests");
    assert_eq!(
        headers
            .get(header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok()),
        Some("60")
    );
    assert!(
        body.get("client_id").is_none(),
        "blocked register must not create a client: {body}"
    );

    // Another IP keeps its own bucket
    let (s, _, body) =
        send_json_from_ip(&app, "/oauth/register", ip_b, register_body(4)).await;
    assert_eq!(s, StatusCode::CREATED, "other IP must not be blocked: {body}");

    // Token: 2 allowed per minute per IP, then 429 (checked before any grant work)
    for _ in 0..2 {
        let (s, _, _) = send_form_from_ip(
            &app,
            "/oauth/token",
            ip_a,
            &[("grant_type", "authorization_code")],
        )
        .await;
        assert_eq!(
            s,
            StatusCode::BAD_REQUEST,
            "invalid token request under the limit is still answered"
        );
    }
    let verifier = "a".repeat(64);
    let (s, headers, body) = send_form_from_ip(
        &app,
        "/oauth/token",
        ip_a,
        &[
            ("grant_type", "authorization_code"),
            ("code", "whatever"),
            ("redirect_uri", "http://localhost:33418/callback"),
            ("client_id", "miq_client_whatever"),
            ("code_verifier", verifier.as_str()),
        ],
    )
    .await;
    assert_eq!(
        s,
        StatusCode::TOO_MANY_REQUESTS,
        "third token call must be blocked: {body}"
    );
    assert_eq!(body["error"], "too_many_requests");
    assert!(headers.get(header::RETRY_AFTER).is_some());

    let (s, _, _) = send_form_from_ip(
        &app,
        "/oauth/token",
        ip_b,
        &[("grant_type", "authorization_code")],
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "other IP token bucket still open");

    // Revoke: 2 allowed per minute per IP, then 429
    for _ in 0..2 {
        let (s, _, _) = send_form_from_ip(
            &app,
            "/oauth/revoke",
            ip_a,
            &[("token", "unknown-token")],
        )
        .await;
        assert_eq!(s, StatusCode::OK, "revoke under the limit returns 200");
    }
    let (s, headers, body) = send_form_from_ip(
        &app,
        "/oauth/revoke",
        ip_a,
        &[("token", "unknown-token")],
    )
    .await;
    assert_eq!(
        s,
        StatusCode::TOO_MANY_REQUESTS,
        "third revoke must be blocked: {body}"
    );
    assert_eq!(body["error"], "too_many_requests");
    assert!(headers.get(header::RETRY_AFTER).is_some());
}

#[tokio::test]
async fn test_mcp_tool_call_rate_limits_per_token_and_workspace() {
    use moduiq_api::routes::mcp::McpRateLimiter;
    use std::sync::Arc;

    let (mut state, _permit) = test_state().await;
    state.mcp_rate_limiter = Arc::new(McpRateLimiter::new(2, 3));
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "mrl-a").await;
    let (_tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "mrl-a", "logistics").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "mrl-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "mrl-b", "education").await;

    let mut tokens: Vec<String> = Vec::new();
    for i in 0..2 {
        let (s, body) = send_json(
            &app,
            Method::POST,
            "/mcp/tokens",
            Some(&a_tok),
            Some(json!({ "name": format!("Rate Token {i}"), "scopes": ["leads:read"] })),
        )
        .await;
        assert_eq!(s, StatusCode::CREATED, "create token failed: {body}");
        tokens.push(body["token"].as_str().unwrap().to_string());
    }
    let (_, b_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&b_tok),
        Some(json!({ "name": "Tenant B Token", "scopes": ["leads:read"] })),
    )
    .await;
    let b_token = b_body["token"].as_str().unwrap().to_string();

    // Token 1: two calls pass, the third hits the per-token limit (2/min)
    for id in 1..=2 {
        let (s, resp) = mcp_tools_call(&app, &tokens[0], id).await;
        assert_eq!(s, StatusCode::OK);
        assert!(resp["result"].is_object(), "call {id} should succeed: {resp}");
    }
    let (s, resp) = mcp_tools_call(&app, &tokens[0], 3).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        resp["error"]["code"], -32003,
        "expected JSON-RPC rate-limit error: {resp}"
    );
    let msg = resp["error"]["message"].as_str().unwrap();
    assert!(
        msg.contains("token") && msg.contains('2'),
        "token limit message must be clear: {msg}"
    );

    // Non-tool methods such as ping are not rate limited
    let (_, ping) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&tokens[0]),
        Some(json!({ "jsonrpc": "2.0", "id": 4, "method": "ping" })),
    )
    .await;
    assert!(
        ping["result"].is_object(),
        "ping must not be rate limited: {ping}"
    );

    // Token 2: first call fits the workspace limit (3/min total), second hits it
    let (s, resp) = mcp_tools_call(&app, &tokens[1], 5).await;
    assert_eq!(s, StatusCode::OK);
    assert!(
        resp["result"].is_object(),
        "third workspace call should succeed: {resp}"
    );
    let (s, resp) = mcp_tools_call(&app, &tokens[1], 6).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        resp["error"]["code"], -32003,
        "expected JSON-RPC workspace rate-limit error: {resp}"
    );
    let msg = resp["error"]["message"].as_str().unwrap();
    assert!(
        msg.contains("workspace") && msg.contains('3'),
        "workspace limit message must be clear: {msg}"
    );

    // Another workspace keeps its own budget
    let (s, resp) = mcp_tools_call(&app, &b_token, 7).await;
    assert_eq!(s, StatusCode::OK);
    assert!(
        resp["result"].is_object(),
        "other workspace must not be blocked: {resp}"
    );
}

#[tokio::test]
async fn test_phase_d_connectors_vault_ssrf_and_isolation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "pd-a").await;
    let (tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "pd-a", "logistics").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "pd-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "pd-b", "education").await;

    // 1. SSRF Guard rejects http://, localhost, RFC1918, cloud metadata
    for bad_url in [
        "http://mcp.slack.com/mcp",
        "https://127.0.0.1/mcp",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.1/hook",
        "https://localhost/internal",
    ] {
        let (st, _) = send_json(
            &app,
            Method::POST,
            "/connectors",
            Some(&a_tok),
            Some(json!({
                "provider": "custom_mcp",
                "display_name": "Evil SSRF",
                "endpoint_url": bad_url
            })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "SSRF URL must be blocked: {bad_url}");
    }

    // 2. Valid HTTPS connector stores AES-256-GCM encrypted secret and NEVER echoes it back
    let raw_secret = "xoxb-super-secret-slack-token-123456";
    let (cs, created) = send_json(
        &app,
        Method::POST,
        "/connectors",
        Some(&a_tok),
        Some(json!({
            "provider": "slack",
            "display_name": "Dubai Sales Slack",
            "endpoint_url": "https://mcp.slack.com/mcp",
            "enabled_tools": ["slack_list_channels", "slack_get_history"],
            "secret_token": raw_secret
        })),
    )
    .await;
    assert_eq!(cs, StatusCode::CREATED, "create connector failed: {created}");
    assert_eq!(created["has_secret"], true);
    assert!(!created.to_string().contains(raw_secret));
    let conn_id = created["id"].as_str().unwrap().to_string();

    // 3. GET /connectors returns sanitized metadata only (zero plaintext/ciphertext)
    let (_, list_a) = send_json(&app, Method::GET, "/connectors", Some(&a_tok), None).await;
    assert!(!list_a.to_string().contains(raw_secret));
    assert_eq!(list_a[0]["has_secret"], true);

    // 2b. New provider from migration 019 (hubspot) is accepted and listed
    let (hs_st, hs_body) = send_json(
        &app,
        Method::POST,
        "/connectors",
        Some(&a_tok),
        Some(json!({
            "provider": "hubspot",
            "display_name": "Dubai CRM HubSpot",
            "endpoint_url": "https://mcp.hubspot.com",
            "enabled_tools": ["hubspot_search_contacts"]
        })),
    )
    .await;
    assert_eq!(hs_st, StatusCode::CREATED, "create hubspot connector failed: {hs_body}");
    assert_eq!(hs_body["provider"], "hubspot");
    let hubspot_id = hs_body["id"].as_str().unwrap().to_string();

    // Removed placeholder providers (whatsapp, microsoft_teams, outlook) are rejected
    for gone in ["whatsapp", "microsoft_teams", "outlook"] {
        let (st, _) = send_json(
            &app,
            Method::POST,
            "/connectors",
            Some(&a_tok),
            Some(json!({
                "provider": gone,
                "display_name": "Removed Provider",
                "endpoint_url": "https://example.com/mcp"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "provider should be rejected: {gone}");
    }

    let (_, list_a2) = send_json(&app, Method::GET, "/connectors", Some(&a_tok), None).await;
    let listed = list_a2.as_array().unwrap();
    assert_eq!(listed.len(), 2);
    assert!(listed.iter().any(|c| c["provider"] == "hubspot"));

    // 4. moduiq_runtime CANNOT SELECT from integrations.connection_secrets directly
    let sec_err = with_tenant_tx(&state, a_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let res = sqlx::query("SELECT ciphertext_b64 FROM integrations.connection_secrets")
                .execute(&mut **tx)
                .await;
            Ok(res.err().map(|e| e.to_string()))
        })
    })
    .await
    .unwrap();
    assert!(
        sec_err.is_some(),
        "moduiq_runtime must NEVER have direct SELECT on connection_secrets"
    );

    // 5. Cross-tenant isolation: Tenant B sees 0 connectors and cannot delete Tenant A's
    let (_, list_b) = send_json(&app, Method::GET, "/connectors", Some(&b_tok), None).await;
    assert_eq!(list_b.as_array().unwrap().len(), 0);
    let (del_b, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/connectors/{conn_id}"),
        Some(&b_tok),
        None,
    )
    .await;
    assert_eq!(del_b, StatusCode::NOT_FOUND);

    // 6. Owner disconnects cleanly -> 204
    let (del_a, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/connectors/{conn_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(del_a, StatusCode::NO_CONTENT);
    let (del_hs, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/connectors/{hubspot_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(del_hs, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn test_mcp_agent_creates_custom_screen_and_record() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "sc-a").await;
    let (_tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "sc-a", "real_estate").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "sc-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "sc-b", "logistics").await;

    // 1. Read-only token CANNOT call create_custom_screen
    let (_, ro_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "RO", "scopes": ["modules:read"] })),
    )
    .await;
    let ro_tok = ro_body["token"].as_str().unwrap().to_string();
    let (_, denied) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&ro_tok),
        Some(json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": "create_custom_screen", "arguments": {} }
        })),
    )
    .await;
    assert!(denied["error"].is_object());

    // 2. Full workspace token (`modules:read`, `modules:write`, `leads:write`) creates a custom screen
    let (_, fw_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({
            "name": "Claude Full Workspace",
            "scopes": ["leads:read", "leads:write", "tasks:read", "tasks:write", "modules:read", "modules:write"]
        })),
    )
    .await;
    let fw_tok = fw_body["token"].as_str().unwrap().to_string();

    let slug = format!("snag_{}", &Uuid::new_v4().simple().to_string()[..8]);

    // 3. XSS inside screen title is rejected
    let (_, xss_resp) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&fw_tok),
        Some(json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {
                "name": "create_custom_screen",
                "arguments": {
                    "module_slug": slug,
                    "title": "<script>alert(1)</script>",
                    "statuses": [{ "key": "open", "label": "Open" }],
                    "fields": [{ "key": "unit", "label": "Unit", "type": "text", "required": true }]
                }
            }
        })),
    )
    .await;
    assert!(xss_resp["error"].is_object(), "XSS custom screen must be rejected");

    // 4. Valid screen creation succeeds & Tenant B cannot see it
    let (_, ok_resp) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&fw_tok),
        Some(json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {
                "name": "create_custom_screen",
                "arguments": {
                    "module_slug": slug,
                    "title": "Property Snagging",
                    "description": "Track handover defects",
                    "icon": "clipboard_check",
                    "statuses": [
                        { "key": "open", "label": "Open" },
                        { "key": "fixed", "label": "Fixed" }
                    ],
                    "fields": [
                        { "key": "unit_no", "label": "Unit No", "type": "text", "required": true },
                        { "key": "cost_aed", "label": "Fix Cost (AED)", "type": "currency_aed" }
                    ]
                }
            }
        })),
    )
    .await;
    let payload_text = ok_resp["result"]["content"][0]["text"].as_str().unwrap();
    assert!(payload_text.contains(&slug), "expected created slug in {payload_text}");

    let (_, b_mods) = send_json(
        &app,
        Method::GET,
        "/modules/active/manifests",
        Some(&b_tok),
        None,
    )
    .await;
    assert!(!b_mods.as_array().unwrap().iter().any(|m| m["slug"] == slug));

    // 5. Add a record to the newly created screen via MCP
    let (_, rec_resp) = send_json(
        &app,
        Method::POST,
        "/mcp",
        Some(&fw_tok),
        Some(json!({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": {
                "name": "create_module_record",
                "arguments": {
                    "module_slug": slug,
                    "title": "AC Thermostat Issue",
                    "status": "open",
                    "data_json": { "unit_no": "Marina-1402", "cost_aed": 850 }
                }
            }
        })),
    )
    .await;
    let rec_text = rec_resp["result"]["content"][0]["text"].as_str().unwrap();
    assert!(rec_text.contains("AC Thermostat Issue"));
}

#[tokio::test]
async fn test_ten_sector_auto_installed_builtin_screens() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    // 1. Onboard an E-commerce tenant -> auto-installs cod_ndr_tracker, NOT blueprints or other sectors
    let (_e_uid, _e_email, e_tok_no_tid, _e_ref) = register_verify_login(&app, "s10-ecom").await;
    let (_e_tid, e_tok) = onboard(&app, &e_tok_no_tid, "s10-ecom", "ecommerce").await;

    let (em_st, e_mods) = send_json(
        &app,
        Method::GET,
        "/modules/active/manifests",
        Some(&e_tok),
        None,
    )
    .await;
    assert_eq!(em_st, StatusCode::OK, "list active manifests failed: {e_mods}");
    let e_slugs: Vec<&str> = e_mods
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["slug"].as_str().unwrap())
        .collect();
    assert!(
        e_slugs.contains(&"cod_ndr_tracker"),
        "ecommerce must auto-install cod_ndr_tracker, got {e_slugs:?}"
    );
    assert!(
        !e_slugs.contains(&"ecommerce"),
        "blueprint must NEVER leak into /modules/active/manifests"
    );
    assert!(
        !e_slugs.contains(&"amc_job_cards"),
        "ecommerce must NOT see auto_field_services built-in screen"
    );

    // Marketplace must NOT clutter catalog with predefined built-in sector screens
    let (emp_st, e_mkt) =
        send_json(&app, Method::GET, "/marketplace", Some(&e_tok), None).await;
    assert_eq!(emp_st, StatusCode::OK);
    let e_mkt_slugs: Vec<&str> = e_mkt["modules"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["slug"].as_str().unwrap())
        .collect();
    assert!(
        !e_mkt_slugs.contains(&"cod_ndr_tracker")
            && !e_mkt_slugs.contains(&"kyc_compliance")
            && !e_mkt_slugs.contains(&"amc_job_cards")
            && !e_mkt_slugs.contains(&"guest_bookings")
            && !e_mkt_slugs.contains(&"retainer_renewals"),
        "predefined built-in screens must NOT appear in /marketplace, got {e_mkt_slugs:?}"
    );

    // 2. Onboard a Finance/Legal tenant -> auto-installs kyc_compliance + risk_register, isolated from ecommerce
    let (_f_uid, _f_email, f_tok_no_tid, _f_ref) = register_verify_login(&app, "s10-fin").await;
    let (_f_tid, f_tok) = onboard(&app, &f_tok_no_tid, "s10-fin", "finance_legal").await;

    let (_, f_mods) = send_json(
        &app,
        Method::GET,
        "/modules/active/manifests",
        Some(&f_tok),
        None,
    )
    .await;
    let f_slugs: Vec<&str> = f_mods
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["slug"].as_str().unwrap())
        .collect();
    assert!(
        f_slugs.contains(&"kyc_compliance") && f_slugs.contains(&"risk_register"),
        "finance_legal must auto-install kyc_compliance & risk_register, got {f_slugs:?}"
    );
    assert!(
        !f_slugs.contains(&"cod_ndr_tracker"),
        "finance_legal must NOT see ecommerce built-in screen"
    );

    // 3. E-commerce tenant can create a record inside its auto-installed COD & Returns Tracker
    let (cr_st, cr_body) = send_json(
        &app,
        Method::POST,
        "/modules/cod_ndr_tracker/records",
        Some(&e_tok),
        Some(json!({
            "title": "Order #ORD-991",
            "status": "unverified",
            "data_json": {
                "order_ref": "ORD-991",
                "courier": "Aramex",
                "order_value_aed": 420
            }
        })),
    )
    .await;
    assert_eq!(cr_st, StatusCode::CREATED, "create cod record failed: {cr_body}");

    // Finance/Legal tenant gets 404 on ecommerce's private built-in screen
    let (x_st, _) = send_json(
        &app,
        Method::GET,
        "/modules/cod_ndr_tracker/records",
        Some(&f_tok),
        None,
    )
    .await;
    assert_eq!(x_st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_custom_role_creation_and_rbac() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_uid, _email, tok_no_tid, _ref) = register_verify_login(&app, "role-own").await;
    let (_tid, owner_tok) = onboard(&app, &tok_no_tid, "role-own", "healthcare").await;

    // 1. Cannot create another "owner" role
    let (own_err, _) = send_json(
        &app,
        Method::POST,
        "/team/roles",
        Some(&owner_tok),
        Some(json!({ "name": "owner", "permission_codes": ["leads:read"] })),
    )
    .await;
    assert_eq!(own_err, StatusCode::BAD_REQUEST);

    // 2. Owner creates custom role "Coordinator" with scoped permissions
    let (cr_s, role) = send_json(
        &app,
        Method::POST,
        "/team/roles",
        Some(&owner_tok),
        Some(json!({
            "name": "Coordinator",
            "permission_codes": ["tenant:read", "leads:read", "leads:write", "tasks:read"]
        })),
    )
    .await;
    assert_eq!(cr_s, StatusCode::CREATED, "create role failed: {role}");
    let role_id = role["id"].as_str().unwrap().to_string();

    // 3. GET /team returns custom role with permission_codes & assignable_permissions
    let (ts, team) = send_json(&app, Method::GET, "/team", Some(&owner_tok), None).await;
    assert_eq!(ts, StatusCode::OK);
    assert!(team["assignable_permissions"].as_array().unwrap().len() >= 10);
    let found = team["roles"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == role_id)
        .expect("custom role must appear in GET /team");
    assert_eq!(found["is_system_role"], false);
    assert_eq!(found["permission_codes"].as_array().unwrap().len(), 4);

    // 4. Invite teammate using the custom role -> verify /me reflects exact scoped permissions
    let (_m_uid, m_email, m_tok_no_tid, _m_ref) =
        register_verify_login(&app, "role-coord").await;
    let (inv_s, inv) = send_json(
        &app,
        Method::POST,
        "/invitations",
        Some(&owner_tok),
        Some(json!({ "email": m_email, "role_id": role_id })),
    )
    .await;
    assert_eq!(inv_s, StatusCode::CREATED, "invite failed: {inv}");

    let (acc_s, acc) = send_json(
        &app,
        Method::POST,
        "/invitations/accept",
        Some(&m_tok_no_tid),
        Some(json!({ "token": inv["dev_invite_token"].as_str().unwrap() })),
    )
    .await;
    assert_eq!(acc_s, StatusCode::OK, "accept failed: {acc}");
    let coord_tok = acc["access_token"].as_str().unwrap().to_string();

    let (_, me_coord) = send_json(&app, Method::GET, "/me", Some(&coord_tok), None).await;
    assert_eq!(me_coord["role"]["name"], "Coordinator");
    let perms: Vec<&str> = me_coord["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().unwrap())
        .collect();
    assert!(perms.contains(&"leads:read") && perms.contains(&"leads:write"));
    assert!(!perms.contains(&"roles:manage"));

    // 5. Coordinator CANNOT create custom roles (403 Forbidden)
    let (forbid_s, _) = send_json(
        &app,
        Method::POST,
        "/team/roles",
        Some(&coord_tok),
        Some(json!({ "name": "Rogue Admin", "permission_codes": ["leads:read"] })),
    )
    .await;
    assert_eq!(forbid_s, StatusCode::FORBIDDEN);

    // 6. Owner creates "Clinic Coordinator" with auto_create_screen=true -> tailored private screen provisioned!
    let (sc_s, sc_body) = send_json(
        &app,
        Method::POST,
        "/team/roles",
        Some(&owner_tok),
        Some(json!({
            "name": "Clinic Coordinator",
            "permission_codes": ["tenant:read", "leads:read", "leads:write", "tasks:read"],
            "auto_create_screen": true
        })),
    )
    .await;
    assert_eq!(sc_s, StatusCode::CREATED, "auto screen role failed: {sc_body}");
    let created_slug = sc_body["created_screen_slug"]
        .as_str()
        .expect("expected created_screen_slug");
    assert!(
        created_slug.starts_with("r_") && created_slug.ends_with("_clinic_coordinator"),
        "expected tenant-scoped slug, got {created_slug}"
    );
    assert_eq!(sc_body["created_screen_title"], "Clinic Coordinator Queue");

    // Verify new screen is live in /modules/active/manifests
    let (_, manifests) = send_json(
        &app,
        Method::GET,
        "/modules/active/manifests",
        Some(&owner_tok),
        None,
    )
    .await;
    assert!(
        manifests
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["slug"] == created_slug),
        "auto-created role screen must appear in active manifests"
    );

    // 7. Second tenant creating the exact same role name MUST NOT collide on global module slug!
    let (_u2, _e2, tok2_no_tid, _r2) = register_verify_login(&app, "role-own2").await;
    let (_tid2, owner2_tok) = onboard(&app, &tok2_no_tid, "role-own2", "healthcare").await;
    let (sc2_s, sc2_body) = send_json(
        &app,
        Method::POST,
        "/team/roles",
        Some(&owner2_tok),
        Some(json!({
            "name": "Clinic Coordinator",
            "permission_codes": ["tenant:read", "leads:read"],
            "auto_create_screen": true
        })),
    )
    .await;
    assert_eq!(sc2_s, StatusCode::CREATED, "second tenant same role failed: {sc2_body}");
    assert_ne!(sc2_body["created_screen_slug"], sc_body["created_screen_slug"]);
}

#[tokio::test]
async fn test_bulk_import_leads_dedupe_and_isolation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "imp-a").await;
    let (_tid_a, a_tok) = onboard(&app, &a_tok_no_tid, "imp-a", "healthcare").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "imp-b").await;
    let (_tid_b, b_tok) = onboard(&app, &b_tok_no_tid, "imp-b", "ecommerce").await;

    // 1. Initial import: 2 valid rows + 1 missing name error
    let (s1, r1) = send_json(
        &app,
        Method::POST,
        "/leads/import",
        Some(&a_tok),
        Some(json!({
            "duplicate_mode": "skip",
            "rows": [
                { "full_name": "Layla Import", "email": "layla@test.ae", "phone": "+971 50 111 2233", "estimated_value_aed": 3000, "custom_data": { "insurance_tpa": "Daman" } },
                { "full_name": "Tariq Import", "phone": "+971 55 444 5566", "estimated_value_aed": 1500 },
                { "full_name": "   ", "email": "empty@test.ae" }
            ]
        })),
    )
    .await;
    assert_eq!(s1, StatusCode::OK, "initial import failed: {r1}");
    assert_eq!(r1["created"], 2);
    assert_eq!(r1["skipped"], 0);
    assert_eq!(r1["errors"].as_array().unwrap().len(), 1);

    // 2. Re-import with duplicate_mode="skip" -> 2 skipped, 0 created
    let (s2, r2) = send_json(
        &app,
        Method::POST,
        "/leads/import",
        Some(&a_tok),
        Some(json!({
            "duplicate_mode": "skip",
            "rows": [
                { "full_name": "Layla Again", "email": "LAYLA@TEST.AE" },
                { "full_name": "Tariq Again", "phone": "971554445566" }
            ]
        })),
    )
    .await;
    assert_eq!(s2, StatusCode::OK);
    assert_eq!(r2["created"], 0);
    assert_eq!(r2["skipped"], 2);

    // 3. Re-import with duplicate_mode="update" -> updates existing record and merges custom_data
    let (s3, r3) = send_json(
        &app,
        Method::POST,
        "/leads/import",
        Some(&a_tok),
        Some(json!({
            "duplicate_mode": "update",
            "rows": [
                { "full_name": "Layla Updated", "email": "layla@test.ae", "estimated_value_aed": 7500, "custom_data": { "preferred_doctor": "Dr. Karim" } }
            ]
        })),
    )
    .await;
    assert_eq!(s3, StatusCode::OK);
    assert_eq!(r3["updated"], 1);

    let (_, a_leads) = send_json(&app, Method::GET, "/leads", Some(&a_tok), None).await;
    let layla = a_leads
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["email"] == "layla@test.ae")
        .expect("updated lead missing");
    assert_eq!(layla["full_name"], "Layla Updated");
    assert_eq!(layla["custom_data"]["insurance_tpa"], "Daman");
    assert_eq!(layla["custom_data"]["preferred_doctor"], "Dr. Karim");

    // 4. Tenant B MUST NOT see Tenant A's imported leads (and can import same email independently)
    let (_, b_leads_before) = send_json(&app, Method::GET, "/leads", Some(&b_tok), None).await;
    assert_eq!(b_leads_before.as_array().unwrap().len(), 0);

    let (sb, rb) = send_json(
        &app,
        Method::POST,
        "/leads/import",
        Some(&b_tok),
        Some(json!({
            "duplicate_mode": "skip",
            "rows": [{ "full_name": "Tenant B Layla", "email": "layla@test.ae" }]
        })),
    )
    .await;
    assert_eq!(sb, StatusCode::OK);
    assert_eq!(rb["created"], 1);
}

#[tokio::test]
async fn test_weekly_briefing_and_ssrf_guard() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "brf-a").await;
    let (_tid_a, a_tok) = onboard(&app, &a_tok_no_tid, "brf-a", "healthcare").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "brf-b").await;
    let (_tid_b, b_tok) = onboard(&app, &b_tok_no_tid, "brf-b", "logistics").await;

    // Seed 1 lead + log 1 call in Tenant A
    let (ls, created_lead) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&a_tok),
        Some(json!({ "full_name": "Briefing Lead", "phone": "+971501112233", "estimated_value_aed": 9500 })),
    )
    .await;
    assert_eq!(ls, StatusCode::CREATED);
    let lid = created_lead["id"].as_str().unwrap();

    let (ps, _) = send_json(
        &app,
        Method::PATCH,
        &format!("/leads/{lid}"),
        Some(&a_tok),
        Some(json!({ "append_note": "Call logged: Answered", "append_kind": "call" })),
    )
    .await;
    assert_eq!(ps, StatusCode::OK);

    // 1. Tenant A gets accurate 7d metrics + Tamil & English spoken scripts
    let (bs, brf_a) = send_json(
        &app,
        Method::GET,
        "/briefing/weekly?lang=ta",
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(bs, StatusCode::OK, "briefing failed: {brf_a}");
    assert_eq!(brf_a["metrics"]["new_leads_7d"], 1);
    assert_eq!(brf_a["metrics"]["calls_logged_7d"], 1);
    assert_eq!(brf_a["metrics"]["open_pipeline_aed"], 9500.0);
    assert!(brf_a["spoken_script"].as_str().unwrap().contains("Vanakkam"));

    // 2. Tenant B sees 0 leads & 0 calls (strict RLS isolation)
    let (_, brf_b) = send_json(
        &app,
        Method::GET,
        "/briefing/weekly?lang=en",
        Some(&b_tok),
        None,
    )
    .await;
    assert_eq!(brf_b["metrics"]["new_leads_7d"], 0);
    assert_eq!(brf_b["metrics"]["calls_logged_7d"], 0);

    // 3. SSRF guard blocks http:// and loopback URLs on /briefing/weekly/call-now
    for bad_url in ["http://hooks.example.com/call", "https://127.0.0.1/hook"] {
        let (st, _) = send_json(
            &app,
            Method::POST,
            "/briefing/weekly/call-now",
            Some(&a_tok),
            Some(json!({
                "phone_number": "+971501234567",
                "webhook_url": bad_url,
                "language": "en"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "SSRF URL must be blocked: {bad_url}");
    }
}

#[tokio::test]
async fn test_quotations_tax_payment_and_isolation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "qt-a").await;
    let (tid_a, a_tok) = onboard(&app, &a_tok_no_tid, "qt-a", "ecommerce").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "qt-b").await;
    let (_tid_b, b_tok) = onboard(&app, &b_tok_no_tid, "qt-b", "healthcare").await;

    // 1. Create UAE 5% VAT quotation -> server computes subtotal/tax/total accurately
    let (cs, quote) = send_json(
        &app,
        Method::POST,
        "/quotations",
        Some(&a_tok),
        Some(json!({
            "customer_name": "Desert Rose Retail",
            "currency": "AED",
            "tax_label": "UAE VAT 5%",
            "tax_rate_pct": 5.0,
            "line_items": [
                { "description": "Annual Ops Setup", "quantity": 2, "unit_price": 1000.0 },
                { "description": "WhatsApp Connector", "quantity": 1, "unit_price": 500.0 }
            ]
        })),
    )
    .await;
    assert_eq!(cs, StatusCode::CREATED, "create quote failed: {quote}");
    assert_eq!(quote["subtotal"], 2500.0);
    assert_eq!(quote["tax_amount"], 125.0);
    assert_eq!(quote["total_amount"], 2625.0);
    assert_eq!(quote["status"], "draft");
    let qid = quote["id"].as_str().unwrap().to_string();

    // 2. Mark paid with payment reference -> paid_at stamped
    let (ps, paid) = send_json(
        &app,
        Method::PATCH,
        &format!("/quotations/{qid}"),
        Some(&a_tok),
        Some(json!({ "status": "paid", "payment_reference": "ENBD-99421" })),
    )
    .await;
    assert_eq!(ps, StatusCode::OK);
    assert_eq!(paid["status"], "paid");
    assert_eq!(paid["payment_reference"], "ENBD-99421");
    assert!(paid["paid_at"].is_string());

    // 3. Tenant B cannot see or mutate Tenant A's quotation
    let (_, b_list) = send_json(&app, Method::GET, "/quotations", Some(&b_tok), None).await;
    assert_eq!(b_list.as_array().unwrap().len(), 0);
    let (b_del, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/quotations/{qid}"),
        Some(&b_tok),
        None,
    )
    .await;
    assert_eq!(b_del, StatusCode::NOT_FOUND);

    // 4. Hard DELETE on crm.quotations is revoked for moduiq_runtime
    let qid_uuid = Uuid::parse_str(&qid).unwrap();
    let del_err = with_tenant_tx(&state, a_uid, tid_a, move |tx| {
        Box::pin(async move {
            let res = sqlx::query("DELETE FROM crm.quotations WHERE id = $1")
                .bind(qid_uuid)
                .execute(&mut **tx)
                .await;
            Ok(res.err().map(|e| e.to_string()))
        })
    })
    .await
    .unwrap();
    assert!(del_err.is_some(), "hard DELETE on crm.quotations must be revoked");

    // 5. Soft delete via DELETE /quotations/{id} hides it from active list
    let (ds, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/quotations/{qid}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(ds, StatusCode::NO_CONTENT);
    let (_, a_after) = send_json(&app, Method::GET, "/quotations", Some(&a_tok), None).await;
    assert_eq!(a_after.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_inbound_whatsapp_webhook_upsert_and_isolation() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "wh-a").await;
    let (_tid_a, a_tok) = onboard(&app, &a_tok_no_tid, "wh-a", "healthcare").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "wh-b").await;
    let (_tid_b, b_tok) = onboard(&app, &b_tok_no_tid, "wh-b", "ecommerce").await;

    // 1. Missing token -> 401
    let (unauth, _) = send_json(
        &app,
        Method::POST,
        "/webhooks/inbound",
        None,
        Some(json!({ "phone": "+971501234567", "message": "Hi" })),
    )
    .await;
    assert_eq!(unauth, StatusCode::UNAUTHORIZED);

    // 2. Read-only token -> 403
    let (_, ro) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "RO", "scopes": ["leads:read"] })),
    )
    .await;
    let (forbid, _) = send_json(
        &app,
        Method::POST,
        "/webhooks/inbound",
        Some(ro["token"].as_str().unwrap()),
        Some(json!({ "phone": "+971501234567", "message": "Hi" })),
    )
    .await;
    assert_eq!(forbid, StatusCode::FORBIDDEN);

    // 3. Valid write token creates lead + appends WhatsApp inbound message
    let (_, rw) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "n8n WhatsApp", "scopes": ["leads:read", "leads:write"] })),
    )
    .await;
    let wh_tok = rw["token"].as_str().unwrap();

    let (s1, r1) = send_json(
        &app,
        Method::POST,
        "/webhooks/inbound",
        Some(wh_tok),
        Some(json!({
            "full_name": "Nadia Al Farsi",
            "phone": "+971 50 777 8899",
            "source": "whatsapp",
            "channel": "whatsapp",
            "message": "Hi, how much for dental veneers?",
            "ai_score": 82
        })),
    )
    .await;
    assert_eq!(s1, StatusCode::CREATED, "webhook create failed: {r1}");
    assert_eq!(r1["action"], "created");
    assert_eq!(r1["message_appended"], true);
    let lid = r1["lead_id"].as_str().unwrap();

    // 4. Second message from same phone (different formatting) appends to existing thread!
    let (s2, r2) = send_json(
        &app,
        Method::POST,
        "/webhooks/inbound",
        Some(wh_tok),
        Some(json!({
            "phone": "971507778899",
            "channel": "whatsapp",
            "message": "Can I book Thursday at 4 PM?"
        })),
    )
    .await;
    assert_eq!(s2, StatusCode::OK);
    assert_eq!(r2["action"], "updated");
    assert_eq!(r2["lead_id"], lid);

    // 5. Verify thread inside Tenant A lead, and Tenant B sees 0 leads
    let (_, lead_a) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lid}"),
        Some(&a_tok),
        None,
    )
    .await;
    let msgs = lead_a["activity_log"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["kind"] == "whatsapp")
        .count();
    assert_eq!(msgs, 2);

    let (_, b_leads) = send_json(&app, Method::GET, "/leads", Some(&b_tok), None).await;
    assert_eq!(b_leads.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_documents_presign_quota_and_isolation() {
    let _ = tracing_subscriber::fmt().with_test_writer().try_init();
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "doc-a").await;
    let (_tid_a, a_tok) = onboard(&app, &a_tok_no_tid, "doc-a", "healthcare").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "doc-b").await;
    let (_tid_b, b_tok) = onboard(&app, &b_tok_no_tid, "doc-b", "ecommerce").await;

    // 1. SVG rejected (stored XSS protection)
    let (svg_st, _) = send_json(
        &app,
        Method::POST,
        "/documents/upload-url",
        Some(&a_tok),
        Some(json!({
            "file_name": "evil.svg",
            "content_type": "image/svg+xml",
            "size_bytes": 512,
            "doc_type": "General Document"
        })),
    )
    .await;
    assert_eq!(svg_st, StatusCode::BAD_REQUEST);

    // 2. Oversize file (> 10 MB) rejected
    let (big_st, _) = send_json(
        &app,
        Method::POST,
        "/documents/upload-url",
        Some(&a_tok),
        Some(json!({
            "file_name": "huge.pdf",
            "content_type": "application/pdf",
            "size_bytes": 20_000_000,
            "doc_type": "Contract / Agreement"
        })),
    )
    .await;
    assert_eq!(big_st, StatusCode::BAD_REQUEST);

    // 3. Valid upload request returns presigned PUT URL (if S3 env vars present in test env)
    if std::env::var("AWS_ENDPOINT_URL_S3").is_ok() {
        let (st, created) = send_json(
            &app,
            Method::POST,
            "/documents/upload-url",
            Some(&a_tok),
            Some(json!({
                "file_name": "trade-license.pdf",
                "content_type": "application/pdf",
                "size_bytes": 2048,
                "doc_type": "UAE Trade License",
                "expiry_date": "2027-06-30",
                "extracted_json": { "License number": "CN-1234567" }
            })),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED, "upload-url failed: {created}");
        let doc_id = created["document"]["id"].as_str().unwrap();
        let upload_url = created["upload_url"].as_str().unwrap();
        assert!(upload_url.contains("X-Amz-Signature="), "expected SigV4 URL");

        // 4. Cross-tenant isolation: Tenant B cannot list, download, or delete Tenant A's doc
        let (_, b_list) = send_json(&app, Method::GET, "/documents", Some(&b_tok), None).await;
        assert_eq!(b_list.as_array().unwrap().len(), 0);
        let (b_dl, _) = send_json(
            &app,
            Method::GET,
            &format!("/documents/{doc_id}/download-url"),
            Some(&b_tok),
            None,
        )
        .await;
        assert_eq!(b_dl, StatusCode::NOT_FOUND);
        let (b_del, _) = send_json(
            &app,
            Method::DELETE,
            &format!("/documents/{doc_id}"),
            Some(&b_tok),
            None,
        )
        .await;
        assert_eq!(b_del, StatusCode::NOT_FOUND);

        // 5. Tenant A gets presigned GET URL and soft-deletes cleanly
        let (a_dl_st, a_dl) = send_json(
            &app,
            Method::GET,
            &format!("/documents/{doc_id}/download-url"),
            Some(&a_tok),
            None,
        )
        .await;
        assert_eq!(a_dl_st, StatusCode::OK);
        assert!(a_dl["download_url"].as_str().unwrap().contains("X-Amz-Signature="));

        let (a_del, _) = send_json(
            &app,
            Method::DELETE,
            &format!("/documents/{doc_id}"),
            Some(&a_tok),
            None,
        )
        .await;
        assert_eq!(a_del, StatusCode::NO_CONTENT);
    }
}

#[tokio::test]
async fn test_p0_security_regressions() {
    use hmac::{Hmac, Mac};
    use sha2::Sha256;

    let (state, _permit) = test_state().await;
    let app = routes::build_router(state.clone());

    let (a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "p0-a").await;
    let (tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "p0-a", "healthcare").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "p0-b").await;
    let (tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "p0-b", "ecommerce").await;

    // (a) Briefing webhook signature must use derived per-tenant key, NOT raw master HMAC key
    let body = br#"{"event":"moduiq.weekly_voice_briefing"}"#;
    let sig_a = routes::briefing::sign_briefing_payload(&state.config.hmac_secret_bytes, tenant_a, body);
    let sig_b = routes::briefing::sign_briefing_payload(&state.config.hmac_secret_bytes, tenant_b, body);
    let mut raw_mac = <Hmac<Sha256> as Mac>::new_from_slice(&state.config.hmac_secret_bytes).unwrap();
    raw_mac.update(body);
    let raw_sig = hex::encode(raw_mac.finalize().into_bytes());
    assert_ne!(sig_a, raw_sig, "briefing signature must NOT match raw master HMAC key");
    assert_ne!(sig_a, sig_b, "briefing signature key must be tenant-separated");

    // (b) audit:read-only custom role gets 403 on HITL resolve; owner approve executes soft-delete; unsupported returns 400
    let (r_st, role) = send_json(
        &app,
        Method::POST,
        "/team/roles",
        Some(&a_tok),
        Some(json!({ "name": "Read Only Auditor", "permission_codes": ["tenant:read", "audit:read", "leads:read", "leads:write"] })),
    )
    .await;
    assert_eq!(r_st, StatusCode::CREATED, "role create failed: {role}");
    let auditor_role_id = role["id"].as_str().unwrap().to_string();

    let (_aud_uid, aud_email, aud_tok_no_tid, _aud_ref) = register_verify_login(&app, "p0-aud").await;
    let (inv_s, inv) = send_json(
        &app,
        Method::POST,
        "/invitations",
        Some(&a_tok),
        Some(json!({ "email": aud_email, "role_id": auditor_role_id })),
    )
    .await;
    assert_eq!(inv_s, StatusCode::CREATED, "invite failed: {inv}");
    let (acc_s, acc) = send_json(
        &app,
        Method::POST,
        "/invitations/accept",
        Some(&aud_tok_no_tid),
        Some(json!({ "token": inv["dev_invite_token"] })),
    )
    .await;
    assert_eq!(acc_s, StatusCode::OK, "accept failed: {acc}");
    let aud_tok = acc["access_token"].as_str().unwrap().to_string();

    // Create a lead in Tenant A and queue a real lead.soft_delete + an unsupported action
    let (l_st, lead_a) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&a_tok),
        Some(json!({ "full_name": "Queued Archive Lead", "source": "whatsapp", "stage": "new" })),
    )
    .await;
    assert_eq!(l_st, StatusCode::CREATED);
    let lead_a_id = lead_a["id"].as_str().unwrap().to_string();
    let lead_a_for_db = lead_a_id.clone();

    let (ok_action_id, bad_action_id): (Uuid, Uuid) = with_tenant_tx(&state, a_uid, tenant_a, move |tx| {
        Box::pin(async move {
            let ok_id: Uuid = sqlx::query_scalar(
                "INSERT INTO security.pending_actions \
                 (tenant_id, requested_by, actor_type, action_type, resource_type, resource_id, payload_json, payload_hash, reason, expires_at) \
                 VALUES ($1, $2, 'mcp_client', 'lead.soft_delete', 'lead', $3, '{}'::jsonb, repeat('b', 64), 'P0 test archive', NOW() + INTERVAL '1 hour') \
                 RETURNING id",
            )
            .bind(tenant_a)
            .bind(a_uid)
            .bind(&lead_a_for_db)
            .fetch_one(&mut **tx)
            .await
            .unwrap();

            let bad_id: Uuid = sqlx::query_scalar(
                "INSERT INTO security.pending_actions \
                 (tenant_id, requested_by, actor_type, action_type, resource_type, resource_id, payload_json, payload_hash, reason, expires_at) \
                 VALUES ($1, $2, 'ai_agent', 'lead.unsupported_op', 'lead', 'x', '{}'::jsonb, repeat('c', 64), 'Unsupported', NOW() + INTERVAL '1 hour') \
                 RETURNING id",
            )
            .bind(tenant_a)
            .bind(a_uid)
            .fetch_one(&mut **tx)
            .await
            .unwrap();

            Ok((ok_id, bad_id))
        })
    })
    .await
    .unwrap();

    // audit:read-only auditor gets 403 Forbidden
    let (aud_res, _) = send_json(
        &app,
        Method::POST,
        &format!("/safety/pending-actions/{ok_action_id}/resolve"),
        Some(&aud_tok),
        Some(json!({ "decision": "approved" })),
    )
    .await;
    assert_eq!(aud_res, StatusCode::FORBIDDEN, "audit:read-only role must not approve HITL actions");

    // Unsupported action type fails with 400 Bad Request (stays pending)
    let (bad_st, _) = send_json(
        &app,
        Method::POST,
        &format!("/safety/pending-actions/{bad_action_id}/resolve"),
        Some(&a_tok),
        Some(json!({ "decision": "approved" })),
    )
    .await;
    assert_eq!(bad_st, StatusCode::BAD_REQUEST, "unsupported action type must be rejected");

    // Owner approving lead.soft_delete actually soft-deletes the lead
    let (own_res, resolved) = send_json(
        &app,
        Method::POST,
        &format!("/safety/pending-actions/{ok_action_id}/resolve"),
        Some(&a_tok),
        Some(json!({ "decision": "approved" })),
    )
    .await;
    assert_eq!(own_res, StatusCode::OK, "owner resolve failed: {resolved}");
    assert_eq!(resolved["status"], "approved");

    let (get_deleted, _) = send_json(
        &app,
        Method::GET,
        &format!("/leads/{lead_a_id}"),
        Some(&a_tok),
        None,
    )
    .await;
    assert_eq!(get_deleted, StatusCode::NOT_FOUND, "approved HITL action must soft-delete the lead");

    // (c) Attaching a document to another tenant's lead_id returns 404; leads:write-only cannot delete documents
    let (bl_st, lead_b) = send_json(
        &app,
        Method::POST,
        "/leads",
        Some(&b_tok),
        Some(json!({ "full_name": "Tenant B Lead", "source": "whatsapp", "stage": "new" })),
    )
    .await;
    assert_eq!(bl_st, StatusCode::CREATED);
    let lead_b_id = lead_b["id"].as_str().unwrap();

    if std::env::var("AWS_ENDPOINT_URL_S3").is_ok() {
        let (x_doc, _) = send_json(
            &app,
            Method::POST,
            "/documents/upload-url",
            Some(&a_tok),
            Some(json!({
                "lead_id": lead_b_id,
                "file_name": "hijack.pdf",
                "content_type": "application/pdf",
                "size_bytes": 1024,
                "doc_type": "General Document"
            })),
        )
        .await;
        assert_eq!(x_doc, StatusCode::NOT_FOUND, "cross-tenant lead_id must return 404 on document upload-url");

        let (d_st, doc_ok) = send_json(
            &app,
            Method::POST,
            "/documents/upload-url",
            Some(&a_tok),
            Some(json!({
                "file_name": "auditor-check.pdf",
                "content_type": "application/pdf",
                "size_bytes": 1024,
                "doc_type": "General Document"
            })),
        )
        .await;
        assert_eq!(d_st, StatusCode::CREATED);
        let doc_ok_id = doc_ok["document"]["id"].as_str().unwrap();

        let (aud_del, _) = send_json(
            &app,
            Method::DELETE,
            &format!("/documents/{doc_ok_id}"),
            Some(&aud_tok),
            None,
        )
        .await;
        assert_eq!(aud_del, StatusCode::FORBIDDEN, "leads:write-only role must not delete documents");
    }
}

#[tokio::test]
async fn test_mcp_screen_builder_draft_publish_rollback() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);

    let (_a_uid, _a_email, a_tok_no_tid, _a_ref) = register_verify_login(&app, "sb-a").await;
    let (_tenant_a, a_tok) = onboard(&app, &a_tok_no_tid, "sb-a", "real_estate").await;

    let (_b_uid, _b_email, b_tok_no_tid, _b_ref) = register_verify_login(&app, "sb-b").await;
    let (_tenant_b, b_tok) = onboard(&app, &b_tok_no_tid, "sb-b", "logistics").await;

    let (_, ro_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({ "name": "Screen Reader", "scopes": ["modules:read"] })),
    )
    .await;
    let ro_tok = ro_body["token"].as_str().unwrap().to_string();

    let (_, w_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&a_tok),
        Some(json!({
            "name": "Screen Builder",
            "scopes": ["leads:read", "leads:write", "modules:read", "modules:write"]
        })),
    )
    .await;
    let w_tok = w_body["token"].as_str().unwrap().to_string();

    let (_, b_w_body) = send_json(
        &app,
        Method::POST,
        "/mcp/tokens",
        Some(&b_tok),
        Some(json!({
            "name": "B Builder",
            "scopes": ["leads:read", "modules:read", "modules:write"]
        })),
    )
    .await;
    let b_w_tok = b_w_body["token"].as_str().unwrap().to_string();

    let slug = format!("clinic_{}", &Uuid::new_v4().simple().to_string()[..8]);

    // 1. Read-only token cannot save a draft (scope check).
    let denied = mcp_call_tool(
        &app,
        &ro_tok,
        1,
        "save_custom_screen_draft",
        json!({
            "module_slug": slug,
            "title": "Clinic Intake",
            "statuses": [{ "key": "open", "label": "Open" }],
            "fields": [{ "key": "patient", "label": "Patient", "type": "text", "required": true }]
        }),
    )
    .await;
    assert!(denied["error"].is_object(), "read-only token must not save drafts: {denied}");

    // 2. describe_workspace returns compact screen summaries.
    let desc = mcp_call_tool(&app, &ro_tok, 2, "describe_workspace", json!({})).await;
    let desc_text = desc["result"]["content"][0]["text"].as_str().unwrap();
    let desc_json: Value = serde_json::from_str(desc_text).unwrap();
    let screens = desc_json["screens"].as_array().expect("screens array");
    assert!(!screens.is_empty());
    assert!(screens.iter().all(|s| s["slug"].is_string() && s["fields"].is_array()));

    // 3. Save a new draft with custom KPI widgets (status, count, currency).
    let widgets = json!([
        { "id": "kpi_total", "type": "kpi_card", "title": "Total Patients", "metric": "count" },
        { "id": "kpi_open", "type": "kpi_card", "title": "Open Now", "metric": "field_equals", "field": "status", "value": "open" },
        { "id": "kpi_fee", "type": "kpi_card", "title": "Total Fees", "metric": "sum_currency", "field": "fee_aed" },
        { "id": "chart_status", "type": "chart_bar", "title": "By Status", "group_by": "status" },
        { "id": "table_main", "type": "data_table", "title": "Patients" },
        { "id": "board_main", "type": "kanban_board", "title": "Board" }
    ]);
    let save_args = json!({
        "module_slug": slug,
        "title": "Clinic Intake",
        "description": "Agent-built clinic screen",
        "icon": "clipboard_check",
        "statuses": [
            { "key": "open", "label": "Open" },
            { "key": "done", "label": "Done" }
        ],
        "fields": [
            { "key": "patient", "label": "Patient", "type": "text", "required": true },
            { "key": "fee_aed", "label": "Fee (AED)", "type": "currency_aed" }
        ],
        "widgets": widgets
    });
    let saved = mcp_call_tool(&app, &w_tok, 3, "save_custom_screen_draft", save_args.clone()).await;
    let saved_text = saved["result"]["content"][0]["text"]
        .as_str()
        .unwrap_or_else(|| panic!("save draft failed: {saved}"));
    let saved_json: Value = serde_json::from_str(saved_text).unwrap();
    assert_eq!(saved_json["status"], "new", "unexpected save result: {saved_json}");
    assert_eq!(saved_json["draft"], true);
    let v1 = saved_json["updated_at"].as_str().unwrap().to_string();

    // 4. Draft is NOT live: not in active manifests yet.
    let (_, a_mods) = send_json(&app, Method::GET, "/modules/active/manifests", Some(&a_tok), None).await;
    assert!(
        !a_mods.as_array().unwrap().iter().any(|m| m["slug"] == slug),
        "draft screen must not appear in active manifests"
    );

    // 5. get_custom_screen returns the draft manifest and custom KPI widgets.
    let got = mcp_call_tool(&app, &ro_tok, 4, "get_custom_screen", json!({ "module_slug": slug })).await;
    let got_json: Value =
        serde_json::from_str(got["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let screen = &got_json["screen"];
    assert_eq!(screen["version"], Value::Null);
    assert_eq!(screen["live_manifest"], Value::Null);
    let draft_updated = screen["draft"]["updated_at"].as_str().unwrap();
    assert_eq!(
        chrono::DateTime::parse_from_rfc3339(draft_updated)
            .unwrap()
            .with_timezone(&Utc),
        chrono::DateTime::parse_from_rfc3339(&v1)
            .unwrap()
            .with_timezone(&Utc)
    );
    assert_eq!(screen["manifest"]["widgets"].as_array().unwrap().len(), 6);
    let kpi_open = screen["manifest"]["widgets"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"] == "kpi_open")
        .expect("custom KPI widget must be stored");
    assert_eq!(kpi_open["metric"], "field_equals");
    assert_eq!(kpi_open["field"], "status");

    // 6. Saving over an existing draft without expected_updated_at is rejected.
    let no_expected = mcp_call_tool(&app, &w_tok, 5, "save_custom_screen_draft", save_args.clone()).await;
    assert!(no_expected["error"].is_object(), "missing expected_updated_at must fail: {no_expected}");

    // 7. Stale draft timestamp is rejected with a JSON-RPC conflict error.
    let stale_save = mcp_call_tool(
        &app,
        &w_tok,
        6,
        "save_custom_screen_draft",
        json!({
            "module_slug": slug,
            "title": "Clinic Intake",
            "statuses": [{ "key": "open", "label": "Open" }],
            "fields": [{ "key": "patient", "label": "Patient", "type": "text", "required": true }],
            "expected_updated_at": "2000-01-01T00:00:00Z"
        }),
    )
    .await;
    assert_eq!(stale_save["error"]["code"], -32004, "stale draft save must be a conflict: {stale_save}");
    assert!(
        stale_save["error"]["message"].as_str().unwrap().contains("Conflict"),
        "conflict message must be clear: {stale_save}"
    );

    // 8. Fresh save with expected_updated_at succeeds and returns a new updated_at.
    tokio::time::sleep(Duration::from_millis(5)).await;
    let save_v2 = mcp_call_tool(
        &app,
        &w_tok,
        7,
        "save_custom_screen_draft",
        json!({
            "module_slug": slug,
            "title": "Clinic Intake",
            "description": "Agent-built clinic screen",
            "icon": "clipboard_check",
            "statuses": [
                { "key": "open", "label": "Open" },
                { "key": "done", "label": "Done" }
            ],
            "fields": [
                { "key": "patient", "label": "Patient", "type": "text", "required": true },
                { "key": "fee_aed", "label": "Fee (AED)", "type": "currency_aed" },
                { "key": "room", "label": "Room", "type": "text" }
            ],
            "widgets": widgets,
            "expected_updated_at": v1
        }),
    )
    .await;
    let save_v2_json: Value =
        serde_json::from_str(save_v2["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(save_v2_json["status"], "updated", "unexpected update result: {save_v2_json}");
    let v2 = save_v2_json["updated_at"].as_str().unwrap().to_string();
    assert_ne!(v1, v2, "draft updated_at must advance");

    // 9. Publish with a stale draft timestamp is rejected and nothing goes live.
    let stale_pub = mcp_call_tool(
        &app,
        &w_tok,
        8,
        "publish_custom_screen",
        json!({ "module_slug": slug, "expected_updated_at": v1 }),
    )
    .await;
    assert_eq!(stale_pub["error"]["code"], -32004, "stale publish must be a conflict: {stale_pub}");
    let (_, a_mods) = send_json(&app, Method::GET, "/modules/active/manifests", Some(&a_tok), None).await;
    assert!(!a_mods.as_array().unwrap().iter().any(|m| m["slug"] == slug));

    // 10. Publish with the fresh timestamp creates version 1.0.0 and goes live.
    let pub1 = mcp_call_tool(
        &app,
        &w_tok,
        9,
        "publish_custom_screen",
        json!({ "module_slug": slug, "expected_updated_at": v2 }),
    )
    .await;
    let pub1_json: Value =
        serde_json::from_str(pub1["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(pub1_json["status"], "published", "publish failed: {pub1_json}");
    assert_eq!(pub1_json["version"], "1.0.0");
    let (_, a_mods) = send_json(&app, Method::GET, "/modules/active/manifests", Some(&a_tok), None).await;
    let live = a_mods
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["slug"] == slug)
        .expect("published screen must be live");
    assert_eq!(live["version"], "1.0.0");

    // 11. Records can be created inside the published screen via MCP.
    let rec = mcp_call_tool(
        &app,
        &w_tok,
        10,
        "create_module_record",
        json!({
            "module_slug": slug,
            "title": "Patient A",
            "status": "open",
            "data_json": { "patient": "Aisha", "fee_aed": 250, "room": "R1" }
        }),
    )
    .await;
    assert!(
        rec["result"]["content"][0]["text"].as_str().unwrap().contains("Patient A"),
        "record creation must succeed: {rec}"
    );

    // 12. Draft, then publish version 1.0.1.
    let save_v3 = mcp_call_tool(
        &app,
        &w_tok,
        11,
        "save_custom_screen_draft",
        save_args.clone(),
    )
    .await;
    let save_v3_json: Value =
        serde_json::from_str(save_v3["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    let v3 = save_v3_json["updated_at"].as_str().unwrap().to_string();
    let pub2 = mcp_call_tool(
        &app,
        &w_tok,
        12,
        "publish_custom_screen",
        json!({ "module_slug": slug, "expected_updated_at": v3 }),
    )
    .await;
    let pub2_json: Value =
        serde_json::from_str(pub2["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(pub2_json["version"], "1.0.1", "second publish must bump patch: {pub2_json}");

    // 13. get_custom_screen shows the draft is cleared and both versions exist.
    let got2 = mcp_call_tool(&app, &ro_tok, 13, "get_custom_screen", json!({ "module_slug": slug })).await;
    let got2_json: Value =
        serde_json::from_str(got2["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(got2_json["screen"]["draft"], Value::Null);
    assert_eq!(got2_json["screen"]["version"], "1.0.1");
    assert_eq!(got2_json["screen"]["versions"].as_array().unwrap().len(), 2);

    // 14. Rollback to 1.0.0 works; per-tenant rollback is recorded.
    let rb = mcp_call_tool(
        &app,
        &w_tok,
        14,
        "rollback_custom_screen",
        json!({ "module_slug": slug, "version": "1.0.0" }),
    )
    .await;
    let rb_json: Value =
        serde_json::from_str(rb["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(rb_json["status"], "rolled_back", "rollback failed: {rb_json}");
    assert_eq!(rb_json["version"], "1.0.0");
    assert_eq!(rb_json["previous_version"], "1.0.1");

    let (_, a_mods) = send_json(&app, Method::GET, "/modules/active/manifests", Some(&a_tok), None).await;
    let rolled = a_mods
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["slug"] == slug)
        .expect("rolled back screen must still be live");
    assert_eq!(rolled["version"], "1.0.0", "active manifest must be the rolled back version");
    assert_eq!(rolled["manifest"]["fields"].as_array().unwrap().len(), 3);

    // 15. Rolling back to the current version is a no-op; unknown version is rejected.
    let rb_same = mcp_call_tool(
        &app,
        &w_tok,
        15,
        "rollback_custom_screen",
        json!({ "module_slug": slug, "version": "1.0.0" }),
    )
    .await;
    let rb_same_json: Value =
        serde_json::from_str(rb_same["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(rb_same_json["status"], "unchanged");

    let rb_bad = mcp_call_tool(
        &app,
        &w_tok,
        16,
        "rollback_custom_screen",
        json!({ "module_slug": slug, "version": "9.9.9" }),
    )
    .await;
    assert!(rb_bad["error"].is_object(), "unknown version must be rejected: {rb_bad}");

    // 16. Invalid KPI definitions are rejected.
    let bad_kpi = mcp_call_tool(
        &app,
        &w_tok,
        17,
        "save_custom_screen_draft",
        json!({
            "module_slug": format!("{slug}_bad"),
            "title": "Bad KPI",
            "statuses": [{ "key": "open", "label": "Open" }],
            "fields": [{ "key": "patient", "label": "Patient", "type": "text" }],
            "widgets": [{ "id": "kpi_x", "type": "kpi_card", "title": "Sum", "metric": "sum_currency" }]
        }),
    )
    .await;
    assert!(bad_kpi["error"].is_object(), "sum_currency KPI without field must fail: {bad_kpi}");

    let bad_metric = mcp_call_tool(
        &app,
        &w_tok,
        18,
        "save_custom_screen_draft",
        json!({
            "module_slug": format!("{slug}_bad2"),
            "title": "Bad Metric",
            "statuses": [{ "key": "open", "label": "Open" }],
            "fields": [{ "key": "patient", "label": "Patient", "type": "text" }],
            "widgets": [{ "id": "kpi_x", "type": "kpi_card", "title": "Avg", "metric": "average" }]
        }),
    )
    .await;
    assert!(bad_metric["error"].is_object(), "unknown KPI metric must fail: {bad_metric}");

    // 17. Cross-tenant isolation: tenant B cannot see, edit, publish, or roll back tenant A's screen.
    let b_desc = mcp_call_tool(&app, &b_w_tok, 19, "describe_workspace", json!({})).await;
    let b_desc_json: Value =
        serde_json::from_str(b_desc["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert!(
        !b_desc_json["screens"].as_array().unwrap().iter().any(|s| s["slug"] == slug),
        "tenant B must not see tenant A's screen"
    );
    let b_get = mcp_call_tool(&app, &b_w_tok, 20, "get_custom_screen", json!({ "module_slug": slug })).await;
    assert!(b_get["error"].is_object(), "tenant B must not read tenant A's screen: {b_get}");
    let b_save = mcp_call_tool(&app, &b_w_tok, 21, "save_custom_screen_draft", save_args.clone()).await;
    assert!(b_save["error"].is_object(), "tenant B must not save over tenant A's slug: {b_save}");
    let b_rb = mcp_call_tool(
        &app,
        &b_w_tok,
        22,
        "rollback_custom_screen",
        json!({ "module_slug": slug, "version": "1.0.0" }),
    )
    .await;
    assert!(b_rb["error"].is_object(), "tenant B must not roll back tenant A's screen: {b_rb}");

    // 18. Tenant A's screen is still at 1.0.0 after tenant B's attempts.
    let (_, a_mods) = send_json(&app, Method::GET, "/modules/active/manifests", Some(&a_tok), None).await;
    let still = a_mods
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["slug"] == slug)
        .expect("screen must still be live");
    assert_eq!(still["version"], "1.0.0");
}

#[tokio::test]
async fn test_password_reset_flow_revokes_sessions_and_prevents_reuse() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);
    let (_user_id, email, _access, refresh) = register_verify_login(&app, "pwreset").await;

    let (status, body) = send_json(
        &app,
        Method::POST,
        "/auth/password-reset/request",
        None,
        Some(json!({ "email": email })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "reset request failed: {body}");
    assert_eq!(body["ok"], true);
    let reset_token = body["dev_reset_token"]
        .as_str()
        .expect("dev reset token missing")
        .to_string();

    let new_password = "NewModuIQ!StrongPass2026";
    let (status, body) = send_json(
        &app,
        Method::POST,
        "/auth/password-reset/confirm",
        None,
        Some(json!({ "token": reset_token, "new_password": new_password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "reset confirm failed: {body}");
    assert_eq!(body["reset"], true);

    // Existing refresh sessions are revoked by the reset.
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/auth/refresh",
        None,
        Some(json!({ "refresh_token": refresh })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // The old password no longer works, and the new one does.
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/auth/login",
        None,
        Some(json!({ "email": email, "password": "ModuIQ!StrongTestPassword2026" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, body) = send_json(
        &app,
        Method::POST,
        "/auth/login",
        None,
        Some(json!({ "email": email, "password": new_password })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "login with new password failed: {body}");

    // A reset token is single-use.
    let (status, _) = send_json(
        &app,
        Method::POST,
        "/auth/password-reset/confirm",
        None,
        Some(json!({
            "token": reset_token,
            "new_password": "AnotherModuIQ!StrongPass2026"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Unknown email returns the same OK response and never exposes a token.
    let (status, body) = send_json(
        &app,
        Method::POST,
        "/auth/password-reset/request",
        None,
        Some(json!({ "email": "nobody-pwreset@moduiq-test.local" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["ok"], true);
    assert!(body.get("dev_reset_token").is_none());
}

#[tokio::test]
async fn test_unverified_login_is_rejected() {
    let (state, _permit) = test_state().await;
    let app = routes::build_router(state);
    let uniq = Uuid::new_v4().simple().to_string();
    let email = format!("unverified-{uniq}@moduiq-test.local");
    let password = "ModuIQ!StrongTestPassword2026";

    let (status, body) = send_json(
        &app,
        Method::POST,
        "/auth/register",
        None,
        Some(json!({
            "email": email,
            "password": password,
            "full_name": "Unverified User"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "register failed: {body}");

    let (status, body) = send_json(
        &app,
        Method::POST,
        "/auth/login",
        None,
        Some(json!({ "email": email, "password": password })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "unverified login must be rejected: {body}"
    );
    assert_eq!(
        body["error"]["message"],
        "Verify your email before signing in."
    );
}

#[tokio::test]
async fn test_auth_and_password_reset_routes_are_rate_limited() {
    use moduiq_api::routes::auth_rate_limit::{AuthRateLimiter, AuthRateLimits};
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};
    use std::sync::Arc;

    let (mut state, _permit) = test_state().await;
    state.auth_rate_limiter = Arc::new(AuthRateLimiter::new(AuthRateLimits {
        register_ip: 2,
        login_ip: 2,
        login_email: 1,
        verify_ip: 2,
        refresh_ip: 2,
        reset_request_ip: 2,
        reset_request_email: 1,
        reset_confirm_ip: 2,
    }));
    let app = routes::build_router(state);

    let random = Uuid::new_v4();
    let bytes = random.as_bytes();
    let ip_a = SocketAddr::new(
        IpAddr::V4(Ipv4Addr::new(10, bytes[0], bytes[1], bytes[2])),
        40000,
    );
    let ip_b = SocketAddr::new(
        IpAddr::V4(Ipv4Addr::new(11, bytes[3], bytes[4], bytes[5])),
        40000,
    );
    let email = |label: &str| {
        format!(
            "auth-limit-{label}-{}@moduiq-test.local",
            Uuid::new_v4().simple()
        )
    };
    let wrong_login = |addr: &str| json!({ "email": addr, "password": "WrongPassword!2026" });

    // Login IP bucket: two attempts reach auth, the third is blocked.
    let login_a = email("login-a");
    let login_b = email("login-b");
    let login_c = email("login-c");
    for label in [&login_a, &login_b] {
        let (status, _, body) =
            send_json_from_ip(&app, "/auth/login", ip_a, wrong_login(label)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "login under limit: {body}");
    }
    let (status, headers, body) =
        send_json_from_ip(&app, "/auth/login", ip_a, wrong_login(&login_c)).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "third login from same IP must be blocked: {body}"
    );
    assert_eq!(body["error"]["code"], "too_many_requests");
    assert_eq!(
        headers
            .get(header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok()),
        Some("60")
    );

    // Login email bucket is shared across IPs, while a fresh email keeps its own bucket.
    let (status, _, _) =
        send_json_from_ip(&app, "/auth/login", ip_b, wrong_login(&login_a)).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "same email from another IP must be blocked"
    );
    let login_d = email("login-d");
    let (status, _, body) =
        send_json_from_ip(&app, "/auth/login", ip_b, wrong_login(&login_d)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "fresh email should pass: {body}");

    // Password reset request: email bucket and IP bucket both apply.
    let reset_a = email("reset-a");
    let reset_b = email("reset-b");
    let reset_c = email("reset-c");
    for label in [&reset_a, &reset_b] {
        let (status, _, body) = send_json_from_ip(
            &app,
            "/auth/password-reset/request",
            ip_b,
            json!({ "email": label }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "reset request under limit: {body}");
    }
    let (status, _, body) = send_json_from_ip(
        &app,
        "/auth/password-reset/request",
        ip_b,
        json!({ "email": reset_c }),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "third reset request from same IP must be blocked: {body}"
    );

    // Reusing reset_a from a new IP still hits the per-email bucket.
    let (status, _, body) = send_json_from_ip(
        &app,
        "/auth/password-reset/request",
        ip_a,
        json!({ "email": reset_a }),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "same reset email from another IP must be blocked: {body}"
    );
    let reset_d = email("reset-d");
    let (status, _, body) = send_json_from_ip(
        &app,
        "/auth/password-reset/request",
        ip_a,
        json!({ "email": reset_d }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "fresh reset email should pass: {body}");
}

#[tokio::test]
async fn test_auth_rate_limit_uses_forwarded_ip_when_proxy_hops_configured() {
    use moduiq_api::routes::auth_rate_limit::{AuthRateLimiter, AuthRateLimits};
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};
    use std::sync::Arc;

    let (mut state, _permit) = test_state().await;
    state.config.trusted_proxy_hops = 1;
    state.auth_rate_limiter = Arc::new(AuthRateLimiter::new(AuthRateLimits {
        register_ip: 100,
        login_ip: 1,
        login_email: 100,
        verify_ip: 100,
        refresh_ip: 100,
        reset_request_ip: 100,
        reset_request_email: 100,
        reset_confirm_ip: 100,
    }));
    let app = routes::build_router(state);

    let random = Uuid::new_v4();
    let bytes = random.as_bytes();
    let peer = SocketAddr::new(
        IpAddr::V4(Ipv4Addr::new(10, bytes[0], bytes[1], bytes[2])),
        40000,
    );
    let client_a = format!("198.51.100.{}", 10 + (bytes[3] as u16 % 200));
    let mut client_b = format!("198.51.100.{}", 10 + (bytes[4] as u16 % 200));
    if client_b == client_a {
        client_b = format!("203.0.113.{}", 10 + (bytes[5] as u16 % 200));
    }
    let email = |label: &str| {
        format!(
            "proxy-limit-{label}-{}@moduiq-test.local",
            Uuid::new_v4().simple()
        )
    };
    let wrong = |addr: &str| json!({ "email": addr, "password": "WrongPassword!2026" });

    // The leftmost entry is attacker-controlled. With one trusted hop, the
    // rightmost entry is the real client IP.
    let xff_a = format!("203.0.113.250, {client_a}");
    let login_a = email("proxy-a");
    let (status, _, body) = send_json_from_ip_with_xff(
        &app,
        "/auth/login",
        peer,
        &xff_a,
        wrong(&login_a),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "first proxied login: {body}");

    let login_b = email("proxy-b");
    let (status, _, body) = send_json_from_ip_with_xff(
        &app,
        "/auth/login",
        peer,
        &xff_a,
        wrong(&login_b),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "same forwarded client IP must be limited: {body}"
    );

    let login_c = email("proxy-c");
    let xff_b = format!("203.0.113.250, {client_b}");
    let (status, _, body) = send_json_from_ip_with_xff(
        &app,
        "/auth/login",
        peer,
        &xff_b,
        wrong(&login_c),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "different forwarded client IP must not be blocked: {body}"
    );
}
