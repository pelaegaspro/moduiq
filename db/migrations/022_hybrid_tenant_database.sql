-- ModuIQ — Migration 022: Hybrid Shared + Dedicated Tenant Database Support (v2.8 compatible)
-- Allows tenants to run on the default Shared DB (db_mode = 'shared')
-- OR connect their own Dedicated PostgreSQL / Neon DB (db_mode = 'dedicated') with AES-256-GCM encrypted URL.

SET ROLE moduiq_migrator;
SET search_path = platform, security, extensions, pg_catalog;

ALTER TABLE platform.tenants
    ADD COLUMN IF NOT EXISTS db_mode TEXT NOT NULL DEFAULT 'shared'
        CHECK (db_mode IN ('shared', 'dedicated')),
    ADD COLUMN IF NOT EXISTS dedicated_db_url_enc TEXT,
    ADD COLUMN IF NOT EXISTS dedicated_db_status TEXT NOT NULL DEFAULT 'none'
        CHECK (dedicated_db_status IN ('none', 'connected', 'error')),
    ADD COLUMN IF NOT EXISTS dedicated_db_updated_at TIMESTAMPTZ;

GRANT SELECT (db_mode, dedicated_db_status, dedicated_db_updated_at)
    ON platform.tenants TO moduiq_runtime;
GRANT UPDATE (db_mode, dedicated_db_url_enc, dedicated_db_status, dedicated_db_updated_at)
    ON platform.tenants TO moduiq_runtime;

RESET ROLE;

SET ROLE moduiq_security_definer;

CREATE OR REPLACE FUNCTION security.get_tenant_dedicated_db()
RETURNS TABLE(db_mode TEXT, dedicated_db_url_enc TEXT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, platform, security, pg_temp AS $$
DECLARE
    v_tid UUID := security.verified_tenant_id();
BEGIN
    IF v_tid IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: invalid context';
    END IF;
    RETURN QUERY
    SELECT t.db_mode, t.dedicated_db_url_enc
    FROM platform.tenants t
    WHERE t.id = v_tid;
END; $$;

REVOKE ALL ON FUNCTION security.get_tenant_dedicated_db() FROM PUBLIC, moduiq_auth;
GRANT EXECUTE ON FUNCTION security.get_tenant_dedicated_db() TO moduiq_runtime;

RESET ROLE;
