"use client";

import * as React from "react";
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

export const VEHICLE_CORRIDORS: Record<string, [number, number][]> = {
  "DXB-204": [
    [25.065, 55.125],
    [25.098, 55.164],
    [25.128, 55.202],
    [25.158, 55.236],
    [25.181, 55.258],
    [25.198, 55.271],
    [25.2122, 55.2808],
  ],
  "DXB-107": [
    [24.985, 55.068],
    [25.021, 55.098],
    [25.058, 55.128],
    [25.092, 55.162],
    [25.124, 55.198],
    [25.156, 55.232],
    [25.185, 55.265],
  ],
  "AUH-312": [
    [25.135, 55.225],
    [25.118, 55.202],
    [25.102, 55.18],
    [25.088, 55.158],
    [25.078, 55.138],
  ],
  "SHJ-418": [
    [25.268, 55.318],
    [25.284, 55.338],
    [25.298, 55.355],
    [25.316, 55.372],
    [25.331, 55.388],
  ],
};

export interface FleetMapOrder {
  id: string;
  vehicle_code: string | null;
  vehicle_type?: string | null;
  order_number: string;
  status: string;
  speed_kmh: number | null;
  lat: number | null;
  lng: number | null;
  heading?: number | null;
  stops_away?: number | null;
}

type MapTheme = "satellite" | "street" | "dark";
type VehicleIconType = "truck" | "van" | "car" | "bike" | "arrow";

const VEHICLE_OPTIONS: Array<{ key: VehicleIconType; label: string }> = [
  { key: "car", label: "Car" },
  { key: "van", label: "Van" },
  { key: "truck", label: "Truck" },
  { key: "bike", label: "Bike" },
  { key: "arrow", label: "Arrow" },
];

function buildRasterStyle(theme: MapTheme): StyleSpecification {
  if (theme === "satellite") {
    return {
      version: 8,
      sources: {
        esri_imagery: {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
          maxzoom: 19,
        },
        esri_labels: {
          type: "raster",
          tiles: [
            "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
          ],
          tileSize: 256,
          maxzoom: 19,
        },
      },
      layers: [
        { id: "esri-imagery-layer", type: "raster", source: "esri_imagery" },
        {
          id: "esri-labels-layer",
          type: "raster",
          source: "esri_labels",
          paint: { "raster-opacity": 0.9 },
        },
      ],
    };
  }

  if (theme === "dark") {
    return {
      version: 8,
      sources: {
        carto_dark: {
          type: "raster",
          tiles: [
            "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
            "https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
            "https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
          ],
          tileSize: 256,
          maxzoom: 19,
        },
      },
      layers: [{ id: "carto-dark-layer", type: "raster", source: "carto_dark" }],
    };
  }

  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 19,
      },
    },
    layers: [{ id: "osm-layer", type: "raster", source: "osm" }],
  };
}

function getVehicleMarkup(type: VehicleIconType, heading: number): string {
  const rot = `transform:rotate(${heading}deg);transition:transform 0.5s ease;`;
  if (type === "arrow") {
    return `<div style="position:relative;width:40px;height:40px;border-radius:9999px;background:linear-gradient(135deg,#0284c7,#0369a1);border:3px solid #ffffff;box-shadow:0 8px 24px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="${rot}">
        <polygon points="12 2 19 21 12 17 5 21 12 2" fill="#ffffff" stroke="#ffffff"/>
      </svg>
    </div>`;
  }
  const heightPx = type === "truck" ? 68 : type === "van" ? 60 : type === "car" ? 56 : 52;
  return `<div style="position:relative;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;width:48px;height:48px;border-radius:9999px;background:rgba(56,189,248,0.32);animation:miq-pulse 1.9s ease-out infinite;"></span>
    <img
      src="/vehicles/${type}.png"
      alt="${type}"
      draggable="false"
      style="position:relative;height:${heightPx}px;width:auto;display:block;pointer-events:none;${rot}filter:drop-shadow(0 8px 10px rgba(0,0,0,0.58)) drop-shadow(0 2px 3px rgba(0,0,0,0.45));"
    />
  </div>`;
}

function emptyLineGeoJson(): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return { type: "FeatureCollection", features: [] };
}

function lineGeoJson(latLngs: [number, number][]): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  if (latLngs.length < 2) return emptyLineGeoJson();
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          // MapLibre GL / GeoJSON uses [lng, lat]
          coordinates: latLngs.map(([lat, lng]) => [lng, lat]),
        },
      },
    ],
  };
}

