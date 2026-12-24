-- ModuIQ — OAuth 2.1 sign-in for MCP clients
-- Dynamic client registration (public PKCE clients), single-use authorization codes,
-- rotating refresh tokens linked to security.mcp_tokens rows.
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–019.
-- Enforces FORCE RLS, zero raw token storage (SHA-256 hashes only), and the auth_pool vs runtime_pool split.

SET ROLE moduiq_migrator;
SET search_path = security, platform, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS security.oauth_clients (
    client_id TEXT PRIMARY KEY CHECK (char_length(client_id) BETWEEN 16 AND 128),
    client_name TEXT NOT NULL CHECK (char_length(trim(client_name)) BETWEEN 1 AND 120),
    redirect_uris TEXT[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS security.oauth_auth_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code_hash TEXT NOT NULL UNIQUE CHECK (char_length(code_hash) = 64),
    client_id TEXT NOT NULL REFERENCES security.oauth_clients(client_id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES platform.users(id) ON DELETE CASCADE,
    scopes TEXT[] NOT NULL CHECK (cardinality(scopes) >= 1),
    redirect_uri TEXT NOT NULL CHECK (char_length(redirect_uri) <= 512),
    code_challenge TEXT NOT NULL CHECK (char_length(code_challenge) BETWEEN 43 AND 128),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_auth_codes_expires
    ON security.oauth_auth_codes (expires_at);

CREATE TABLE IF NOT EXISTS security.oauth_refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash TEXT NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
    mcp_token_id UUID NOT NULL REFERENCES security.mcp_tokens(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES security.oauth_clients(client_id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES platform.users(id) ON DELETE CASCADE,
    scopes TEXT[] NOT NULL CHECK (cardinality(scopes) >= 1),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_oauth_refresh_tokens_mcp
    ON security.oauth_refresh_tokens (mcp_token_id)
    WHERE revoked_at IS NULL;

ALTER TABLE security.oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.oauth_clients FORCE ROW LEVEL SECURITY;

ALTER TABLE security.oauth_auth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.oauth_auth_codes FORCE ROW LEVEL SECURITY;

ALTER TABLE security.oauth_refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE security.oauth_refresh_tokens FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON security.oauth_clients;
CREATE POLICY migrator_all ON security.oauth_clients
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS migrator_all ON security.oauth_auth_codes;
CREATE POLICY migrator_all ON security.oauth_auth_codes
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS migrator_all ON security.oauth_refresh_tokens;
CREATE POLICY migrator_all ON security.oauth_refresh_tokens
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

-- Zero direct table access for PUBLIC and all application login roles.
REVOKE ALL ON security.oauth_clients
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON security.oauth_auth_codes
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON security.oauth_refresh_tokens
    FROM PUBLIC, moduiq_auth, moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT SELECT, INSERT ON security.oauth_clients TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE (used_at) ON security.oauth_auth_codes TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE (used_at, revoked_at) ON security.oauth_refresh_tokens TO moduiq_security_definer;

-- Token refresh rotates the access token hash in place on the linked mcp_tokens row.
GRANT UPDATE (token_hash, token_prefix, expires_at) ON security.mcp_tokens TO moduiq_security_definer;

SET ROLE moduiq_security_definer;

-- 1. Dynamic client registration (public clients, token_endpoint_auth_method = none)
CREATE OR REPLACE FUNCTION security.register_oauth_client(
    p_client_id TEXT,
    p_client_name TEXT,
    p_redirect_uris TEXT[]
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_uri TEXT;
BEGIN
    IF p_client_id IS NULL OR char_length(p_client_id) NOT BETWEEN 16 AND 128 THEN
        RAISE EXCEPTION 'Invalid OAuth client identifier';
    END IF;
    IF p_client_name IS NULL OR char_length(trim(p_client_name)) NOT BETWEEN 1 AND 120 THEN
        RAISE EXCEPTION 'Invalid OAuth client name';
    END IF;
    IF p_redirect_uris IS NULL OR cardinality(p_redirect_uris) NOT BETWEEN 1 AND 10 THEN
        RAISE EXCEPTION 'Provide between 1 and 10 redirect URIs';
    END IF;
    FOREACH v_uri IN ARRAY p_redirect_uris LOOP
        IF v_uri IS NULL OR char_length(v_uri) > 512 OR position('#' in v_uri) > 0 THEN
            RAISE EXCEPTION 'Invalid redirect URI';
        END IF;
        IF v_uri !~ '^https://' AND v_uri !~ '^http://(localhost|127\.0\.0\.1)(:[0-9]+)?(/|$)' THEN
            RAISE EXCEPTION 'Redirect URI must use https or localhost';
        END IF;
    END LOOP;

    INSERT INTO security.oauth_clients (client_id, client_name, redirect_uris)
    VALUES (p_client_id, left(trim(p_client_name), 120), p_redirect_uris);
END; $$;

CREATE OR REPLACE FUNCTION security.lookup_oauth_client(p_client_id TEXT)
RETURNS TABLE (
    client_id TEXT,
    client_name TEXT,
    redirect_uris TEXT[]
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
    SELECT c.client_id, c.client_name, c.redirect_uris
    FROM security.oauth_clients c
    WHERE c.client_id = p_client_id
    LIMIT 1;
$$;

-- 2. Consent approval (runtime_pool inside with_tenant_tx; requires mcp:manage)
CREATE OR REPLACE FUNCTION security.create_oauth_auth_code(
    p_code_hash TEXT,
    p_client_id TEXT,
    p_scopes TEXT[],
    p_redirect_uri TEXT,
    p_code_challenge TEXT,
    p_ttl_seconds INTEGER DEFAULT 600
)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_allowed TEXT[] := ARRAY[
        'leads:read', 'leads:write',
        'tasks:read', 'tasks:write',
        'modules:read', 'modules:write',
        'marketplace:read'
    ];
    v_scope TEXT;
    v_client_name TEXT;
    v_redirects TEXT[];
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('mcp:manage');

    IF p_scopes IS NULL OR cardinality(p_scopes) = 0 THEN
        RAISE EXCEPTION 'At least one scope is required';
    END IF;
    FOREACH v_scope IN ARRAY p_scopes LOOP
        IF NOT (v_scope = ANY(v_allowed)) THEN
            RAISE EXCEPTION 'Invalid MCP token scope: %', v_scope;
        END IF;
    END LOOP;

    IF p_code_challenge IS NULL OR char_length(p_code_challenge) NOT BETWEEN 43 AND 128 THEN
        RAISE EXCEPTION 'Invalid code challenge';
    END IF;

    SELECT c.client_name, c.redirect_uris
      INTO v_client_name, v_redirects
      FROM security.oauth_clients c
     WHERE c.client_id = p_client_id;
    IF v_client_name IS NULL THEN
        RAISE EXCEPTION 'OAuth client not found';
    END IF;
    IF NOT (p_redirect_uri = ANY(v_redirects)) THEN
        RAISE EXCEPTION 'Redirect URI does not match';
    END IF;

    INSERT INTO security.oauth_auth_codes (
        code_hash, client_id, tenant_id, user_id, scopes, redirect_uri, code_challenge, expires_at
    )
    VALUES (
        p_code_hash, p_client_id, v_tid, v_uid, p_scopes, p_redirect_uri, p_code_challenge,
        NOW() + make_interval(secs => GREATEST(60, LEAST(COALESCE(p_ttl_seconds, 600), 900)))
    );

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid, 'human', 'mcp.oauth.authorize', 'oauth_client', left(p_client_id, 128),
        jsonb_build_object('client_name', v_client_name, 'scopes', p_scopes)
    );

    RETURN v_client_name;
END; $$;

-- 3. Authorization code exchange (auth_pool / moduiq_auth ONLY; anonymous token endpoint)
CREATE OR REPLACE FUNCTION security.exchange_oauth_code(
    p_code_hash TEXT,
    p_client_id TEXT,
    p_redirect_uri TEXT,
    p_challenge TEXT,
    p_access_hash TEXT,
    p_access_prefix TEXT,
    p_refresh_hash TEXT,
    p_access_ttl_seconds INTEGER DEFAULT 3600,
    p_refresh_ttl_days INTEGER DEFAULT 30
)
RETURNS TABLE (
    token_id UUID,
    name TEXT,
    scopes TEXT[],
    tenant_id UUID,
    user_id UUID
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_code RECORD;
    v_client_name TEXT;
    v_token_id UUID;
    v_name TEXT;
BEGIN
    SELECT ac.* INTO v_code
    FROM security.oauth_auth_codes ac
    WHERE ac.code_hash = p_code_hash
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF v_code.used_at IS NOT NULL OR v_code.expires_at <= NOW() THEN
        RETURN;
    END IF;
    IF v_code.client_id <> p_client_id OR v_code.redirect_uri <> p_redirect_uri THEN
        RETURN;
    END IF;
    IF v_code.code_challenge <> p_challenge THEN
        RETURN;
    END IF;

    SELECT c.client_name INTO v_client_name
      FROM security.oauth_clients c
     WHERE c.client_id = v_code.client_id;
    IF v_client_name IS NULL THEN
        RETURN;
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM platform.users u
          JOIN platform.tenants t ON t.id = v_code.tenant_id
          JOIN platform.tenant_memberships m
            ON m.tenant_id = v_code.tenant_id AND m.user_id = v_code.user_id
         WHERE u.id = v_code.user_id
           AND u.status = 'active'
           AND t.status = 'active'
           AND m.status = 'active'
           AND m.revoked_at IS NULL
    ) THEN
        RETURN;
    END IF;

    UPDATE security.oauth_auth_codes SET used_at = NOW() WHERE id = v_code.id;

    v_name := left('OAuth: ' || v_client_name, 80);
    INSERT INTO security.mcp_tokens (
        tenant_id, user_id, name, token_prefix, token_hash, scopes, expires_at
    )
    VALUES (
        v_code.tenant_id, v_code.user_id, v_name, p_access_prefix, p_access_hash, v_code.scopes,
        NOW() + make_interval(secs => GREATEST(60, LEAST(COALESCE(p_access_ttl_seconds, 3600), 86400)))
    )
    RETURNING id INTO v_token_id;

    INSERT INTO security.oauth_refresh_tokens (
        token_hash, mcp_token_id, client_id, tenant_id, user_id, scopes, expires_at
    )
    VALUES (
        p_refresh_hash, v_token_id, v_code.client_id, v_code.tenant_id, v_code.user_id,
        v_code.scopes,
        NOW() + make_interval(days => GREATEST(1, LEAST(COALESCE(p_refresh_ttl_days, 30), 90)))
    );

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, mcp_client_id, action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_code.tenant_id, v_code.user_id, 'human', v_token_id::text,
        'mcp.oauth.token', 'mcp_token', v_token_id::text,
        jsonb_build_object('client_id', v_code.client_id, 'client_name', v_client_name, 'scopes', v_code.scopes)
    );

    RETURN QUERY
    SELECT v_token_id, v_name, v_code.scopes::TEXT[], v_code.tenant_id, v_code.user_id;
END; $$;

-- 4. Rotating refresh tokens (auth_pool / moduiq_auth ONLY)
CREATE OR REPLACE FUNCTION security.rotate_oauth_refresh_token(
    p_refresh_hash TEXT,
    p_client_id TEXT,
    p_new_access_hash TEXT,
    p_new_access_prefix TEXT,
    p_new_refresh_hash TEXT,
    p_access_ttl_seconds INTEGER DEFAULT 3600,
    p_refresh_ttl_days INTEGER DEFAULT 30
)
RETURNS TABLE (
    token_id UUID,
    name TEXT,
    scopes TEXT[],
    tenant_id UUID,
    user_id UUID
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_rt RECORD;
    v_name TEXT;
BEGIN
    SELECT rt.* INTO v_rt
    FROM security.oauth_refresh_tokens rt
    WHERE rt.token_hash = p_refresh_hash
      AND rt.client_id = p_client_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;
    IF v_rt.used_at IS NOT NULL OR v_rt.revoked_at IS NOT NULL OR v_rt.expires_at <= NOW() THEN
        RETURN;
    END IF;
    IF EXISTS (
        SELECT 1 FROM security.mcp_tokens mt
         WHERE mt.id = v_rt.mcp_token_id AND mt.revoked_at IS NOT NULL
    ) THEN
        RETURN;
    END IF;
    IF NOT EXISTS (
        SELECT 1
          FROM platform.users u
          JOIN platform.tenants t ON t.id = v_rt.tenant_id
          JOIN platform.tenant_memberships m
            ON m.tenant_id = v_rt.tenant_id AND m.user_id = v_rt.user_id
         WHERE u.id = v_rt.user_id
           AND u.status = 'active'
           AND t.status = 'active'
           AND m.status = 'active'
           AND m.revoked_at IS NULL
    ) THEN
        RETURN;
    END IF;

    UPDATE security.oauth_refresh_tokens SET used_at = NOW() WHERE id = v_rt.id;

    UPDATE security.mcp_tokens mt
       SET token_hash = p_new_access_hash,
           token_prefix = p_new_access_prefix,
           expires_at = NOW() + make_interval(secs => GREATEST(60, LEAST(COALESCE(p_access_ttl_seconds, 3600), 86400)))
     WHERE mt.id = v_rt.mcp_token_id
     RETURNING mt.name INTO v_name;

    INSERT INTO security.oauth_refresh_tokens (
        token_hash, mcp_token_id, client_id, tenant_id, user_id, scopes, expires_at
    )
    VALUES (
        p_new_refresh_hash, v_rt.mcp_token_id, v_rt.client_id, v_rt.tenant_id, v_rt.user_id,
        v_rt.scopes,
        NOW() + make_interval(days => GREATEST(1, LEAST(COALESCE(p_refresh_ttl_days, 30), 90)))
    );

    RETURN QUERY
    SELECT mt.id, v_name, mt.scopes, v_rt.tenant_id, v_rt.user_id
      FROM security.mcp_tokens mt
     WHERE mt.id = v_rt.mcp_token_id;
END; $$;

-- 5. Token revocation (RFC 7009 best-effort; auth_pool only)
CREATE OR REPLACE FUNCTION security.revoke_oauth_token(p_token_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, extensions, pg_temp AS $$
DECLARE
    v_id UUID;
BEGIN
    SELECT mt.id INTO v_id
      FROM security.mcp_tokens mt
     WHERE mt.token_hash = p_token_hash AND mt.revoked_at IS NULL;
    IF v_id IS NOT NULL THEN
        UPDATE security.mcp_tokens SET revoked_at = NOW() WHERE id = v_id;
        UPDATE security.oauth_refresh_tokens SET revoked_at = NOW()
         WHERE mcp_token_id = v_id AND revoked_at IS NULL;
        RETURN TRUE;
    END IF;

    SELECT rt.mcp_token_id INTO v_id
      FROM security.oauth_refresh_tokens rt
     WHERE rt.token_hash = p_token_hash AND rt.revoked_at IS NULL;
    IF v_id IS NOT NULL THEN
        UPDATE security.oauth_refresh_tokens SET revoked_at = NOW()
         WHERE mcp_token_id = v_id AND revoked_at IS NULL;
        UPDATE security.mcp_tokens SET revoked_at = NOW()
         WHERE id = v_id AND revoked_at IS NULL;
        RETURN TRUE;
    END IF;

    RETURN FALSE;
END; $$;

-- Strict function grants
REVOKE ALL ON FUNCTION security.register_oauth_client(text, text, text[]) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.lookup_oauth_client(text) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.create_oauth_auth_code(text, text, text[], text, text, integer) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.exchange_oauth_code(text, text, text, text, text, text, text, integer, integer) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.rotate_oauth_refresh_token(text, text, text, text, text, integer, integer) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.revoke_oauth_token(text) FROM PUBLIC, moduiq_runtime, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.register_oauth_client(text, text, text[]) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.lookup_oauth_client(text) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.create_oauth_auth_code(text, text, text[], text, text, integer) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.exchange_oauth_code(text, text, text, text, text, text, text, integer, integer) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.rotate_oauth_refresh_token(text, text, text, text, text, integer, integer) TO moduiq_auth;
GRANT EXECUTE ON FUNCTION security.revoke_oauth_token(text) TO moduiq_auth;

RESET ROLE;
