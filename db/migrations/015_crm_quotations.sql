-- ModuIQ — Quotations & Payment Tracking (AED/VAT & India GST ready)
-- Run as neondb_owner with -v ON_ERROR_STOP=1 after 000–014.
-- Enforces FORCE RLS, column-level grants, soft-delete (NO DELETE for moduiq_runtime).

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS crm.quotations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    lead_id UUID REFERENCES crm.leads(id) ON DELETE SET NULL,
    quote_number TEXT NOT NULL CHECK (char_length(trim(quote_number)) BETWEEN 2 AND 40),
    customer_name TEXT NOT NULL CHECK (char_length(trim(customer_name)) BETWEEN 1 AND 160),
    currency TEXT NOT NULL DEFAULT 'AED' CHECK (currency IN ('AED', 'INR', 'USD', 'SAR')),
    tax_label TEXT NOT NULL DEFAULT 'UAE VAT 5%' CHECK (char_length(tax_label) <= 40),
    tax_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (tax_rate_pct >= 0 AND tax_rate_pct <= 50),
    subtotal NUMERIC(19,2) NOT NULL DEFAULT 0.00 CHECK (subtotal >= 0),
    tax_amount NUMERIC(19,2) NOT NULL DEFAULT 0.00 CHECK (tax_amount >= 0),
    total_amount NUMERIC(19,2) NOT NULL DEFAULT 0.00 CHECK (total_amount >= 0),
    line_items JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(line_items) = 'array'),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'cancelled')),
    valid_until DATE,
    payment_reference TEXT CHECK (payment_reference IS NULL OR char_length(payment_reference) <= 120),
    paid_at TIMESTAMPTZ,
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
    created_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ,
    deleted_by UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    delete_reason TEXT CHECK (delete_reason IS NULL OR char_length(delete_reason) <= 300)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quotations_tenant_quote_no
    ON crm.quotations (tenant_id, quote_number)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_quotations_tenant_active
    ON crm.quotations (tenant_id, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_quotations_updated_at ON crm.quotations;
CREATE TRIGGER trg_crm_quotations_updated_at
    BEFORE UPDATE ON crm.quotations
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.quotations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.quotations;
CREATE POLICY migrator_all ON crm.quotations
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS quotations_runtime_select ON crm.quotations;
CREATE POLICY quotations_runtime_select ON crm.quotations
    FOR SELECT TO moduiq_runtime, moduiq_worker, moduiq_readonly
    USING (tenant_id = (SELECT security.verified_tenant_id()));

DROP POLICY IF EXISTS quotations_runtime_insert ON crm.quotations;
CREATE POLICY quotations_runtime_insert ON crm.quotations
    FOR INSERT TO moduiq_runtime
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

DROP POLICY IF EXISTS quotations_runtime_update ON crm.quotations;
CREATE POLICY quotations_runtime_update ON crm.quotations
    FOR UPDATE TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.quotations FROM PUBLIC, moduiq_auth;
GRANT SELECT (
    id, tenant_id, lead_id, quote_number, customer_name, currency,
    tax_label, tax_rate_pct, subtotal, tax_amount, total_amount,
    line_items, status, valid_until, payment_reference, paid_at, notes,
    created_by, created_at, updated_at, deleted_at, deleted_by, delete_reason
) ON crm.quotations TO moduiq_runtime, moduiq_worker, moduiq_readonly;
GRANT INSERT (
    tenant_id, lead_id, quote_number, customer_name, currency,
    tax_label, tax_rate_pct, subtotal, tax_amount, total_amount,
    line_items, status, valid_until, payment_reference, paid_at, notes, created_by
) ON crm.quotations TO moduiq_runtime;
GRANT UPDATE (
    status, payment_reference, paid_at, notes, valid_until,
    updated_at, deleted_at, deleted_by, delete_reason
) ON crm.quotations TO moduiq_runtime;

RESET ROLE;
