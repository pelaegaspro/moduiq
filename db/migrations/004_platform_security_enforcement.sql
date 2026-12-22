-- Nexora OS Phase 1A v2.8 — Security Enforcement, Signed Context, Auth & RBAC Functions
SET ROLE moduiq_migrator;
SET search_path = platform, application_engine, extensions, pg_catalog;

-- 1. Wipe default/pre-existing privileges
REVOKE ALL ON SCHEMA platform, security, application_engine
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON ALL TABLES IN SCHEMA platform, application_engine
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA platform, application_engine
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;

-- 2. Secret store owned strictly by moduiq_security_definer
SET ROLE moduiq_security_definer;
CREATE TABLE IF NOT EXISTS security.internal_secrets (
    key_id TEXT PRIMARY KEY,
    secret_bytes BYTEA NOT NULL CHECK (octet_length(secret_bytes) >= 32),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
REVOKE ALL ON security.internal_secrets
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
SET ROLE moduiq_migrator;

-- 3. Seed platform.permissions
INSERT INTO platform.permissions (code, description, is_platform_reserved)
VALUES
    ('tenant:read', 'View organization settings and profile', FALSE),
    ('tenant:update', 'Update organization name, currency, and timezone', FALSE),
    ('members:read', 'View organization members and pending invitations', FALSE),
    ('members:invite', 'Invite new members within seat_limit and revoke invitations', FALSE),
    ('members:manage', 'Assign roles and revoke members', FALSE),
    ('roles:manage', 'Create custom roles and manage non-reserved permissions', FALSE),
    ('modules:manage', 'Install, configure, or disable marketplace add-on modules', FALSE),
    ('audit:read', 'View organization audit logs', FALSE),
    ('platform:super_admin', 'Platform-wide administrative privilege', TRUE),
    ('billing:override', 'Modify subscription plan and quotas', TRUE)
ON CONFLICT (code) DO NOTHING;

-- 4. Attach set_updated_at() triggers
DO $$
DECLARE tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'platform.tenants', 'platform.users', 'platform.subscriptions', 'platform.tenant_memberships'
    ] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %s;', split_part(tbl, '.', 2), tbl);
        EXECUTE format(
            'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();',
            split_part(tbl, '.', 2), tbl
        );
    END LOOP;
END $$;

-- 5. Table/column GRANTs to moduiq_security_definer (application_engine granted at end of 005)
GRANT USAGE ON SCHEMA platform, security TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE (full_name, email_verified_at, password_hash, updated_at)
    ON platform.users TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE (name, default_currency, timezone, updated_at)
    ON platform.tenants TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE (role_id, status, revoked_at, updated_at)
    ON platform.tenant_memberships TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE (accepted_at, revoked_at)
    ON platform.tenant_invitations TO moduiq_security_definer;
GRANT SELECT, INSERT, DELETE ON platform.role_permissions TO moduiq_security_definer;
GRANT SELECT, INSERT ON platform.roles, platform.subscriptions, platform.audit_logs TO moduiq_security_definer;
GRANT SELECT ON platform.permissions TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE ON platform.refresh_tokens,
    platform.email_verification_tokens, platform.password_reset_tokens TO moduiq_security_definer;
GRANT USAGE, SELECT ON SEQUENCE platform.audit_logs_id_seq TO moduiq_security_definer;

-- 6. SECURITY DEFINER Functions (all owned by moduiq_security_definer)
SET ROLE moduiq_security_definer;

-- 6A. Stateless HMAC Context Verifiers
CREATE OR REPLACE FUNCTION security.verified_tenant_id()
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, security, extensions, pg_temp AS $$
DECLARE
    v_kind TEXT := NULLIF(current_setting('app.ctx_kind', true), '');
    v_key_id TEXT := NULLIF(current_setting('app.ctx_key_id', true), '');
    v_user_id TEXT := NULLIF(current_setting('app.ctx_user_id', true), '');
    v_tenant_id TEXT := NULLIF(current_setting('app.ctx_tenant_id', true), '');
    v_job_id TEXT := NULLIF(current_setting('app.ctx_job_id', true), '');
    v_ticket_id TEXT := NULLIF(current_setting('app.ctx_ticket_id', true), '');
    v_exp_text TEXT := NULLIF(current_setting('app.ctx_exp', true), '');
    v_sig TEXT := NULLIF(current_setting('app.ctx_sig', true), '');
    v_now BIGINT := extract(epoch FROM NOW())::bigint;
    v_exp BIGINT;
    v_secret BYTEA;
    v_payload TEXT;
BEGIN
    IF v_kind IS NULL OR v_key_id IS NULL OR v_tenant_id IS NULL OR v_exp_text IS NULL OR v_sig IS NULL THEN
        RETURN NULL;
    END IF;

    v_exp := v_exp_text::bigint;
    IF v_exp < v_now OR v_exp > v_now + 120 THEN RETURN NULL; END IF;

    SELECT secret_bytes INTO v_secret FROM security.internal_secrets WHERE key_id = v_key_id AND is_active = TRUE;
    IF v_secret IS NULL THEN RETURN NULL; END IF;

    IF v_kind = 'user' THEN
        IF v_user_id IS NULL THEN RETURN NULL; END IF;
        v_payload := 'v1|user|' || v_user_id || '|' || v_tenant_id || '|' || v_exp_text;
    ELSIF v_kind = 'worker' THEN
        IF v_job_id IS NULL THEN RETURN NULL; END IF;
        v_payload := 'v1|worker|' || v_tenant_id || '|' || v_job_id || '|' || v_exp_text;
    ELSIF v_kind = 'support' THEN
        IF v_ticket_id IS NULL OR v_ticket_id !~ '^[A-Za-z0-9_-]{1,64}$' THEN RETURN NULL; END IF;
        v_payload := 'v1|support|' || v_tenant_id || '|' || v_ticket_id || '|' || v_exp_text;
    ELSE
        RETURN NULL;
    END IF;

    IF v_sig IS DISTINCT FROM encode(extensions.hmac(convert_to(v_payload, 'UTF8'), v_secret, 'sha256'), 'hex') THEN
        RETURN NULL;
    END IF;

    RETURN v_tenant_id::uuid;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END; $$;

