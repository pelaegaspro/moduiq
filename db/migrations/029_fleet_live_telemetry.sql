-- ModuIQ — Migration 029: Fleet Live Telemetry & Public Customer Tracking
-- Adds real GPS coordinates, heading, stops-away countdown, proof-of-delivery note,
-- breadcrumb ping history (crm.fleet_pings), and safe public tracking lookup.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

ALTER TABLE crm.fulfillment_orders
    ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS heading SMALLINT
        CHECK (heading IS NULL OR (heading >= 0 AND heading <= 360)),
    ADD COLUMN IF NOT EXISTS stops_away INT
        CHECK (stops_away IS NULL OR stops_away >= 0),
    ADD COLUMN IF NOT EXISTS public_tracking_token TEXT,
    ADD COLUMN IF NOT EXISTS last_ping_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS proof_of_delivery_note TEXT,
    ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_crm_fulfillment_public_token
    ON crm.fulfillment_orders (public_tracking_token)
    WHERE public_tracking_token IS NOT NULL;

-- Backfill public tracking tokens for existing orders
UPDATE crm.fulfillment_orders
SET public_tracking_token = lower(replace(gen_random_uuid()::text, '-', ''))
WHERE public_tracking_token IS NULL;

-- GPS breadcrumb history table
CREATE TABLE IF NOT EXISTS crm.fleet_pings (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    order_id     UUID NOT NULL REFERENCES crm.fulfillment_orders(id) ON DELETE CASCADE,
    vehicle_code TEXT,
    lat          DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90.0 AND 90.0),
    lng          DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180.0 AND 180.0),
    speed_kmh    INT NOT NULL DEFAULT 0 CHECK (speed_kmh >= 0 AND speed_kmh <= 300),
    heading      SMALLINT CHECK (heading IS NULL OR (heading >= 0 AND heading <= 360)),
    source       TEXT NOT NULL DEFAULT 'gps_webhook'
        CHECK (source IN ('gps_webhook', 'simulator', 'driver_pwa', 'manual')),
    recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_fleet_pings_order_time
    ON crm.fleet_pings (tenant_id, order_id, recorded_at DESC);

ALTER TABLE crm.fleet_pings ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.fleet_pings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.fleet_pings;
CREATE POLICY migrator_all ON crm.fleet_pings
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS fleet_pings_runtime_tenant ON crm.fleet_pings;
CREATE POLICY fleet_pings_runtime_tenant ON crm.fleet_pings
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.fleet_pings FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT ON crm.fleet_pings TO moduiq_runtime;

-- Safe public read-only lookup for customer-facing tracking links (/track/{token}).
-- Exposes NO tenant_id, NO lead_id, NO order value, and NO full customer contact details.
CREATE OR REPLACE FUNCTION security.get_public_tracking_order(p_token TEXT)
RETURNS TABLE (
    order_number           TEXT,
    status                 TEXT,
    vehicle_code           TEXT,
    driver_name            TEXT,
    route_name             TEXT,
    eta_minutes            INT,
    speed_kmh              INT,
    lat                    DOUBLE PRECISION,
    lng                    DOUBLE PRECISION,
    heading                SMALLINT,
    stops_away             INT,
    last_ping_at           TIMESTAMPTZ,
    delivered_at           TIMESTAMPTZ,
    proof_of_delivery_note TEXT,
    created_at             TIMESTAMPTZ,
    updated_at             TIMESTAMPTZ,
    pings                  JSONB
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, crm, pg_temp AS $$
BEGIN
    IF p_token IS NULL OR char_length(trim(p_token)) < 16 THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT
        o.order_number,
        o.status,
        o.vehicle_code,
        o.driver_name,
        o.route_name,
        o.eta_minutes,
        o.speed_kmh,
        o.lat,
        o.lng,
        o.heading,
        o.stops_away,
        o.last_ping_at,
        o.delivered_at,
        o.proof_of_delivery_note,
        o.created_at,
        o.updated_at,
        COALESCE(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'lat', p.lat,
                        'lng', p.lng,
                        'speed_kmh', p.speed_kmh,
                        'heading', p.heading,
                        'recorded_at', p.recorded_at
                    )
                    ORDER BY p.recorded_at ASC
                )
                FROM (
                    SELECT fp.lat, fp.lng, fp.speed_kmh, fp.heading, fp.recorded_at
                    FROM crm.fleet_pings fp
                    WHERE fp.order_id = o.id
                    ORDER BY fp.recorded_at DESC
                    LIMIT 40
                ) p
            ),
            '[]'::jsonb
        ) AS pings
    FROM crm.fulfillment_orders o
    WHERE o.public_tracking_token = trim(p_token)
      AND o.deleted_at IS NULL
    LIMIT 1;
END; $$;

REVOKE ALL ON FUNCTION security.get_public_tracking_order(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.get_public_tracking_order(TEXT) TO moduiq_auth, moduiq_runtime;

RESET ROLE;
