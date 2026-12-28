-- ModuIQ — Migration 031: Per-Order 3D Vehicle Model Type
-- Adds vehicle_type ('car' | 'van' | 'truck' | 'bike' | 'arrow') to crm.fulfillment_orders
-- and exposes it in security.get_public_tracking_order().

SET ROLE moduiq_migrator;
SET search_path = crm, platform, security, extensions, pg_catalog;

ALTER TABLE crm.fulfillment_orders
    ADD COLUMN IF NOT EXISTS vehicle_type TEXT NOT NULL DEFAULT 'truck'
        CHECK (vehicle_type IN ('car', 'van', 'truck', 'bike', 'arrow'));

-- Give existing sample vehicles varied 3D models if still default
UPDATE crm.fulfillment_orders SET vehicle_type = 'van' WHERE vehicle_code = 'DXB-204';
UPDATE crm.fulfillment_orders SET vehicle_type = 'truck' WHERE vehicle_code = 'DXB-107';
UPDATE crm.fulfillment_orders SET vehicle_type = 'car' WHERE vehicle_code = 'AUH-312';
UPDATE crm.fulfillment_orders SET vehicle_type = 'bike' WHERE vehicle_code = 'SHJ-418';

DROP FUNCTION IF EXISTS security.get_public_tracking_order(TEXT);

CREATE FUNCTION security.get_public_tracking_order(p_token TEXT)
RETURNS TABLE (
    order_number           TEXT,
    status                 TEXT,
    vehicle_code           TEXT,
    vehicle_type           TEXT,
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
        o.vehicle_type,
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