CREATE OR REPLACE FUNCTION security.verified_user_id()
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, security, extensions, pg_temp AS $$
DECLARE
    v_kind TEXT := NULLIF(current_setting('app.ctx_kind', true), '');
    v_user_id TEXT := NULLIF(current_setting('app.ctx_user_id', true), '');
BEGIN
    IF v_kind IS DISTINCT FROM 'user' OR v_user_id IS NULL THEN RETURN NULL; END IF;
    IF security.verified_tenant_id() IS NULL THEN RETURN NULL; END IF;
    RETURN v_user_id::uuid;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END; $$;

-- 6B. Context Setters
CREATE OR REPLACE FUNCTION security.begin_context(
    p_key_id TEXT, p_user_id UUID, p_tenant_id UUID, p_exp BIGINT, p_sig TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_now BIGINT := extract(epoch FROM NOW())::bigint;
    v_secret BYTEA; v_payload TEXT;
BEGIN
    IF p_key_id IS NULL OR p_user_id IS NULL OR p_tenant_id IS NULL OR p_exp IS NULL OR p_sig IS NULL THEN
        RAISE EXCEPTION 'Context parameters cannot be NULL';
    END IF;
    IF p_exp < v_now OR p_exp > v_now + 120 THEN
        RAISE EXCEPTION 'Context signature expired or TTL exceeds 120s';
    END IF;

    SELECT secret_bytes INTO v_secret FROM security.internal_secrets WHERE key_id = p_key_id AND is_active = TRUE;
    IF v_secret IS NULL THEN RAISE EXCEPTION 'Unknown or inactive signing key'; END IF;

    v_payload := 'v1|user|' || p_user_id::text || '|' || p_tenant_id::text || '|' || p_exp::text;
    IF p_sig IS DISTINCT FROM encode(extensions.hmac(convert_to(v_payload, 'UTF8'), v_secret, 'sha256'), 'hex') THEN
        RAISE EXCEPTION 'Invalid user context signature';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM platform.tenant_memberships m
        JOIN platform.users u ON u.id = m.user_id
        JOIN platform.tenants t ON t.id = m.tenant_id
        WHERE m.user_id = p_user_id AND m.tenant_id = p_tenant_id
          AND u.status = 'active' AND t.status = 'active'
          AND m.status = 'active' AND m.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'User, tenant, or membership is not active';
    END IF;

    PERFORM set_config('app.ctx_kind', 'user', true);
    PERFORM set_config('app.ctx_key_id', p_key_id, true);
    PERFORM set_config('app.ctx_user_id', p_user_id::text, true);
    PERFORM set_config('app.ctx_tenant_id', p_tenant_id::text, true);
    PERFORM set_config('app.ctx_job_id', '', true);
    PERFORM set_config('app.ctx_ticket_id', '', true);
    PERFORM set_config('app.ctx_exp', p_exp::text, true);
    PERFORM set_config('app.ctx_sig', p_sig, true);
END; $$;

CREATE OR REPLACE FUNCTION security.begin_worker_context(
    p_key_id TEXT, p_tenant_id UUID, p_job_id UUID, p_exp BIGINT, p_sig TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_now BIGINT := extract(epoch FROM NOW())::bigint;
    v_secret BYTEA; v_payload TEXT;
BEGIN
    IF p_key_id IS NULL OR p_tenant_id IS NULL OR p_job_id IS NULL OR p_exp IS NULL OR p_sig IS NULL THEN
        RAISE EXCEPTION 'Worker context parameters cannot be NULL';
    END IF;
    IF p_exp < v_now OR p_exp > v_now + 120 THEN
        RAISE EXCEPTION 'Worker context signature expired or TTL exceeds 120s';
    END IF;

    SELECT secret_bytes INTO v_secret FROM security.internal_secrets WHERE key_id = p_key_id AND is_active = TRUE;
    IF v_secret IS NULL THEN RAISE EXCEPTION 'Unknown or inactive signing key'; END IF;

    v_payload := 'v1|worker|' || p_tenant_id::text || '|' || p_job_id::text || '|' || p_exp::text;
    IF p_sig IS DISTINCT FROM encode(extensions.hmac(convert_to(v_payload, 'UTF8'), v_secret, 'sha256'), 'hex') THEN
        RAISE EXCEPTION 'Invalid worker context signature';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM platform.tenants WHERE id = p_tenant_id AND status = 'active') THEN
        RAISE EXCEPTION 'Tenant is not active';
    END IF;

    PERFORM set_config('app.ctx_kind', 'worker', true);
    PERFORM set_config('app.ctx_key_id', p_key_id, true);
    PERFORM set_config('app.ctx_user_id', '', true);
    PERFORM set_config('app.ctx_tenant_id', p_tenant_id::text, true);
    PERFORM set_config('app.ctx_job_id', p_job_id::text, true);
    PERFORM set_config('app.ctx_ticket_id', '', true);
    PERFORM set_config('app.ctx_exp', p_exp::text, true);
    PERFORM set_config('app.ctx_sig', p_sig, true);
END; $$;

CREATE OR REPLACE FUNCTION security.begin_support_context(
    p_key_id TEXT, p_tenant_id UUID, p_ticket_id TEXT, p_exp BIGINT, p_sig TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_now BIGINT := extract(epoch FROM NOW())::bigint;
    v_secret BYTEA; v_payload TEXT;
BEGIN
    IF p_key_id IS NULL OR p_tenant_id IS NULL OR p_ticket_id IS NULL OR p_exp IS NULL OR p_sig IS NULL THEN
        RAISE EXCEPTION 'Support context parameters cannot be NULL';
    END IF;
    IF p_ticket_id !~ '^[A-Za-z0-9_-]{1,64}$' THEN
        RAISE EXCEPTION 'Invalid ticket_id format';
    END IF;
    IF p_exp < v_now OR p_exp > v_now + 120 THEN
        RAISE EXCEPTION 'Support context signature expired or TTL exceeds 120s';
    END IF;

    SELECT secret_bytes INTO v_secret FROM security.internal_secrets WHERE key_id = p_key_id AND is_active = TRUE;
    IF v_secret IS NULL THEN RAISE EXCEPTION 'Unknown or inactive signing key'; END IF;

    v_payload := 'v1|support|' || p_tenant_id::text || '|' || p_ticket_id || '|' || p_exp::text;
    IF p_sig IS DISTINCT FROM encode(extensions.hmac(convert_to(v_payload, 'UTF8'), v_secret, 'sha256'), 'hex') THEN
        RAISE EXCEPTION 'Invalid support context signature';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM platform.tenants WHERE id = p_tenant_id AND status = 'active') THEN
        RAISE EXCEPTION 'Tenant is not active';
    END IF;

    PERFORM set_config('app.ctx_kind', 'support', true);
    PERFORM set_config('app.ctx_key_id', p_key_id, true);
    PERFORM set_config('app.ctx_user_id', '', true);
    PERFORM set_config('app.ctx_tenant_id', p_tenant_id::text, true);
    PERFORM set_config('app.ctx_job_id', '', true);
    PERFORM set_config('app.ctx_ticket_id', p_ticket_id, true);
    PERFORM set_config('app.ctx_exp', p_exp::text, true);
    PERFORM set_config('app.ctx_sig', p_sig, true);
END; $$;

-- 6C. Internal Lock, Permission & Dominance Helpers (not granted to any login role)
-- Note: Lock-first serialization requires default READ COMMITTED isolation.
CREATE OR REPLACE FUNCTION security.lock_tenant()
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, pg_temp AS $$
DECLARE v_tid UUID := security.verified_tenant_id();
BEGIN
    IF v_tid IS NULL THEN RAISE EXCEPTION 'Unauthorized: invalid context'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_tid::text, 1));
    RETURN v_tid;
