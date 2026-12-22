-- Nexora OS Phase 1A v2.8 — Platform Core Schema
SET ROLE moduiq_migrator;
SET search_path = platform, application_engine, extensions, pg_catalog;

CREATE TABLE platform.tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
    slug extensions.citext NOT NULL UNIQUE CHECK (slug::text ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
    default_currency CHAR(3) NOT NULL DEFAULT 'AED',
    timezone TEXT NOT NULL DEFAULT 'Asia/Dubai',
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'archived')),
    db_route_secret_ref TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE platform.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email extensions.citext NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
    email_verified_at TIMESTAMPTZ,
    is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'locked', 'disabled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE platform.subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL UNIQUE REFERENCES platform.tenants(id) ON DELETE CASCADE,
    plan_code TEXT NOT NULL DEFAULT 'starter'
        CHECK (plan_code IN ('starter', 'growth', 'enterprise')),
    seat_limit INT NOT NULL DEFAULT 5 CHECK (seat_limit >= 1),
    ai_token_quota BIGINT NOT NULL DEFAULT 500000 CHECK (ai_token_quota >= 0),
    workflow_exec_quota INT NOT NULL DEFAULT 1000 CHECK (workflow_exec_quota >= 0),
    monthly_price_amount NUMERIC(19, 4) NOT NULL DEFAULT 0.0000 CHECK (monthly_price_amount >= 0),
    currency CHAR(3) NOT NULL DEFAULT 'AED',
    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
    current_period_end TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE platform.usage_events (
    id BIGSERIAL PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    source_event_id TEXT,
    metric TEXT NOT NULL
        CHECK (metric IN ('ai_tokens', 'workflow_executions', 'storage_bytes', 'active_users')),
    quantity BIGINT NOT NULL CHECK (quantity >= 0),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, idempotency_key)
);

-- Tenants are soft-archived (status = 'archived'), never hard-deleted, preserving audit linkage
CREATE TABLE platform.audit_logs (
    id BIGSERIAL PRIMARY KEY,
    tenant_id UUID REFERENCES platform.tenants(id) ON DELETE RESTRICT,
    actor_user_id UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    diff_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address INET,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_tenant_created ON platform.audit_logs (tenant_id, created_at DESC);
CREATE INDEX idx_audit_actor_created ON platform.audit_logs (actor_user_id, created_at DESC);
