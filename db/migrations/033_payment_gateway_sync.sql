-- ModuIQ — Migration 033: Real Payment Gateway Token Vault & Synced Transactions
-- Adds AES-256-GCM encrypted credentials, live balance fields, and crm.payment_transactions
-- (FORCE RLS, tenant-isolated).

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

ALTER TABLE crm.payment_gateways
    ADD COLUMN IF NOT EXISTS access_token_enc  TEXT,
    ADD COLUMN IF NOT EXISTS balance_available NUMERIC(19, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS balance_pending   NUMERIC(19, 2) NOT NULL DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS balance_currency  TEXT NOT NULL DEFAULT 'AED',
    ADD COLUMN IF NOT EXISTS last_synced_at    TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS crm.payment_transactions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    provider            TEXT NOT NULL
        CHECK (provider IN ('stripe', 'tabby', 'cashfree', 'razorpay', 'paytabs', 'telr')),
    external_id         TEXT NOT NULL,
    customer_name       TEXT NOT NULL DEFAULT '',
    customer_email      TEXT NOT NULL DEFAULT '',
    currency            TEXT NOT NULL DEFAULT 'AED',
    amount              NUMERIC(19, 2) NOT NULL DEFAULT 0.00,
    status              TEXT NOT NULL DEFAULT 'succeeded',
    method              TEXT NOT NULL DEFAULT 'card',
    created_at_provider TIMESTAMPTZ,
    synced_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, provider, external_id)
);

CREATE INDEX IF NOT EXISTS idx_crm_payment_txns_tenant_time
    ON crm.payment_transactions (tenant_id, synced_at DESC);

ALTER TABLE crm.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.payment_transactions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.payment_transactions;
CREATE POLICY migrator_all ON crm.payment_transactions
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS payment_txns_runtime_tenant ON crm.payment_transactions;
CREATE POLICY payment_txns_runtime_tenant ON crm.payment_transactions
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.payment_transactions FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.payment_transactions TO moduiq_runtime;

RESET ROLE;