END; $$;

CREATE OR REPLACE FUNCTION security.require_permission(p_code TEXT)
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_uid UUID := security.verified_user_id();
    v_tid UUID := security.verified_tenant_id();
    v_role_id UUID; v_role_name TEXT; v_is_sys BOOLEAN; v_reserved BOOLEAN;
BEGIN
    IF v_uid IS NULL OR v_tid IS NULL THEN RAISE EXCEPTION 'Unauthorized: invalid context'; END IF;

    SELECT is_platform_reserved INTO v_reserved FROM platform.permissions WHERE code = p_code;
    IF v_reserved IS NULL OR v_reserved = TRUE THEN
        RAISE EXCEPTION 'Permission % is invalid or platform-reserved', p_code;
    END IF;

    SELECT m.role_id, r.name, r.is_system_role INTO v_role_id, v_role_name, v_is_sys
    FROM platform.tenant_memberships m
    JOIN platform.users u ON u.id = m.user_id
    JOIN platform.tenants t ON t.id = m.tenant_id
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = v_tid AND m.user_id = v_uid
      AND u.status = 'active' AND t.status = 'active'
      AND m.status = 'active' AND m.revoked_at IS NULL;

    IF v_role_id IS NULL THEN RAISE EXCEPTION 'Unauthorized: inactive user, tenant, or membership'; END IF;
    IF v_is_sys AND v_role_name = 'owner' THEN RETURN; END IF;

    IF NOT EXISTS (
        SELECT 1 FROM platform.role_permissions rp
        JOIN platform.permissions p ON p.id = rp.permission_id
        WHERE rp.tenant_id = v_tid AND rp.role_id = v_role_id AND p.code = p_code
    ) THEN
        RAISE EXCEPTION 'Forbidden: missing permission %', p_code;
    END IF;
END; $$;

CREATE OR REPLACE FUNCTION security.assert_role_dominance(p_target_role_id UUID)
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_uid UUID := security.verified_user_id();
    v_tid UUID := security.verified_tenant_id();
    v_caller_role_id UUID; v_caller_is_owner BOOLEAN; v_target_is_owner BOOLEAN;
BEGIN
    SELECT m.role_id, (r.is_system_role AND r.name = 'owner')
    INTO v_caller_role_id, v_caller_is_owner
    FROM platform.tenant_memberships m
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = v_tid AND m.user_id = v_uid AND m.status = 'active' AND m.revoked_at IS NULL;

    SELECT (r.is_system_role AND r.name = 'owner') INTO v_target_is_owner
    FROM platform.roles r WHERE r.tenant_id = v_tid AND r.id = p_target_role_id;

    IF v_target_is_owner IS NULL THEN RAISE EXCEPTION 'Target role not found in tenant'; END IF;
    IF v_caller_is_owner THEN RETURN; END IF;
    IF v_target_is_owner THEN RAISE EXCEPTION 'Forbidden: only an owner may manage the owner role'; END IF;

    IF EXISTS (
        SELECT rp.permission_id FROM platform.role_permissions rp
        WHERE rp.tenant_id = v_tid AND rp.role_id = p_target_role_id
        EXCEPT
        SELECT cp.permission_id FROM platform.role_permissions cp
        WHERE cp.tenant_id = v_tid AND cp.role_id = v_caller_role_id
    ) THEN
        RAISE EXCEPTION 'Forbidden: target role holds permissions you do not have';
    END IF;
END; $$;