function ensureRouteLayers(map: maplibregl.Map) {
  if (!map.getSource("remaining-route")) {
    map.addSource("remaining-route", {
      type: "geojson",
      data: emptyLineGeoJson(),
    });
  }
  if (!map.getLayer("remaining-route-casing")) {
    map.addLayer({
      id: "remaining-route-casing",
      type: "line",
      source: "remaining-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#0c4a6e", "line-width": 9, "line-opacity": 0.55 },
    });
  }
  if (!map.getLayer("remaining-route-line")) {
    map.addLayer({
      id: "remaining-route-line",
      type: "line",
      source: "remaining-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#38bdf8", "line-width": 4.5, "line-opacity": 0.98 },
    });
  }

  if (!map.getSource("completed-route")) {
    map.addSource("completed-route", {
      type: "geojson",
      data: emptyLineGeoJson(),
    });
  }
  if (!map.getLayer("completed-route-casing")) {
    map.addLayer({
      id: "completed-route-casing",
      type: "line",
      source: "completed-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#064e3b", "line-width": 9, "line-opacity": 0.55 },
    });
  }
  if (!map.getLayer("completed-route-line")) {
    map.addLayer({
      id: "completed-route-line",
      type: "line",
      source: "completed-route",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#10b981", "line-width": 4.5, "line-opacity": 1 },
    });
  }
}

interface FleetMapProps {
  orders: FleetMapOrder[];
  selectedOrder: FleetMapOrder | null;
  onSelectOrder?: (id: string) => void;
  pings?: Array<{ lat: number; lng: number }>;
  heightClass?: string;
}

// Cache road-snapped OSRM routes in memory so 3s polling never re-fetches
const routeCache = new Map<string, [number, number][]>();

async function fetchRoadRoute(
  start: [number, number],
  end: [number, number]
): Promise<[number, number][] | null> {
  const key = `${start[0].toFixed(4)},${start[1].toFixed(4)}->${end[0].toFixed(4)},${end[1].toFixed(4)}`;
  const cached = routeCache.get(key);
  if (cached) return cached;

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${start[1]},${start[0]};${end[1]},${end[0]}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      routes?: Array<{ geometry?: { coordinates?: [number, number][] } }>;
    };
    const coords = data.routes?.[0]?.geometry?.coordinates;
    if (!coords || coords.length < 2) return null;
    const latLngs: [number, number][] = coords.map(([lng, lat]) => [lat, lng]);
    routeCache.set(key, latLngs);
    return latLngs;
  } catch {
    return null;
  }
}

