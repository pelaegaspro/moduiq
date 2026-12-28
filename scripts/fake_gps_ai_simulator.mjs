/**
 * ModuIQ — Fake AI GPS Live Testing Simulator
 *
 * Fetches real road-snapped driving geometry from OSRM (Sheikh Zayed Rd → DIFC)
 * and streams realistic vehicle telemetry (variable speed, turn slowdown,
 * traffic micro-stops, compass heading) into ModuIQ's real backend GPS webhook:
 *   POST /webhooks/gps/{provider}
 *
 * Usage:
 *   $env:GPS_TOKEN="miq_gps_live_ai_sim_token_2026_dxb204"
 *   node C:\ModuIQ\scripts\fake_gps_ai_simulator.mjs
 *
 * Optional env vars:
 *   API_BASE=http://127.0.0.1:8080
 *   PROVIDER=traccar          (traccar | samsara | wialon | generic)
 *   INTERVAL_MS=1500
 *   STEPS_SKIP=2              (subsample OSRM points for faster demo movement)
 *   LOOP=true
 */

const API_BASE = (process.env.API_BASE || "http://127.0.0.1:8080").replace(/\/+$/, "");
const GPS_TOKEN = process.env.GPS_TOKEN || "miq_gps_live_ai_sim_token_2026_dxb204";
const PROVIDER = (process.env.PROVIDER || "traccar").toLowerCase();
const INTERVAL_MS = Math.max(500, Number(process.env.INTERVAL_MS || 1500));
const STEPS_SKIP = Math.max(1, Number(process.env.STEPS_SKIP || 2));
const LOOP = process.env.LOOP !== "false";

// Dubai corridor: Jebel Ali / Marina Hub → DIFC Drop-off
const START = { lat: 25.065, lng: 55.125 };
const END = { lat: 25.2122, lng: 55.2808 };

function computeBearing(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const r1 = toRad(lat1);
  const r2 = toRad(lat2);
  const y = Math.sin(dLng) * Math.cos(r2);
  const x =
    Math.cos(r1) * Math.sin(r2) -
    Math.sin(r1) * Math.cos(r2) * Math.cos(dLng);
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
}

function headingDelta(a, b) {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

async function fetchRoadPoints() {
  const url = `https://router.project-osrm.org/route/v1/driving/${START.lng},${START.lat};${END.lng},${END.lat}?overview=full&geometries=geojson`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    const coords = data?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      const pts = coords.map(([lng, lat]) => ({ lat, lng }));
      const sampled = pts.filter((_, idx) => idx === 0 || idx === pts.length - 1 || idx % STEPS_SKIP === 0);
      console.log(`[AI-GPS] Loaded ${sampled.length} road-snapped points from OSRM (from ${pts.length} raw points).`);
      return sampled;
    }
  } catch (err) {
    console.warn(`[AI-GPS] OSRM unavailable (${err.message}), using fallback corridor.`);
  }
  return [
    { lat: 25.065, lng: 55.125 },
    { lat: 25.098, lng: 55.164 },
    { lat: 25.128, lng: 55.202 },
    { lat: 25.158, lng: 55.236 },
    { lat: 25.181, lng: 55.258 },
    { lat: 25.198, lng: 55.271 },
    { lat: 25.2122, lng: 55.2808 },
  ];
}

function buildProviderPayload(provider, { lat, lng, speedKmh, heading }) {
  switch (provider) {
    case "traccar":
      return {
        device: { uniqueId: "AI-SIM-DXB204" },
        position: {
          latitude: lat,
          longitude: lng,
          speed: Number((speedKmh / 1.852).toFixed(2)), // knots
          course: heading,
        },
      };
    case "samsara":
      return {
        data: [
          {
            id: "AI-SIM-DXB204",
            location: {
              latitude: lat,
              longitude: lng,
              speedMilesPerHour: Number((speedKmh / 1.60934).toFixed(2)),
              heading,
            },
          },
        ],
      };
    case "wialon":
      return {
        imei: "AI-SIM-DXB204",
        pos: { y: lat, x: lng, s: speedKmh, c: heading },
      };
    default:
      return {
        device_imei: "AI-SIM-DXB204",
        lat,
        lng,
        speed_kmh: speedKmh,
        heading,
      };
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log(`[AI-GPS] Starting live simulator -> ${API_BASE}/webhooks/gps/${PROVIDER} (every ${INTERVAL_MS}ms)`);
  const points = await fetchRoadPoints();

  let pass = 1;
  do {
    console.log(`[AI-GPS] --- Drive pass #${pass} (${points.length} waypoints) ---`);
    let prevHeading = computeBearing(points[0].lat, points[0].lng, points[1].lat, points[1].lng);

    for (let i = 0; i < points.length; i++) {
      const cur = points[i];
      const next = points[Math.min(i + 1, points.length - 1)];
      const heading = i < points.length - 1 ? computeBearing(cur.lat, cur.lng, next.lat, next.lng) : prevHeading;

      // Realistic AI speed behavior: slow down on sharp turns, near start/end, or occasional traffic jitter
      const turnAngle = headingDelta(prevHeading, heading);
      const progress = i / Math.max(1, points.length - 1);
      let targetSpeed = 62;
      if (progress < 0.08 || progress > 0.9) {
        targetSpeed = 28;
      } else if (turnAngle > 25) {
        targetSpeed = 30;
      } else if (turnAngle > 10) {
        targetSpeed = 46;
      }
      const jitter = Math.round((Math.random() - 0.5) * 12);
      const speedKmh = i === points.length - 1 ? 0 : Math.max(18, Math.min(82, targetSpeed + jitter));
      prevHeading = heading;

      const payload = buildProviderPayload(PROVIDER, {
        lat: Number(cur.lat.toFixed(6)),
        lng: Number(cur.lng.toFixed(6)),
        speedKmh,
        heading,
      });

      try {
        const res = await fetch(`${API_BASE}/webhooks/gps/${PROVIDER}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${GPS_TOKEN}`,
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const out = await res.json();
          console.log(
            `[AI-GPS] [${i + 1}/${points.length}] ${out.order_number || out.vehicle_code} -> (${cur.lat.toFixed(5)}, ${cur.lng.toFixed(5)}) ${speedKmh} km/h hdg ${heading}°`
          );
        } else {
          const txt = await res.text();
          console.error(`[AI-GPS] HTTP ${res.status}: ${txt}`);
        }
      } catch (err) {
        console.error(`[AI-GPS] Request error: ${err.message}`);
      }

      await sleep(INTERVAL_MS);
    }

    pass += 1;
  } while (LOOP);

  console.log("[AI-GPS] Simulator finished.");
}

main().catch((err) => {
  console.error("[AI-GPS] Fatal error:", err);
  process.exit(1);
});
