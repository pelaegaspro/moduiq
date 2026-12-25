"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Gauge,
  Loader2,
  MapPin,
  Navigation,
  Sparkles,
  Truck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  listFulfillmentOrders,
  seedSampleOperations,
  updateFulfillmentOrder,
  type FulfillmentOrderDto,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

const VEHICLE_POSITIONS: Record<string, { x: number; y: number; path: string }> = {
  "DXB-204": { x: 350, y: 155, path: "M 130 270 Q 240 215 350 155 T 530 95" },
  "DXB-107": { x: 260, y: 210, path: "M 110 290 Q 190 250 260 210 T 470 150" },
  "AUH-312": { x: 430, y: 225, path: "M 180 280 Q 305 255 430 225 T 555 185" },
  "SHJ-418": { x: 495, y: 115, path: "M 290 190 Q 390 150 495 115 T 575 75" },
};

export default function FleetDispatchPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["fulfillment-orders"],
    queryFn: listFulfillmentOrders,
  });

  const seedMutation = useMutation({
    mutationFn: seedSampleOperations,
    onSuccess: (rows) => {
      queryClient.setQueryData(["fulfillment-orders"], rows);
      if (rows[0]) setSelectedId(rows[0].id);
    },
  });

  const markDeliveredMutation = useMutation({
    mutationFn: (id: string) =>
      updateFulfillmentOrder(id, { status: "delivered", eta_minutes: 0, speed_kmh: 0 }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
    },
  });

  const fleetOrders = (ordersQuery.data ?? []).filter(
    (o) => o.vehicle_code || o.status === "dispatched" || o.status === "delivered"
  );
  const activeOrder: FulfillmentOrderDto | null =
    fleetOrders.find((o) => o.id === selectedId) ?? fleetOrders[0] ?? null;

  const activePin =
    (activeOrder?.vehicle_code && VEHICLE_POSITIONS[activeOrder.vehicle_code]) ||
    VEHICLE_POSITIONS["DXB-204"];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Fleet Dispatch &amp; Live Routes</h2>
          <p className="text-xs text-muted-foreground">
            Real-time vehicle telemetry, active delivery corridors, and doorstep proof-of-delivery.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {fleetOrders.length === 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={seedMutation.isPending}
              onClick={() => seedMutation.mutate()}
            >
              <Sparkles className="size-3.5" />
              {seedMutation.isPending ? "Seeding…" : "Load Sample Fleet"}
            </Button>
          )}
          <Link href="/stockroom">
            <Button size="sm" variant="outline" className="h-8 text-xs">
              Back to Stockroom
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT: Vehicle Roster Sidebar */}
        <Card className="lg:col-span-4">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              Active Fleet ({fleetOrders.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {ordersQuery.isLoading ? (
              <div className="flex h-40 items-center justify-center text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" /> Loading fleet…
              </div>
            ) : fleetOrders.length === 0 ? (
              <div className="py-10 text-center text-muted-foreground space-y-2">
                <Truck className="mx-auto size-7 opacity-60" />
                <div>No vehicles dispatched yet.</div>
                <p className="text-[11px]">
                  Dispatch an order from <strong>Stockroom</strong> or click{" "}
                  <strong>Load Sample Fleet</strong>.
                </p>
              </div>
            ) : (
              fleetOrders.map((v) => {
                const isSelected = activeOrder?.id === v.id;
                return (
                  <div
                    key={v.id}
                    onClick={() => setSelectedId(v.id)}
                    className={cn(
                      "cursor-pointer rounded-lg border p-3 transition-colors space-y-1.5",
                      isSelected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <Truck className="size-3.5 text-primary" />
                        <span>{v.vehicle_code ?? "DXB-204"}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {v.order_number}
                        </Badge>
                      </div>
                      <Badge
                        variant={v.status === "delivered" ? "secondary" : "default"}
                        className="text-[10px] capitalize"
                      >
                        {v.status}
                      </Badge>
                    </div>
                    <div className="text-[11px] font-medium">{v.customer_name}</div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{v.driver_name ?? "Assigned Driver"}</span>
                      <span className="tabular-nums">
                        {v.speed_kmh ?? 0} km/h · ETA {v.eta_minutes ?? 0}m
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* RIGHT: Interactive Dispatch Route Map */}
        <Card className="lg:col-span-8 overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <Navigation className="size-4 text-primary" /> Live Delivery Corridor Map
              </CardTitle>
              {activeOrder && (
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[11px]">
                    {activeOrder.route_name ?? "Dubai Hub → Customer"}
                  </Badge>
                  {activeOrder.status === "dispatched" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 text-[11px]"
                      onClick={() => markDeliveredMutation.mutate(activeOrder.id)}
                    >
                      <CheckCircle2 className="size-3 text-emerald-500" /> Complete Delivery
                    </Button>
                  )}
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-4">
            <div className="relative rounded-xl border border-border bg-slate-950 p-3">
              <svg viewBox="0 0 640 360" className="w-full h-auto select-none">
                <defs>
                  <pattern id="cityGrid" width="32" height="32" patternUnits="userSpaceOnUse">
                    <path d="M 32 0 L 0 0 0 32" fill="none" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
                  </pattern>
                </defs>
                <rect width="640" height="360" fill="url(#cityGrid)" rx="10" />

                {/* Major highway arteries */}
                <path d="M 40 310 L 590 70" stroke="rgba(148,163,184,0.18)" strokeWidth="10" strokeLinecap="round" />
                <path d="M 60 220 Q 320 200 580 240" stroke="rgba(148,163,184,0.12)" strokeWidth="6" fill="none" />
                <text x="85" y="305" fill="#64748b" fontSize="10">Jebel Ali Hub</text>
                <text x="485" y="75" fill="#64748b" fontSize="10">DIFC / Deira</text>

                {/* Active vehicle route */}
                <path
                  d={activePin.path}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="3.5"
                  strokeDasharray="7 5"
                />

                {/* All fleet pins */}
                {fleetOrders.map((v) => {
                  const code = v.vehicle_code ?? "DXB-204";
                  const pos = VEHICLE_POSITIONS[code] ?? VEHICLE_POSITIONS["DXB-204"];
                  const isSel = activeOrder?.id === v.id;
                  return (
                    <g key={v.id} onClick={() => setSelectedId(v.id)} className="cursor-pointer">
                      {isSel && (
                        <circle cx={pos.x} cy={pos.y} r="18" fill="rgba(56,189,248,0.22)" />
                      )}
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r="8"
                        fill={v.status === "delivered" ? "#10b981" : "#38bdf8"}
                        stroke="#020617"
                        strokeWidth="2"
                      />
                      <rect
                        x={pos.x + 12}
                        y={pos.y - 12}
                        width="82"
                        height="22"
                        rx="6"
                        fill="#0f172a"
                        stroke={isSel ? "#38bdf8" : "#334155"}
                      />
                      <text x={pos.x + 18} y={pos.y + 3} fill="#f8fafc" fontSize="10" fontWeight="600">
                        {code} · {v.speed_kmh ?? 0}km/h
                      </text>
                    </g>
                  );
                })}
              </svg>

              {activeOrder && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs text-slate-200">
                  <div className="flex items-center gap-2">
                    <MapPin className="size-4 text-sky-400" />
                    <span>
                      <strong>{activeOrder.vehicle_code ?? "DXB-204"}</strong> delivering{" "}
                      <strong>{activeOrder.order_number}</strong> to{" "}
                      <strong>{activeOrder.customer_name}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="inline-flex items-center gap-1 text-sky-400">
                      <Gauge className="size-3.5" /> {activeOrder.speed_kmh ?? 0} km/h
                    </span>
                    <span className="text-emerald-400 font-medium">
                      ETA: {activeOrder.eta_minutes ?? 0} mins
                    </span>
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