export function FleetMap({
  orders,
  selectedOrder,
  onSelectOrder,
  pings = [],
  heightClass = "h-[440px]",
}: FleetMapProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<maplibregl.Map | null>(null);
  const markersRef = React.useRef<maplibregl.Marker[]>([]);
  const fittedIdRef = React.useRef<string | null>(null);
  const [styleTick, setStyleTick] = React.useState(0);
  const [theme, setTheme] = React.useState<MapTheme>("satellite");
  const initialThemeRef = React.useRef<MapTheme>("satellite");
  const [roadCoords, setRoadCoords] = React.useState<[number, number][] | null>(null);

  const dbVehicleType = selectedOrder?.vehicle_type;
  const activeVehicleIcon: VehicleIconType =
    dbVehicleType && VEHICLE_OPTIONS.some((o) => o.key === dbVehicleType)
      ? (dbVehicleType as VehicleIconType)
      : "truck";

  const activeCode = selectedOrder?.vehicle_code ?? "DXB-204";
  const baseCorridor = VEHICLE_CORRIDORS[activeCode] ?? VEHICLE_CORRIDORS["DXB-204"]!;
  const originPoint = baseCorridor[0]!;
  const destPoint = baseCorridor[baseCorridor.length - 1]!;
  const fallbackPos = baseCorridor[Math.floor(baseCorridor.length / 2)]!;
  const activeLat = selectedOrder?.lat ?? fallbackPos[0];
  const activeLng = selectedOrder?.lng ?? fallbackPos[1];

  // Fetch real road-snapped route from origin -> destination once per vehicle
  React.useEffect(() => {
    let cancelled = false;
    void fetchRoadRoute(originPoint, destPoint).then((coords) => {
      if (!cancelled && coords) {
        setRoadCoords(coords);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [originPoint, destPoint]);

  // Initialize MapLibre GL map once
  React.useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildRasterStyle(initialThemeRef.current),
      center: [55.225, 25.165],
      zoom: 12,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true, showZoom: true }),
      "bottom-right"
    );

    map.on("style.load", () => {
      ensureRouteLayers(map);
      setStyleTick((t) => t + 1);
    });

    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch MapLibre base style on theme toggle
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (theme === initialThemeRef.current) return;
    initialThemeRef.current = theme;
    map.setStyle(buildRasterStyle(theme));
  }, [theme]);

  // Render GPU GeoJSON routes, hub pin, drop-off beacon, and live directional vehicle markers
  React.useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const fullRoute = roadCoords && roadCoords.length >= 2 ? roadCoords : baseCorridor;

    // Split road-snapped route into completed (behind vehicle) and remaining (ahead)
    let splitIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < fullRoute.length; i++) {
      const pt = fullRoute[i]!;
      const d = (pt[0] - activeLat) ** 2 + (pt[1] - activeLng) ** 2;
      if (d < bestDist) {
        bestDist = d;
        splitIdx = i;
      }
    }

    const completedRoute = fullRoute.slice(0, Math.max(2, splitIdx + 1));
    const remainingRoute = fullRoute.slice(Math.max(0, splitIdx));
    const trailPts: [number, number][] =
      completedRoute.length >= 2
        ? completedRoute
        : pings.map((p) => [p.lat, p.lng] as [number, number]);

    if (map.isStyleLoaded()) {
      ensureRouteLayers(map);
      const remainingSrc = map.getSource("remaining-route") as maplibregl.GeoJSONSource | undefined;
      remainingSrc?.setData(
        selectedOrder?.status !== "delivered" ? lineGeoJson(remainingRoute) : emptyLineGeoJson()
      );
      const completedSrc = map.getSource("completed-route") as maplibregl.GeoJSONSource | undefined;
      completedSrc?.setData(lineGeoJson(trailPts));
    }

    // Rebuild DOM markers cleanly
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    // Origin Warehouse Hub pin
    const hubEl = document.createElement("div");
    hubEl.innerHTML = `<div style="display:flex;align-items:center;gap:5px;white-space:nowrap;">
      <div style="width:14px;height:14px;border-radius:9999px;background:#0f172a;border:3px solid #f8fafc;box-shadow:0 3px 10px rgba(0,0,0,0.45);"></div>
      <span style="padding:2px 7px;border-radius:6px;font-size:10px;font-weight:700;background:rgba(15,23,42,0.9);color:#e2e8f0;border:1px solid rgba(148,163,184,0.4);box-shadow:0 3px 10px rgba(0,0,0,0.35);">HUB</span>
    </div>`;
    markersRef.current.push(
      new maplibregl.Marker({ element: hubEl, anchor: "center" })
        .setLngLat([fullRoute[0]![1], fullRoute[0]![0]])
        .addTo(map)
    );

    // Destination Drop-Off pulsing beacon pin
    const destEl = document.createElement("div");
    destEl.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
      <div style="padding:3px 9px;border-radius:9999px;font-size:10px;font-weight:700;letter-spacing:0.03em;background:#059669;color:#ffffff;border:1.5px solid #ecfdf5;box-shadow:0 6px 18px rgba(0,0,0,0.45);margin-bottom:4px;white-space:nowrap;">DROP-OFF</div>
      <div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
        <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(16,185,129,0.45);animation:miq-pulse 1.8s ease-out infinite;"></span>
        <span style="position:relative;width:14px;height:14px;border-radius:9999px;background:#10b981;border:2.5px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.4);"></span>
      </div>
    </div>`;
    const lastPt = fullRoute[fullRoute.length - 1]!;
    markersRef.current.push(
      new maplibregl.Marker({ element: destEl, anchor: "bottom" })
        .setLngLat([lastPt[1], lastPt[0]])
        .addTo(map)
    );

    // Vehicle markers
    const listToRender: FleetMapOrder[] =
      orders.length > 0
        ? orders
        : [
            {
              id: "__preview_dxb204",
              vehicle_code: "DXB-204",
              order_number: "HUB-LIVE",
              status: "dispatched",
              speed_kmh: 54,
              lat: activeLat,
              lng: activeLng,
              heading: 40,
            },
          ];

    for (const v of listToRender) {
      const code = v.vehicle_code ?? "DXB-204";
      const vRoute = VEHICLE_CORRIDORS[code] ?? VEHICLE_CORRIDORS["DXB-204"]!;
      const vFallback = vRoute[Math.floor(vRoute.length / 2)]!;
      const lat = v.lat ?? vFallback[0];
      const lng = v.lng ?? vFallback[1];
      const isSelected = selectedOrder?.id === v.id;
      const heading = v.heading ?? 40;

      const el = document.createElement("div");
      el.style.cursor = "pointer";
      if (isSelected) {
        el.style.zIndex = "10";
        el.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
          <div style="margin-bottom:4px;padding:3px 9px;border-radius:9999px;font-size:11px;font-weight:700;background:rgba(15,23,42,0.92);color:#f8fafc;border:1px solid rgba(56,189,248,0.65);box-shadow:0 6px 20px rgba(0,0,0,0.45);white-space:nowrap;">
            ${code} · <span style="color:#38bdf8;">${v.speed_kmh ?? 0} km/h</span>
          </div>
          ${getVehicleMarkup(activeVehicleIcon, heading)}
        </div>`;
      } else {
        const vType: VehicleIconType =
          v.vehicle_type && VEHICLE_OPTIONS.some((o) => o.key === v.vehicle_type)
            ? (v.vehicle_type as VehicleIconType)
            : "truck";
        const smallMarkup =
          vType === "arrow"
            ? `<div style="width:28px;height:28px;border-radius:9999px;background:#0f172a;border:2px solid ${
                v.status === "delivered" ? "#10b981" : "#38bdf8"
              };display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.45);">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" style="transform:rotate(${heading}deg);">
                  <polygon points="12 2 19 21 12 17 5 21 12 2" fill="#ffffff" stroke="#ffffff"/>
                </svg>
              </div>`
            : `<img src="/vehicles/${vType}.png" alt="${vType}" draggable="false" style="height:${
                vType === "truck" ? 48 : vType === "van" ? 44 : 40
              }px;width:auto;display:block;pointer-events:none;transform:rotate(${heading}deg);transition:transform 0.5s ease;filter:drop-shadow(0 6px 8px rgba(0,0,0,0.5));opacity:0.95;" />`;

        el.innerHTML = `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
          <div style="margin-bottom:2px;padding:2px 7px;border-radius:9999px;font-size:10px;font-weight:600;background:rgba(15,23,42,0.88);color:#e2e8f0;border:1px solid ${
            v.status === "delivered" ? "#10b981" : "rgba(148,163,184,0.45)"
          };box-shadow:0 3px 10px rgba(0,0,0,0.4);white-space:nowrap;">${code}</div>
          ${smallMarkup}
        </div>`;
      }

      el.addEventListener("click", () => {
        if (onSelectOrder && !v.id.startsWith("__preview_")) {
          onSelectOrder(v.id);
        }
      });

      markersRef.current.push(
        new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([lng, lat])
          .addTo(map)
      );
    }

    // Smart auto-fit to show the full road-snapped route on first view of a vehicle
    if (selectedOrder && fittedIdRef.current !== selectedOrder.id) {
      const bounds = new maplibregl.LngLatBounds();
      for (const pt of fullRoute) {
        bounds.extend([pt[1], pt[0]]);
      }
      bounds.extend([activeLng, activeLat]);
      map.fitBounds(bounds, { padding: 52, maxZoom: 13, duration: 600 });
      fittedIdRef.current = selectedOrder.id;
    }
  }, [
    orders,
    selectedOrder,
    onSelectOrder,
    pings,
    roadCoords,
    baseCorridor,
    activeLat,
    activeLng,
    activeVehicleIcon,
    styleTick,
  ]);

  return (
    <div
      className={`relative ${heightClass} w-full overflow-hidden rounded-xl border border-border bg-slate-950 shadow-sm`}
    >
      <style>{`
        @keyframes miq-pulse {
          0% { transform: scale(0.75); opacity: 0.9; }
          100% { transform: scale(1.9); opacity: 0; }
        }
      `}</style>
      <div ref={containerRef} className="z-0 h-full w-full" />
      <div className="absolute top-3 right-3 z-20 inline-flex rounded-lg border border-white/15 bg-slate-950/80 p-1 text-[11px] text-slate-200 shadow-lg backdrop-blur-md">
        {(["satellite", "street", "dark"] as MapTheme[]).map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => setTheme(mode)}
            className={`rounded-md px-2.5 py-1 font-medium capitalize transition-colors ${
              theme === mode ? "bg-sky-500 text-white shadow-sm" : "hover:bg-white/10"
            }`}
          >
            {mode}
          </button>
        ))}
      </div>
    </div>
  );
}
