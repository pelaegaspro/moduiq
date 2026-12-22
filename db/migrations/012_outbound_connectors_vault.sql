-- ModuIQ Phase D — Outbound MCP Client & Encrypted Per-Tenant Connector Vault
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–011.
-- Enforces FORCE RLS, zero direct secret access for runtime/auth roles, and strict audit logging.

CREATE SCHEMA IF NOT EXISTS integrations AUTHORIZATION moduiq_migrator;

SET ROLE moduiq_migrator;
SET search_path = integrations, security, platform, extensions, pg_catalog;

-- 1. Sanitized connector metadata (RLS-enforced per tenant)
CREATE TABLE IF NOT EXISTS integrations.tenant_connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    provider TEXT NOT NULL
        CHECK (provider IN ('slack', 'notion', 'linear', 'n8n', 'custom_mcp')),
    display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
    endpoint_url TEXT NOT NULL CHECK (char_length(endpoint_url) BETWEEN 8 AND 500 AND endpoint_url ~ '^https://'),
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'paused', 'error')),
    enabled_tools TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    last_tested_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tenant_connections_tenant_id UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_connections_tenant
    ON integrations.tenant_connections (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_tenant_connections_updated_at ON integrations.tenant_connections;
CREATE TRIGGER trg_tenant_connections_updated_at
    BEFORE UPDATE ON integrations.tenant_connections
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

-- 2. Encrypted credential vault (AES-256-GCM ciphertext; NO login role may SELECT directly!)
CREATE TABLE IF NOT EXISTS integrations.connection_secrets (
    connection_id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL,
    key_id TEXT NOT NULL CHECK (char_length(key_id) BETWEEN 1 AND 64),
    nonce_hex TEXT NOT NULL CHECK (char_length(nonce_hex) = 24),
    ciphertext_b64 TEXT NOT NULL CHECK (char_length(ciphertext_b64) BETWEEN 1 AND 8192),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_conn_secrets_tenant_conn
        FOREIGN KEY (tenant_id, connection_id)
        REFERENCES integrations.tenant_connections (tenant_id, id)
        ON DELETE CASCADE
);

ALTER TABLE integrations.tenant_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.tenant_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON integrations.tenant_connections;
CREATE POLICY migrator_all ON integrations.tenant_connections
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS tenant_connections_runtime_all ON integrations.tenant_connections;
CREATE POLICY tenant_connections_runtime_all ON integrations.tenant_connections
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE integrations.connection_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations.connection_secrets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON integrations.connection_secrets;
CREATE POLICY migrator_all ON integrations.connection_secrets
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

-- Strict least-privilege grants
REVOKE ALL ON SCHEMA integrations FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON ALL TABLES IN SCHEMA integrations FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON integrations.connection_secrets FROM moduiq_runtime;

GRANT USAGE ON SCHEMA integrations TO moduiq_runtime, moduiq_security_definer;
GRANT SELECT (
    id, tenant_id, provider, display_name, endpoint_url, status,
    enabled_tools, created_by, last_tested_at, created_at, updated_at
) ON integrations.tenant_connections TO moduiq_runtime;
GRANT INSERT (
    tenant_id, provider, display_name, endpoint_url, status, enabled_tools, created_by
) ON integrations.tenant_connections TO moduiq_runtime;
GRANT UPDATE (
    display_name, endpoint_url, status, enabled_tools, last_tested_at, updated_at
) ON integrations.tenant_connections TO moduiq_runtime;

-- Owner role for vault helpers
GRANT SELECT, DELETE ON integrations.tenant_connections TO moduiq_security_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations.connection_secrets TO moduiq_security_definer;

-- 3. Narrow SECURITY DEFINER helpers (owned by moduiq_security_definer)
SET ROLE moduiq_security_definer;

CREATE OR REPLACE FUNCTION security.upsert_connector_secret(
    p_connection_id UUID,
    p_key_id TEXT,
    p_nonce_hex TEXT,
    p_ciphertext_b64 TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, integrations, security, platform, extensions, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
BEGIN
    IF v_tid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('connectors:manage');

    IF NOT EXISTS (
        SELECT 1 FROM integrations.tenant_connections
        WHERE id = p_connection_id AND tenant_id = v_tid
    ) THEN
        RAISE EXCEPTION 'Connection not found in tenant';
    END IF;

    INSERT INTO integrations.connection_secrets (
        connection_id, tenant_id, key_id, nonce_hex, ciphertext_b64, updated_at
    )
    VALUES (p_connection_id, v_tid, p_key_id, p_nonce_hex, p_ciphertext_b64, NOW())
    ON CONFLICT (connection_id) DO UPDATE SET
        key_id = EXCLUDED.key_id,
        nonce_hex = EXCLUDED.nonce_hex,
        ciphertext_b64 = EXCLUDED.ciphertext_b64,
        updated_at = NOW()
    WHERE integrations.connection_secrets.tenant_id = v_tid;
END; $$;

CREATE OR REPLACE FUNCTION security.list_connections_has_secret()
RETURNS TABLE (connection_id UUID)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, integrations, security, platform, pg_temp AS $$
BEGIN
    PERFORM security.require_permission('connectors:manage');
    RETURN QUERY
    SELECT cs.connection_id
    FROM integrations.connection_secrets cs
    WHERE cs.tenant_id = security.verified_tenant_id();
END; $$;

CREATE OR REPLACE FUNCTION security.delete_connector(p_connection_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, integrations, security, platform, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_provider TEXT;
    v_name TEXT;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('connectors:manage');

    DELETE FROM integrations.tenant_connections
    WHERE id = p_connection_id AND tenant_id = v_tid
    RETURNING provider, display_name INTO v_provider, v_name;

    IF v_name IS NULL THEN
        RETURN FALSE;
    END IF;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, diff_json
    )
    VALUES (
        v_tid, v_uid, 'human', 'connector.delete', 'connector', p_connection_id::text,
        jsonb_build_object('provider', v_provider, 'display_name', v_name)
    );
    RETURN TRUE;
END; $$;

CREATE OR REPLACE FUNCTION security.write_connector_audit(
    p_action TEXT,
    p_resource_id TEXT,
    p_diff_json JSONB DEFAULT '{}'::jsonb
)
RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, security, platform, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
    v_uid UUID := security.verified_user_id();
    v_id BIGINT;
BEGIN
    IF v_tid IS NULL OR v_uid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    PERFORM security.require_permission('connectors:manage');
    IF p_action !~ '^connector\.(create|update|test)$' THEN
        RAISE EXCEPTION 'Forbidden: disallowed connector audit action %', p_action;
    END IF;

    INSERT INTO platform.audit_logs (
        tenant_id, actor_user_id, actor_type, action, resource_type, resource_id, diff_json
    )
    VALUES (v_tid, v_uid, 'human', p_action, 'connector', p_resource_id, COALESCE(p_diff_json, '{}'::jsonb))
    RETURNING id INTO v_id;
    RETURN v_id;
END; $$;

REVOKE ALL ON FUNCTION security.upsert_connector_secret(uuid, text, text, text) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.list_connections_has_secret() FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.delete_connector(uuid) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;
REVOKE ALL ON FUNCTION security.write_connector_audit(text, text, jsonb) FROM PUBLIC, moduiq_auth, moduiq_worker, moduiq_readonly;

GRANT EXECUTE ON FUNCTION security.upsert_connector_secret(uuid, text, text, text) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.list_connections_has_secret() TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.delete_connector(uuid) TO moduiq_runtime;
GRANT EXECUTE ON FUNCTION security.write_connector_audit(text, text, jsonb) TO moduiq_runtime;

RESET ROLE;
