-- Nexora OS Phase 1A v2.8 — RBAC, Memberships & Email Invitations
SET ROLE moduiq_migrator;
SET search_path = platform, application_engine, extensions, pg_catalog;

CREATE TABLE platform.permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    is_platform_reserved BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE platform.roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 60),
    is_system_role BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, name),
    CONSTRAINT uq_roles_tenant_id UNIQUE (tenant_id, id)
);

CREATE TABLE platform.role_permissions (
    tenant_id UUID NOT NULL,
    role_id UUID NOT NULL,
    permission_id UUID NOT NULL REFERENCES platform.permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (tenant_id, role_id, permission_id),
    CONSTRAINT fk_role_perm_tenant_role
        FOREIGN KEY (tenant_id, role_id)
        REFERENCES platform.roles (tenant_id, id) ON DELETE CASCADE
);

-- Create trigger function in security schema under moduiq_security_definer ownership
SET ROLE moduiq_security_definer;
CREATE OR REPLACE FUNCTION security.enforce_non_reserved_permission()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, platform, pg_temp AS $$
DECLARE v_reserved BOOLEAN;
BEGIN
    SELECT is_platform_reserved INTO v_reserved
    FROM platform.permissions WHERE id = NEW.permission_id;
    IF v_reserved THEN
        RAISE EXCEPTION 'Platform-reserved permission cannot be assigned to a tenant role';
    END IF;
    RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION security.enforce_non_reserved_permission() FROM PUBLIC;
SET ROLE moduiq_migrator;

CREATE TRIGGER trg_block_reserved_tenant_perm
    BEFORE INSERT OR UPDATE ON platform.role_permissions
    FOR EACH ROW EXECUTE FUNCTION security.enforce_non_reserved_permission();

CREATE TABLE platform.tenant_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES platform.users(id) ON DELETE CASCADE,
    role_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'revoked')),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, user_id),
    CONSTRAINT fk_membership_tenant_role
        FOREIGN KEY (tenant_id, role_id)
        REFERENCES platform.roles (tenant_id, id)
);

CREATE TABLE platform.tenant_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    email extensions.citext NOT NULL,
    role_id UUID NOT NULL,
    invited_by UUID NOT NULL REFERENCES platform.users(id),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_invite_tenant_role
        FOREIGN KEY (tenant_id, role_id)
        REFERENCES platform.roles (tenant_id, id)
);

CREATE UNIQUE INDEX uq_active_tenant_invite
    ON platform.tenant_invitations (tenant_id, email)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;
