"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Box,
  CheckCircle2,
  Loader2,
  PackageCheck,
  Printer,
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
import { formatAed } from "@/lib/crm-constants";
import { cn } from "@/lib/utils";

const ZONE_COORDS: Record<string, { x: number; y: number; rackLabel: string }> = {
  "Fast-Pick A": { x: 185, y: 155, rackLabel: "Zone A · Fast-Pick" },
  "Fast-Pick B": { x: 345, y: 135, rackLabel: "Zone B · Fast-Pick" },
  "Bulk Rack C": { x: 465, y: 215, rackLabel: "Zone C · Bulk Racks" },
};

const NEXT_STATUS: Record<string, { next: string; label: string } | null> = {
  queued: { next: "picking", label: "Start Picking" },
  picking: { next: "packed", label: "Mark Packed" },
  packed: { next: "dispatched", label: "Dispatch to Fleet" },
  dispatched: { next: "delivered", label: "Mark Delivered" },
  delivered: null,
};

export default function StockroomPage() {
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

  const advanceMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      updateFulfillmentOrder(id, {
        status,
        ...(status === "dispatched"
          ? {
              vehicle_code: "DXB-204",
              driver_name: "Tariq Al Mansoori",
              route_name: "Al Quoz Hub → Sheikh Zayed Rd",
              eta_minutes: 18,
              speed_kmh: 52,
            }
          : {}),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
    },
  });

  const orders = ordersQuery.data ?? [];
  const selectedOrder: FulfillmentOrderDto | null =
    orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;

  const queuedCount = orders.filter((o) => o.status === "queued" || o.status === "picking").length;
  const packedCount = orders.filter((o) => o.status === "packed").length;
  const dispatchedCount = orders.filter((o) => o.status === "dispatched" || o.status === "delivered").length;

  const targetCoord =
    (selectedOrder && ZONE_COORDS[selectedOrder.warehouse_zone]) ||
    ZONE_COORDS["Fast-Pick A"];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Stockroom &amp; Fulfillment</h2>
          <p className="text-xs text-muted-foreground">
            From Deal Won to shipping label — live pick-path routing, bin allocation, and fleet handoff.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {orders.length === 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={seedMutation.isPending}
              onClick={() => seedMutation.mutate()}
            >
              <Sparkles className="size-3.5" />
              {seedMutation.isPending ? "Seeding…" : "Load Sample Operations"}
            </Button>
          )}
          <Link href="/fleet">
            <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
              <Truck className="size-3.5" /> Open Fleet Dispatch
            </Button>
          </Link>
        </div>
      </div>

      {/* Top KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Pick Queue</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{queuedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Ready to Ship</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-amber-500">{packedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Dispatched / Done</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-500">{dispatchedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Pick Accuracy</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">98.6%</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT: Isometric 3D-style Warehouse Pick-Path Map */}
        <Card className="lg:col-span-7 overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">
                Isometric Fast-Pick Floor Map
              </CardTitle>
              {selectedOrder && (
                <Badge variant="outline" className="text-[11px] font-mono">
                  {selectedOrder.order_number} · Bin {selectedOrder.shelf_bin}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-4">
            <div className="relative rounded-xl border border-border bg-slate-950 p-3">
              <svg viewBox="0 0 640 360" className="w-full h-auto select-none">
                <defs>
                  <pattern id="isoGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                    <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
                  </pattern>
                  <filter id="glow">
                    <feGaussianBlur stdDeviation="3" result="coloredBlur" />
                    <feMerge>
                      <feMergeNode in="coloredBlur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
                <rect width="640" height="360" fill="url(#isoGrid)" rx="10" />

                {/* Isometric Warehouse Floor Slab */}
                <polygon
                  points="320,30 590,155 320,320 50,155"
                  fill="rgba(30,41,59,0.55)"
                  stroke="rgba(148,163,184,0.25)"
                  strokeWidth="1.5"
                />

                {/* Zone A Racks */}
                <g>
                  <polygon points="150,125 225,90 255,105 180,140" fill="#1e293b" stroke="#38bdf8" strokeOpacity="0.45" />
                  <polygon points="150,125 180,140 180,165 150,150" fill="#0f172a" stroke="#38bdf8" strokeOpacity="0.3" />
                  <polygon points="180,140 255,105 255,130 180,165" fill="#1e293b" stroke="#38bdf8" strokeOpacity="0.3" />
                  <text x="165" y="98" fill="#38bdf8" fontSize="11" fontWeight="600">Fast-Pick A</text>
                </g>

                {/* Zone B Racks */}
                <g>
                  <polygon points="295,105 375,70 405,85 325,120" fill="#1e293b" stroke="#818cf8" strokeOpacity="0.45" />
                  <polygon points="295,105 325,120 325,145 295,130" fill="#0f172a" stroke="#818cf8" strokeOpacity="0.3" />
                  <polygon points="325,120 405,85 405,110 325,145" fill="#1e293b" stroke="#818cf8" strokeOpacity="0.3" />
                  <text x="320" y="65" fill="#a5b4fc" fontSize="11" fontWeight="600">Fast-Pick B</text>
                </g>

                {/* Zone C Bulk Racks */}
                <g>
                  <polygon points="415,175 505,135 535,150 445,190" fill="#1e293b" stroke="#f59e0b" strokeOpacity="0.45" />
                  <polygon points="415,175 445,190 445,218 415,203" fill="#0f172a" stroke="#f59e0b" strokeOpacity="0.3" />
                  <polygon points="445,190 535,150 535,178 445,218" fill="#1e293b" stroke="#f59e0b" strokeOpacity="0.3" />
                  <text x="455" y="130" fill="#fbbf24" fontSize="11" fontWeight="600">Bulk Rack C</text>
                </g>

                {/* Packing Bay & Loading Dock */}
                <polygon points="260,235 335,200 375,220 300,255" fill="rgba(16,185,129,0.18)" stroke="#10b981" strokeWidth="1.5" />
                <text x="275" y="272" fill="#34d399" fontSize="11" fontWeight="600">Packing &amp; Shipping Bay</text>

                {/* Animated Pick Path from Shelf Bin -> Packing Bay */}
                <path
                  d={`M ${targetCoord.x} ${targetCoord.y} L 280 190 L 315 228`}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="3"
                  strokeDasharray="6 6"
                  filter="url(#glow)"
                />
                <circle cx={targetCoord.x} cy={targetCoord.y} r="7" fill="#38bdf8" filter="url(#glow)" />
                <circle cx="315" cy="228" r="6" fill="#10b981" />
              </svg>

              {selectedOrder && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-2 text-xs text-slate-200">
                  <div className="flex items-center gap-2">
                    <Box className="size-4 text-sky-400" />
                    <span>
                      Active Pick: <strong>{selectedOrder.warehouse_zone}</strong> · Shelf{" "}
                      <strong className="font-mono text-sky-400">{selectedOrder.shelf_bin}</strong> ({selectedOrder.items_count} items)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-400">
                    Label: {selectedOrder.tracking_code}
                  </span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* RIGHT: Active Pick & Pack Queue */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Fulfillment Queue ({orders.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            {ordersQuery.isLoading ? (
              <div className="flex h-40 items-center justify-center text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" /> Loading orders…
              </div>
            ) : orders.length === 0 ? (
              <div className="py-10 text-center text-muted-foreground space-y-2">
                <PackageCheck className="mx-auto size-7 opacity-60" />
                <div>No fulfillment orders yet.</div>
                <p className="text-[11px]">
                  Drag any deal to <strong>Won</strong> in Leads &amp; Pipeline, or click{" "}
                  <strong>Load Sample Operations</strong> above.
                </p>
              </div>
            ) : (
              orders.map((ord) => {
                const isSelected = selectedOrder?.id === ord.id;
                const action = NEXT_STATUS[ord.status];
                return (
                  <div
                    key={ord.id}
                    onClick={() => setSelectedId(ord.id)}
                    className={cn(
                      "cursor-pointer rounded-lg border p-3 transition-colors space-y-2",
                      isSelected ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 font-semibold">
                          <span>{ord.customer_name}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {ord.order_number}
                          </Badge>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {ord.warehouse_zone} · Bin {ord.shelf_bin} · {ord.items_count} items ·{" "}
                          {formatAed(ord.order_value_aed)}
                        </div>
                      </div>
                      <Badge variant="secondary" className="text-[10px] capitalize">
                        {ord.status}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                        <Printer className="size-3" /> {ord.tracking_code}
                      </span>
                      {action ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 text-[11px]"
                          disabled={advanceMutation.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            advanceMutation.mutate({ id: ord.id, status: action.next });
                          }}
                        >
                          {action.label} <ArrowRight className="size-3" />
                        </Button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-500">
                          <CheckCircle2 className="size-3.5" /> Delivered
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
