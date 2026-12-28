-- ModuIQ — Migration 028: Payments Revenue Hub (1-Click Redirect Connect & Payment Links)
-- Supports Stripe, Tabby (UAE BNPL), Cashfree, Razorpay, PayTabs, and Telr.
-- Enforces FORCE ROW LEVEL SECURITY and least-privilege grants.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS crm.payment_gateways (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    provider           TEXT NOT NULL CHECK (provider IN ('stripe', 'tabby', 'cashfree', 'razorpay', 'paytabs', 'telr')),
    display_name       TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
    status             TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'pending', 'disconnected')),
    account_id         TEXT CHECK (account_id IS NULL OR char_length(account_id) <= 120),
    mode               TEXT NOT NULL DEFAULT 'live' CHECK (mode IN ('test', 'live')),
    secret_key_enc     TEXT,
    webhook_secret_enc TEXT,
    connected_at       TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_crm_payment_gateway UNIQUE (tenant_id, provider)
);

CREATE TABLE IF NOT EXISTS crm.payment_links (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    gateway_id    UUID REFERENCES crm.payment_gateways(id) ON DELETE SET NULL,
    lead_id       UUID,
    quotation_id  UUID,
    provider      TEXT NOT NULL CHECK (provider IN ('stripe', 'tabby', 'cashfree', 'razorpay', 'paytabs', 'telr')),
    title         TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 160),
    customer_name TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 160),
    currency      TEXT NOT NULL DEFAULT 'AED' CHECK (currency IN ('AED', 'INR', 'USD', 'EUR', 'SAR')),
    amount        NUMERIC(19, 2) NOT NULL CHECK (amount > 0),
    status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled')),
    checkout_url  TEXT NOT NULL,
    external_ref  TEXT,
    paid_at       TIMESTAMPTZ,
    created_by    UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at    TIMESTAMPTZ,
    CONSTRAINT fk_payment_links_lead FOREIGN KEY (tenant_id, lead_id) REFERENCES crm.leads(tenant_id, id) ON DELETE SET NULL (lead_id)
);

CREATE INDEX IF NOT EXISTS idx_crm_payment_links_tenant
    ON crm.payment_links (tenant_id, status, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_payment_gateways_updated_at ON crm.payment_gateways;
CREATE TRIGGER trg_crm_payment_gateways_updated_at
    BEFORE UPDATE ON crm.payment_gateways
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

DROP TRIGGER IF EXISTS trg_crm_payment_links_updated_at ON crm.payment_links;
CREATE TRIGGER trg_crm_payment_links_updated_at
    BEFORE UPDATE ON crm.payment_links
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.payment_gateways ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.payment_gateways FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.payment_gateways;
CREATE POLICY migrator_all ON crm.payment_gateways FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS payment_gateways_runtime_tenant ON crm.payment_gateways;
CREATE POLICY payment_gateways_runtime_tenant ON crm.payment_gateways
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

ALTER TABLE crm.payment_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.payment_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS migrator_all ON crm.payment_links;
CREATE POLICY migrator_all ON crm.payment_links FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS payment_links_runtime_tenant ON crm.payment_links;
CREATE POLICY payment_links_runtime_tenant ON crm.payment_links
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.payment_gateways, crm.payment_links FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.payment_gateways, crm.payment_links TO moduiq_runtime;

RESET ROLE;
