-- ModuIQ — Migration 030: External GPS Provider Connectors & Webhook Ingestion
-- Adds crm.gps_devices (per-vehicle hashed webhook secrets, FORCE RLS) and
-- security.ingest_gps_ping_by_secret() for direct Traccar, Samsara, Geotab,
-- Wialon, and Driver PWA webhook ingestion without exposing tenant credentials.

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

CREATE TABLE IF NOT EXISTS crm.gps_devices (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
    vehicle_code        TEXT NOT NULL CHECK (char_length(trim(vehicle_code)) BETWEEN 1 AND 40),
    provider            TEXT NOT NULL DEFAULT 'generic'
        CHECK (provider IN ('traccar', 'samsara', 'geotab', 'wialon', 'driver_pwa', 'generic')),
    device_imei         TEXT CHECK (device_imei IS NULL OR char_length(trim(device_imei)) BETWEEN 1 AND 80),
    label               TEXT NOT NULL DEFAULT '',
    webhook_secret_hash TEXT NOT NULL UNIQUE CHECK (char_length(webhook_secret_hash) = 64),
    assigned_order_id   UUID REFERENCES crm.fulfillment_orders(id) ON DELETE SET NULL,
    last_lat            DOUBLE PRECISION,
    last_lng            DOUBLE PRECISION,
    last_speed_kmh      INT,
    last_heading        SMALLINT,
    last_seen_at        TIMESTAMPTZ,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_by          UUID REFERENCES platform.users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_gps_devices_tenant_vehicle
    ON crm.gps_devices (tenant_id, vehicle_code);

CREATE INDEX IF NOT EXISTS idx_crm_gps_devices_imei
    ON crm.gps_devices (device_imei)
    WHERE device_imei IS NOT NULL;

DROP TRIGGER IF EXISTS trg_crm_gps_devices_updated_at ON crm.gps_devices;
CREATE TRIGGER trg_crm_gps_devices_updated_at
    BEFORE UPDATE ON crm.gps_devices
    FOR EACH ROW EXECUTE FUNCTION platform.set_updated_at();

ALTER TABLE crm.gps_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm.gps_devices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS migrator_all ON crm.gps_devices;
CREATE POLICY migrator_all ON crm.gps_devices
    FOR ALL TO moduiq_migrator USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS gps_devices_runtime_tenant ON crm.gps_devices;
CREATE POLICY gps_devices_runtime_tenant ON crm.gps_devices
    FOR ALL TO moduiq_runtime
    USING (tenant_id = (SELECT security.verified_tenant_id()))
    WITH CHECK (tenant_id = (SELECT security.verified_tenant_id()));

REVOKE ALL ON crm.gps_devices FROM PUBLIC, moduiq_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.gps_devices TO moduiq_runtime;

-- Atomic server-to-server GPS ping ingestion verified strictly by SHA-256 webhook secret hash.
-- Updates device telemetry, updates the assigned fulfillment order (if any), and appends a
-- breadcrumb row in crm.fleet_pings. Never accepts tenant_id from the caller.
CREATE OR REPLACE FUNCTION security.ingest_gps_ping_by_secret(
    p_secret_hash TEXT,
    p_lat         DOUBLE PRECISION,
    p_lng         DOUBLE PRECISION,
    p_speed_kmh   INT,
    p_heading     SMALLINT,
    p_source      TEXT,
    p_device_imei TEXT DEFAULT NULL
)
RETURNS TABLE (
    device_id    UUID,
    vehicle_code TEXT,
    order_id     UUID,
    order_number TEXT,
    order_status TEXT
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, crm, pg_temp AS $$
DECLARE
    v_dev    crm.gps_devices%ROWTYPE;
    v_speed  INT := GREATEST(0, LEAST(COALESCE(p_speed_kmh, 0), 300));
    v_hdg    SMALLINT := CASE
        WHEN p_heading IS NULL THEN NULL
        ELSE GREATEST(0, LEAST(p_heading, 360))::SMALLINT
    END;
    v_src    TEXT := CASE
        WHEN p_source IN ('gps_webhook', 'simulator', 'driver_pwa', 'manual') THEN p_source
        ELSE 'gps_webhook'
    END;
    v_ord_no TEXT := NULL;
    v_ord_st TEXT := NULL;
BEGIN
    IF p_secret_hash IS NULL OR char_length(p_secret_hash) <> 64 THEN
        RETURN;
    END IF;
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90.0 OR p_lat > 90.0 OR p_lng < -180.0 OR p_lng > 180.0 THEN
        RAISE EXCEPTION 'Invalid GPS coordinates' USING ERRCODE = '22023';
    END IF;

    SELECT d.* INTO v_dev
    FROM crm.gps_devices d
    WHERE d.webhook_secret_hash = p_secret_hash
      AND d.is_active = TRUE
      AND (p_device_imei IS NULL OR d.device_imei IS NULL OR d.device_imei = p_device_imei)
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE crm.gps_devices d SET
        last_lat = p_lat,
        last_lng = p_lng,
        last_speed_kmh = v_speed,
        last_heading = COALESCE(v_hdg, d.last_heading),
        last_seen_at = NOW()
    WHERE d.id = v_dev.id;

    IF v_dev.assigned_order_id IS NOT NULL THEN
        UPDATE crm.fulfillment_orders o SET
            lat = p_lat,
            lng = p_lng,
            speed_kmh = v_speed,
            heading = COALESCE(v_hdg, o.heading),
            last_ping_at = NOW(),
            status = CASE
                WHEN o.status IN ('queued', 'picking', 'packed') THEN 'dispatched'
                ELSE o.status
            END
        WHERE o.id = v_dev.assigned_order_id
          AND o.tenant_id = v_dev.tenant_id
          AND o.deleted_at IS NULL
        RETURNING o.order_number, o.status INTO v_ord_no, v_ord_st;

        IF v_ord_no IS NOT NULL THEN
            INSERT INTO crm.fleet_pings (
                tenant_id, order_id, vehicle_code, lat, lng, speed_kmh, heading, source
            ) VALUES (
                v_dev.tenant_id, v_dev.assigned_order_id, v_dev.vehicle_code,
                p_lat, p_lng, v_speed, v_hdg, v_src
            );
        END IF;
    END IF;

    RETURN QUERY SELECT
        v_dev.id,
        v_dev.vehicle_code,
        v_dev.assigned_order_id,
        v_ord_no,
        v_ord_st;
END; $$;

REVOKE ALL ON FUNCTION security.ingest_gps_ping_by_secret(TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INT, SMALLINT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.ingest_gps_ping_by_secret(TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INT, SMALLINT, TEXT, TEXT) TO moduiq_auth, moduiq_runtime;

RESET ROLE;