CREATE OR REPLACE FUNCTION security.write_audit_event(
    p_action TEXT, p_resource_type TEXT, p_resource_id TEXT, p_diff_json JSONB DEFAULT '{}'::jsonb
)
RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_id BIGINT;
BEGIN
    IF v_tid IS NULL THEN RAISE EXCEPTION 'Invalid or unsigned context for audit write'; END IF;
    IF v_uid IS NULL AND p_action !~ '^worker\.[a-z_.]+$' THEN
        RAISE EXCEPTION 'Worker audit actions must be prefixed worker.';
    END IF;
    INSERT INTO platform.audit_logs (tenant_id, actor_user_id, action, resource_type, resource_id, diff_json)
    VALUES (v_tid, v_uid, p_action, p_resource_type, p_resource_id, p_diff_json)
    RETURNING id INTO v_id;
    RETURN v_id;
END; $$;

-- 6D. Auth & Token Functions (moduiq_auth only)
CREATE OR REPLACE FUNCTION security.register_user(
    p_email extensions.citext, p_password_hash TEXT, p_full_name TEXT
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
DECLARE v_id UUID;
BEGIN
    INSERT INTO platform.users (email, password_hash, full_name)
    VALUES (p_email, p_password_hash, p_full_name)
    ON CONFLICT (email) DO NOTHING
    RETURNING id INTO v_id;
    RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION security.lookup_user_for_login(p_email extensions.citext)
RETURNS TABLE (id UUID, password_hash TEXT, is_super_admin BOOLEAN, status TEXT, email_verified_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
    SELECT u.id, u.password_hash, u.is_super_admin, u.status, u.email_verified_at
    FROM platform.users u WHERE u.email = p_email AND u.status = 'active';
$$;

CREATE OR REPLACE FUNCTION security.issue_refresh_token(
    p_user_id UUID, p_family_id UUID, p_token_hash TEXT, p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
DECLARE v_id UUID;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM platform.users WHERE id = p_user_id AND status = 'active') THEN
        RAISE EXCEPTION 'Cannot issue token for inactive user';
    END IF;
    INSERT INTO platform.refresh_tokens (user_id, family_id, token_hash, expires_at)
    VALUES (p_user_id, p_family_id, p_token_hash, p_expires_at)
    RETURNING id INTO v_id;
    RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION security.revoke_refresh_family(p_user_id UUID, p_family_id UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
    UPDATE platform.refresh_tokens
    SET revoked_at = COALESCE(revoked_at, NOW())
    WHERE user_id = p_user_id AND family_id = p_family_id;
$$;

CREATE OR REPLACE FUNCTION security.rotate_refresh_token(
    p_old_token_hash TEXT, p_new_token_hash TEXT, p_new_expires_at TIMESTAMPTZ
)
RETURNS TABLE (new_id UUID, user_id UUID, family_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
DECLARE
    v_old RECORD; v_user_status TEXT; v_new_id UUID;
BEGIN
    SELECT rt.id, rt.user_id, rt.family_id, rt.expires_at, rt.revoked_at, rt.replaced_by_id
    INTO v_old FROM platform.refresh_tokens rt WHERE rt.token_hash = p_old_token_hash FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    SELECT status INTO v_user_status FROM platform.users WHERE id = v_old.user_id;
    IF v_user_status <> 'active' THEN
        UPDATE platform.refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE platform.refresh_tokens.user_id = v_old.user_id;
        RETURN;
    END IF;

    IF v_old.revoked_at IS NOT NULL OR v_old.replaced_by_id IS NOT NULL THEN
        IF v_old.replaced_by_id IS NOT NULL AND v_old.revoked_at >= NOW() - INTERVAL '10 seconds' THEN
            RETURN;
        END IF;
        UPDATE platform.refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE platform.refresh_tokens.user_id = v_old.user_id
          AND platform.refresh_tokens.family_id = v_old.family_id;
        RETURN;
    END IF;

    IF v_old.expires_at <= NOW() THEN
        UPDATE platform.refresh_tokens SET revoked_at = NOW() WHERE id = v_old.id;
        RETURN;
    END IF;

    INSERT INTO platform.refresh_tokens (user_id, family_id, token_hash, expires_at)
    VALUES (v_old.user_id, v_old.family_id, p_new_token_hash, p_new_expires_at)
    RETURNING id INTO v_new_id;

    UPDATE platform.refresh_tokens SET revoked_at = NOW(), replaced_by_id = v_new_id WHERE id = v_old.id;
    RETURN QUERY SELECT v_new_id, v_old.user_id, v_old.family_id;
END; $$;

CREATE OR REPLACE FUNCTION security.create_email_verification_token(
    p_user_id UUID, p_token_hash TEXT, p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
    INSERT INTO platform.email_verification_tokens (user_id, token_hash, expires_at)
    VALUES (p_user_id, p_token_hash, p_expires_at) RETURNING id;
$$;

CREATE OR REPLACE FUNCTION security.consume_email_verification(p_token_hash TEXT)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
DECLARE v_user_id UUID;
BEGIN
    UPDATE platform.email_verification_tokens SET used_at = NOW()
    WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > NOW()
    RETURNING user_id INTO v_user_id;
    IF v_user_id IS NULL THEN RETURN NULL; END IF;
    UPDATE platform.users SET email_verified_at = NOW() WHERE id = v_user_id AND email_verified_at IS NULL;
    RETURN v_user_id;
END; $$;

CREATE OR REPLACE FUNCTION security.create_password_reset_token(
    p_user_id UUID, p_token_hash TEXT, p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
    INSERT INTO platform.password_reset_tokens (user_id, token_hash, expires_at)
    VALUES (p_user_id, p_token_hash, p_expires_at) RETURNING id;
$$;

CREATE OR REPLACE FUNCTION security.consume_password_reset(p_token_hash TEXT, p_new_password_hash TEXT)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
DECLARE v_user_id UUID;
BEGIN
    UPDATE platform.password_reset_tokens SET used_at = NOW()
    WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > NOW()
    RETURNING user_id INTO v_user_id;
    IF v_user_id IS NULL THEN RETURN NULL; END IF;

    UPDATE platform.password_reset_tokens SET used_at = NOW()
    WHERE user_id = v_user_id AND used_at IS NULL;

    UPDATE platform.users SET password_hash = p_new_password_hash WHERE id = v_user_id;
    UPDATE platform.refresh_tokens SET revoked_at = NOW() WHERE user_id = v_user_id AND revoked_at IS NULL;
    RETURN v_user_id;
END; $$;

CREATE OR REPLACE FUNCTION security.list_my_memberships(p_user_id UUID)
RETURNS TABLE (tenant_id UUID, tenant_name TEXT, tenant_slug TEXT, role_id UUID, role_name TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
    SELECT t.id, t.name, t.slug::text, r.id, r.name
    FROM platform.tenant_memberships m
    JOIN platform.tenants t ON t.id = m.tenant_id
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.user_id = p_user_id AND m.status = 'active' AND m.revoked_at IS NULL AND t.status = 'active';
$$;

-- 6E. Atomic Onboarding (seeds owner, admin, and member roles)
CREATE OR REPLACE FUNCTION security.onboard_tenant(
    p_owner_user_id UUID, p_tenant_name TEXT, p_tenant_slug extensions.citext, p_blueprint_slug extensions.citext
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, application_engine, extensions, pg_temp AS $$
DECLARE
    v_user RECORD;
    v_tenant_id UUID;
    v_role_id UUID;
    v_admin_role_id UUID;
    v_member_role_id UUID;
    v_module_id UUID;
    v_version_id UUID;
    v_owned_count INT;
BEGIN
    SELECT id, status, email_verified_at INTO v_user
    FROM platform.users WHERE id = p_owner_user_id FOR UPDATE;
    IF NOT FOUND OR v_user.status <> 'active' OR v_user.email_verified_at IS NULL THEN
        RAISE EXCEPTION 'Owner user must exist, be active, and have a verified email';
    END IF;

    IF lower(p_tenant_slug::text) = ANY(ARRAY['admin','api','auth','www','nexora','support','billing']) THEN
        RAISE EXCEPTION 'Reserved tenant slug';
    END IF;

    SELECT COUNT(*) INTO v_owned_count
    FROM platform.tenant_memberships m
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.user_id = p_owner_user_id AND r.name = 'owner' AND m.status = 'active';
    IF v_owned_count >= 5 THEN RAISE EXCEPTION 'Per-user tenant creation limit reached'; END IF;

    SELECT m.id, mv.id INTO v_module_id, v_version_id
    FROM application_engine.modules m
    JOIN application_engine.module_versions mv ON mv.module_id = m.id
    WHERE m.slug = p_blueprint_slug
      AND m.module_type = 'blueprint'
      AND m.visibility = 'public'
      AND mv.is_published = TRUE
      AND mv.deprecated_at IS NULL
    ORDER BY mv.published_at DESC LIMIT 1;
    IF v_module_id IS NULL THEN RAISE EXCEPTION 'Published public blueprint % not found', p_blueprint_slug; END IF;

    INSERT INTO platform.tenants (name, slug) VALUES (p_tenant_name, p_tenant_slug) RETURNING id INTO v_tenant_id;

    INSERT INTO platform.roles (tenant_id, name, is_system_role)
    VALUES (v_tenant_id, 'owner', TRUE) RETURNING id INTO v_role_id;
    INSERT INTO platform.roles (tenant_id, name, is_system_role)
    VALUES (v_tenant_id, 'admin', FALSE) RETURNING id INTO v_admin_role_id;
    INSERT INTO platform.roles (tenant_id, name, is_system_role)
    VALUES (v_tenant_id, 'member', FALSE) RETURNING id INTO v_member_role_id;

    INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
    SELECT v_tenant_id, v_admin_role_id, p.id FROM platform.permissions p
    WHERE p.is_platform_reserved = FALSE
      AND p.code IN ('tenant:read','tenant:update','members:read','members:invite','members:manage','audit:read');
    INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
    SELECT v_tenant_id, v_member_role_id, p.id FROM platform.permissions p
    WHERE p.is_platform_reserved = FALSE AND p.code IN ('tenant:read','members:read');

    INSERT INTO platform.tenant_memberships (tenant_id, user_id, role_id, status)
    VALUES (v_tenant_id, p_owner_user_id, v_role_id, 'active');
    INSERT INTO platform.subscriptions (tenant_id, plan_code)
    VALUES (v_tenant_id, 'starter');
    INSERT INTO application_engine.tenant_installations
        (tenant_id, module_id, module_type, module_version_id, is_primary_blueprint, status)
    VALUES (v_tenant_id, v_module_id, 'blueprint', v_version_id, TRUE, 'active');
    INSERT INTO platform.audit_logs (tenant_id, actor_user_id, action, resource_type, resource_id)
    VALUES (v_tenant_id, p_owner_user_id, 'tenant.onboard', 'tenant', v_tenant_id::text);

    RETURN v_tenant_id;
END; $$;

-- 6F. Email Invitation Flow (lock-first, inviter authority re-check, #variable_conflict use_column)
CREATE OR REPLACE FUNCTION security.create_invitation(
    p_email extensions.citext, p_role_id UUID, p_token_hash TEXT, p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID; v_uid UUID := security.verified_user_id();
    v_limit INT; v_used INT; v_id UUID;
BEGIN
    v_tid := security.lock_tenant();
    PERFORM security.require_permission('members:invite');
    PERFORM security.assert_role_dominance(p_role_id);

    IF p_expires_at IS NULL OR p_expires_at <= NOW() OR p_expires_at > NOW() + INTERVAL '14 days' THEN
        RAISE EXCEPTION 'Invitation expiry must be between now and 14 days';
    END IF;

    IF EXISTS (
        SELECT 1 FROM platform.tenant_memberships m
        JOIN platform.users u ON u.id = m.user_id
        WHERE m.tenant_id = v_tid AND u.email = p_email AND m.status = 'active' AND m.revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'User with this email is already an active member';
    END IF;

    UPDATE platform.tenant_invitations SET revoked_at = NOW()
    WHERE tenant_id = v_tid AND email = p_email
      AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= NOW();

    SELECT seat_limit INTO v_limit FROM platform.subscriptions WHERE tenant_id = v_tid;
    SELECT
        (SELECT COUNT(*) FROM platform.tenant_memberships WHERE tenant_id = v_tid AND status = 'active' AND revoked_at IS NULL) +
        (SELECT COUNT(*) FROM platform.tenant_invitations WHERE tenant_id = v_tid AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW())
    INTO v_used;

    IF v_limit IS NULL OR v_used >= v_limit THEN
        RAISE EXCEPTION 'Subscription seat_limit reached or missing';
    END IF;

    INSERT INTO platform.tenant_invitations (tenant_id, email, role_id, invited_by, token_hash, expires_at)
    VALUES (v_tid, p_email, p_role_id, v_uid, p_token_hash, p_expires_at)
    RETURNING id INTO v_id;

    PERFORM security.write_audit_event('invitation.create', 'invitation', v_id::text, jsonb_build_object('role_id', p_role_id));
    RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION security.revoke_invitation(p_invitation_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE v_tid UUID := security.verified_tenant_id();
BEGIN
    PERFORM security.require_permission('members:invite');
    UPDATE platform.tenant_invitations SET revoked_at = NOW()
    WHERE tenant_id = v_tid AND id = p_invitation_id AND accepted_at IS NULL AND revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active invitation not found'; END IF;
    PERFORM security.write_audit_event('invitation.revoke', 'invitation', p_invitation_id::text);
END; $$;

CREATE OR REPLACE FUNCTION security.list_invitations()
RETURNS TABLE (id UUID, email TEXT, role_id UUID, role_name TEXT, expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
BEGIN
    PERFORM security.require_permission('members:read');
    RETURN QUERY
    SELECT i.id, i.email::text, i.role_id, r.name, i.expires_at, i.created_at
    FROM platform.tenant_invitations i
    JOIN platform.roles r ON r.tenant_id = i.tenant_id AND r.id = i.role_id
    WHERE i.tenant_id = security.verified_tenant_id()
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW();
END; $$;

CREATE OR REPLACE FUNCTION security.accept_invitation(p_token_hash TEXT, p_user_id UUID)
RETURNS TABLE (tenant_id UUID, role_id UUID)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, extensions, pg_temp AS $$
#variable_conflict use_column
DECLARE
    v_inv RECORD; v_user RECORD; v_limit INT; v_active INT;
BEGIN
    SELECT * INTO v_inv FROM platform.tenant_invitations WHERE token_hash = p_token_hash FOR UPDATE;
    IF NOT FOUND OR v_inv.accepted_at IS NOT NULL OR v_inv.revoked_at IS NOT NULL OR v_inv.expires_at <= NOW() THEN
        RAISE EXCEPTION 'Invalid, expired, or already used invitation';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(v_inv.tenant_id::text, 1));

    IF NOT EXISTS (SELECT 1 FROM platform.tenants WHERE id = v_inv.tenant_id AND status = 'active') THEN
        RAISE EXCEPTION 'Tenant is not active';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM platform.tenant_memberships im
        JOIN platform.users iu ON iu.id = im.user_id
        JOIN platform.roles ir ON ir.tenant_id = im.tenant_id AND ir.id = im.role_id
        WHERE im.tenant_id = v_inv.tenant_id AND im.user_id = v_inv.invited_by
          AND im.status = 'active' AND im.revoked_at IS NULL AND iu.status = 'active'
          AND (
              (ir.is_system_role AND ir.name = 'owner')
              OR (
                  NOT EXISTS (
                      SELECT 1 FROM platform.roles tr
                      WHERE tr.tenant_id = v_inv.tenant_id AND tr.id = v_inv.role_id
                        AND tr.is_system_role AND tr.name = 'owner'
                  )
                  AND NOT EXISTS (
                      SELECT rp.permission_id FROM platform.role_permissions rp
                      WHERE rp.tenant_id = v_inv.tenant_id AND rp.role_id = v_inv.role_id
                      EXCEPT
                      SELECT cp.permission_id FROM platform.role_permissions cp
                      WHERE cp.tenant_id = v_inv.tenant_id AND cp.role_id = im.role_id
                  )
              )
          )
    ) THEN
        RAISE EXCEPTION 'Invitation is no longer valid: inviter is inactive or lacks authority for this role';
    END IF;

    SELECT id, email, status INTO v_user FROM platform.users WHERE id = p_user_id FOR UPDATE;
    IF NOT FOUND OR v_user.status <> 'active' OR v_user.email <> v_inv.email THEN
        RAISE EXCEPTION 'User email does not match invitation or account is inactive';
    END IF;

    IF EXISTS (
        SELECT 1 FROM platform.tenant_memberships
        WHERE platform.tenant_memberships.tenant_id = v_inv.tenant_id
          AND platform.tenant_memberships.user_id = p_user_id
          AND status = 'active' AND revoked_at IS NULL
    ) THEN
        RAISE EXCEPTION 'User is already an active member of this tenant';
    END IF;

    SELECT seat_limit INTO v_limit FROM platform.subscriptions WHERE platform.subscriptions.tenant_id = v_inv.tenant_id;
    SELECT COUNT(*) INTO v_active FROM platform.tenant_memberships
    WHERE platform.tenant_memberships.tenant_id = v_inv.tenant_id AND status = 'active' AND revoked_at IS NULL;
    IF v_limit IS NULL OR v_active >= v_limit THEN
        RAISE EXCEPTION 'Subscription seat_limit reached or missing';
    END IF;

    UPDATE platform.users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = p_user_id;

    INSERT INTO platform.tenant_memberships (tenant_id, user_id, role_id, status)
    VALUES (v_inv.tenant_id, p_user_id, v_inv.role_id, 'active')
    ON CONFLICT (tenant_id, user_id) DO UPDATE
        SET role_id = EXCLUDED.role_id, status = 'active', revoked_at = NULL
        WHERE platform.tenant_memberships.status <> 'active';

    UPDATE platform.tenant_invitations SET accepted_at = NOW() WHERE id = v_inv.id;

    INSERT INTO platform.audit_logs (tenant_id, actor_user_id, action, resource_type, resource_id)
    VALUES (v_inv.tenant_id, p_user_id, 'invitation.accept', 'membership', p_user_id::text);

    RETURN QUERY SELECT v_inv.tenant_id, v_inv.role_id;
END; $$;

-- 6G. Guarded Runtime Read & Mutation Functions
CREATE OR REPLACE FUNCTION security.update_own_profile(p_full_name TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE v_uid UUID := security.verified_user_id();
BEGIN
    IF v_uid IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
    UPDATE platform.users SET full_name = p_full_name WHERE id = v_uid;
END; $$;

CREATE OR REPLACE FUNCTION security.list_tenant_members()
RETURNS TABLE (user_id UUID, full_name TEXT, email TEXT, role_name TEXT, status TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
BEGIN
    PERFORM security.require_permission('members:read');
    RETURN QUERY
    SELECT u.id, u.full_name, u.email::text, r.name, m.status
    FROM platform.tenant_memberships m
    JOIN platform.users u ON u.id = m.user_id
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = security.verified_tenant_id();
END; $$;

CREATE OR REPLACE FUNCTION security.list_audit_logs(p_limit INT DEFAULT 50, p_offset INT DEFAULT 0)
RETURNS TABLE (id BIGINT, actor_user_id UUID, action TEXT, resource_type TEXT, resource_id TEXT, diff_json JSONB, created_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
BEGIN
    PERFORM security.require_permission('audit:read');
    RETURN QUERY
    SELECT a.id, a.actor_user_id, a.action, a.resource_type, a.resource_id, a.diff_json, a.created_at
    FROM platform.audit_logs a
    WHERE a.tenant_id = security.verified_tenant_id()
    ORDER BY a.created_at DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0);
END; $$;

CREATE OR REPLACE FUNCTION security.update_tenant_settings(p_name TEXT, p_currency CHAR(3), p_timezone TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE v_tid UUID := security.verified_tenant_id();
BEGIN
    PERFORM security.require_permission('tenant:update');
    IF p_currency !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Invalid ISO-4217 currency code'; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = p_timezone) THEN
        RAISE EXCEPTION 'Invalid IANA timezone';
    END IF;
    UPDATE platform.tenants SET name = p_name, default_currency = p_currency, timezone = p_timezone WHERE id = v_tid;
    PERFORM security.write_audit_event('tenant.update', 'tenant', v_tid::text,
        jsonb_build_object('name', p_name, 'currency', p_currency, 'timezone', p_timezone));
END; $$;

CREATE OR REPLACE FUNCTION security.create_role(p_name TEXT)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE v_tid UUID := security.verified_tenant_id(); v_id UUID;
BEGIN
    PERFORM security.require_permission('roles:manage');
    IF lower(trim(p_name)) = 'owner' THEN RAISE EXCEPTION 'Cannot create another owner role'; END IF;
    INSERT INTO platform.roles (tenant_id, name, is_system_role) VALUES (v_tid, trim(p_name), FALSE) RETURNING id INTO v_id;
    PERFORM security.write_audit_event('role.create', 'role', v_id::text, jsonb_build_object('name', trim(p_name)));
    RETURN v_id;
END; $$;

CREATE OR REPLACE FUNCTION security.set_role_permissions(p_role_id UUID, p_permission_codes TEXT[])
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID; v_is_sys BOOLEAN; v_name TEXT; v_code TEXT;
BEGIN
    v_tid := security.lock_tenant();
    PERFORM security.require_permission('roles:manage');
    SELECT is_system_role, name INTO v_is_sys, v_name
    FROM platform.roles WHERE tenant_id = v_tid AND id = p_role_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Role not found'; END IF;
    IF v_is_sys AND v_name = 'owner' THEN RAISE EXCEPTION 'Owner system role is immutable'; END IF;
    PERFORM security.assert_role_dominance(p_role_id);

    FOREACH v_code IN ARRAY p_permission_codes LOOP
        PERFORM security.require_permission(v_code);
    END LOOP;

    DELETE FROM platform.role_permissions WHERE tenant_id = v_tid AND role_id = p_role_id;
    INSERT INTO platform.role_permissions (tenant_id, role_id, permission_id)
    SELECT v_tid, p_role_id, p.id FROM platform.permissions p
    WHERE p.code = ANY(p_permission_codes) AND p.is_platform_reserved = FALSE;

    PERFORM security.write_audit_event('role.permissions.set', 'role', p_role_id::text,
        jsonb_build_object('codes', p_permission_codes));
END; $$;

CREATE OR REPLACE FUNCTION security.set_member_role(p_user_id UUID, p_new_role_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID; v_uid UUID := security.verified_user_id();
    v_old_role_id UUID; v_old_is_owner BOOLEAN; v_owners_left INT;
BEGIN
    v_tid := security.lock_tenant();
    PERFORM security.require_permission('members:manage');
    IF p_user_id = v_uid THEN RAISE EXCEPTION 'Forbidden: cannot change your own role'; END IF;
    PERFORM security.assert_role_dominance(p_new_role_id);

    SELECT m.role_id, (r.is_system_role AND r.name = 'owner') INTO v_old_role_id, v_old_is_owner
    FROM platform.tenant_memberships m
    JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = v_tid AND m.user_id = p_user_id AND m.status = 'active' AND m.revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active membership not found'; END IF;

    PERFORM security.assert_role_dominance(v_old_role_id);

    IF v_old_is_owner THEN
        SELECT COUNT(*) INTO v_owners_left
        FROM platform.tenant_memberships m JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
        WHERE m.tenant_id = v_tid AND r.is_system_role AND r.name = 'owner' AND m.status = 'active' AND m.revoked_at IS NULL;
        IF v_owners_left <= 1 THEN RAISE EXCEPTION 'Cannot demote the last active owner'; END IF;
    END IF;

    UPDATE platform.tenant_memberships SET role_id = p_new_role_id WHERE tenant_id = v_tid AND user_id = p_user_id;
    PERFORM security.write_audit_event('member.role.set', 'membership', p_user_id::text,
        jsonb_build_object('old_role_id', v_old_role_id, 'new_role_id', p_new_role_id));
END; $$;

CREATE OR REPLACE FUNCTION security.revoke_member(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, security, extensions, pg_temp AS $$
DECLARE
    v_tid UUID; v_old_role_id UUID; v_target_is_owner BOOLEAN; v_owners_left INT;
BEGIN
    v_tid := security.lock_tenant();
    PERFORM security.require_permission('members:manage');

    SELECT m.role_id, (r.is_system_role AND r.name = 'owner') INTO v_old_role_id, v_target_is_owner
    FROM platform.tenant_memberships m JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = v_tid AND m.user_id = p_user_id AND m.status = 'active' AND m.revoked_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Active membership not found'; END IF;

    PERFORM security.assert_role_dominance(v_old_role_id);

    IF v_target_is_owner THEN
        SELECT COUNT(*) INTO v_owners_left
        FROM platform.tenant_memberships m JOIN platform.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
        WHERE m.tenant_id = v_tid AND r.is_system_role AND r.name = 'owner' AND m.status = 'active' AND m.revoked_at IS NULL;
        IF v_owners_left <= 1 THEN RAISE EXCEPTION 'Cannot remove the last active owner'; END IF;
    END IF;

    UPDATE platform.tenant_memberships SET status = 'revoked', revoked_at = NOW()
    WHERE tenant_id = v_tid AND user_id = p_user_id;
    PERFORM security.write_audit_event('member.revoke', 'membership', p_user_id::text);
END; $$;

SET ROLE moduiq_migrator;

-- 7. Function EXECUTE Grants (write_audit_event is worker-only)
GRANT USAGE ON SCHEMA security TO moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.verified_tenant_id() TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT EXECUTE ON FUNCTION security.verified_user_id() TO moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.register_user(extensions.citext, text, text) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.lookup_user_for_login(extensions.citext) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.issue_refresh_token(uuid, uuid, text, timestamptz) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.revoke_refresh_family(uuid, uuid) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.rotate_refresh_token(text, text, timestamptz) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.create_email_verification_token(uuid, text, timestamptz) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.consume_email_verification(text) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.create_password_reset_token(uuid, text, timestamptz) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.consume_password_reset(text, text) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.list_my_memberships(uuid) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.onboard_tenant(uuid, text, extensions.citext, extensions.citext) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.accept_invitation(text, uuid) TO moduiq_auth;

GRANT EXECUTE ON FUNCTION security.begin_context(text, uuid, uuid, bigint, text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.begin_worker_context(text, uuid, uuid, bigint, text) TO moduiq_worker;
GRANT EXECUTE ON FUNCTION security.begin_support_context(text, uuid, text, bigint, text) TO moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.update_own_profile(text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.list_tenant_members() TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.list_invitations() TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.list_audit_logs(int, int) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.update_tenant_settings(text, char, text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.create_role(text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.set_role_permissions(uuid, text[]) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.create_invitation(extensions.citext, uuid, text, timestamptz) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.revoke_invitation(uuid) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.set_member_role(uuid, uuid) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.revoke_member(uuid) TO moduiq_runtime;

GRANT EXECUTE ON FUNCTION security.write_audit_event(text, text, text, jsonb) TO moduiq_worker;

-- 8. FORCE RLS
-- Note: platform.tenant_invitations has tenant_verified_select RLS for defense-in-depth,
-- but intentionally NO table SELECT grant to any login role so token_hash is never exposed.
DO $$
DECLARE tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'platform.subscriptions', 'platform.usage_events', 'platform.roles',
        'platform.role_permissions', 'platform.tenant_memberships', 'platform.tenant_invitations'
    ] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY;', tbl);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY;', tbl);
        EXECUTE format($p$
            CREATE POLICY migrator_all ON %s FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
            CREATE POLICY tenant_verified_select ON %s
                FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
                USING (tenant_id = (SELECT security.verified_tenant_id()));
        $p$, tbl, tbl);
    END LOOP;
END $$;

CREATE POLICY usage_insert_worker ON platform.usage_events
    FOR INSERT TO moduiq_worker
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE platform.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON platform.tenants FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY tenant_self_select ON platform.tenants
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (id = (SELECT security.verified_tenant_id()));

ALTER TABLE platform.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.users FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON platform.users FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY user_self_read ON platform.users FOR SELECT TO moduiq_runtime
    USING (id = (SELECT security.verified_user_id()));

ALTER TABLE platform.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform.audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY migrator_all ON platform.audit_logs FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
CREATE POLICY audit_select_readonly ON platform.audit_logs FOR SELECT TO moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

-- 9. Table/Column Grants (usage_events INSERT is worker-only)
GRANT USAGE ON SCHEMA platform TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT (id, email, full_name, email_verified_at, status, created_at, updated_at) ON platform.users TO moduiq_runtime;
GRANT SELECT (id, name, slug, default_currency, timezone, status, created_at, updated_at)
    ON platform.tenants TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT ON platform.subscriptions, platform.permissions, platform.roles, platform.role_permissions,
    platform.tenant_memberships, platform.usage_events TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT SELECT ON platform.audit_logs TO moduiq_readonly;
GRANT INSERT ON platform.usage_events TO moduiq_worker;
GRANT USAGE, SELECT ON SEQUENCE platform.usage_events_id_seq TO moduiq_worker;
