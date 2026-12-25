-- ModuIQ — Migration 024: Stockroom Fulfillment & Fleet Dispatch (v2.8 compatible)
-- Connects Deal "Won" -> Stockroom Pick Path -> Fleet Delivery Tracking.
-- Enforces FORCE ROW LEVEL SECURITY and least-privilege grants.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS crm.fulfillment_orders (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    lead_id         UUID,
    order_number    TEXT NOT NULL CHECK (char_length(trim(order_number)) BETWEEN 2 AND 40),
    customer_name   TEXT NOT NULL CHECK (char_length(trim(customer_name)) BETWEEN 1 AND 160),
    warehouse_zone  TEXT NOT NULL DEFAULT 'Fast-Pick A',
    shelf_bin       TEXT NOT NULL DEFAULT 'A-04',
    items_count     INT NOT NULL DEFAULT 1 CHECK (items_count >= 1),
    order_value_aed NUMERIC(19, 2) NOT NULL DEFAULT 0.00 CHECK (order_value_aed >= 0),
    status          TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'picking', 'packed', 'dispatched', 'delivered')),
    tracking_code   TEXT NOT NULL DEFAULT '',
    vehicle_code    TEXT,
    driver_name     TEXT,
    route_name      TEXT,
    eta_minutes     INT CHECK (eta_minutes IS NULL OR eta_minutes >= 0),
    speed_kmh       INT CHECK (speed_kmh IS NULL OR speed_kmh >= 0),
    created_by      UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ,
    CONSTRAINT fk_fulfillment_tenant_lead
        FOREIGN KEY (tenant_id, lead_id)
        REFERENCES crm.leads (tenant_id, id)
        ON DELETE SET NULL (lead_id),
    CONSTRAINT uq_fulfillment_order_number UNIQUE (tenant_id, order_number),
    CONSTRAINT uq_fulfillment_tracking_code UNIQUE (tenant_id, tracking_code)
);

CREATE INDEX IF NOT EXISTS idx_crm_fulfillment_tenant_status
    ON crm.fulfillment_orders (tenant_id, status, created_at DESC)
    WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS trg_crm_fulfillment_updated_at ON crm.fulfillment_orders;
CREATE TRIGGER trg_crm_fulfillment_updated_at
    BEFORE UPDATE ON crm.fulfillment_orders
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.fulfillment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.fulfillment_orders FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.fulfillment_orders;
CREATE POLICY migrator_all ON crm.fulfillment_orders
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS fulfillment_runtime_tenant ON crm.fulfillment_orders;
CREATE POLICY fulfillment_runtime_tenant ON crm.fulfillment_orders
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.fulfillment_orders FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE ON crm.fulfillment_orders TO moduiq_runtime;

RESET ROLE;
