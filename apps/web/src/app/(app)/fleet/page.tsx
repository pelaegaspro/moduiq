"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Gauge,
  Loader2,
  MapPin,
  Navigation,
  Pause,
  Play,
  Radio,
  Sparkles,
  Truck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  listFulfillmentOrders,
  listOrderPings,
  seedSampleOperations,
  simulateOrderStep,
  updateFulfillmentOrder,
  type FulfillmentOrderDto,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

const FleetMap = dynamic(
  () => import("@/components/fleet/fleet-map").then((m) => m.FleetMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[440px] items-center justify-center rounded-xl border border-border bg-muted/40 text-xs text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" /> Loading live GPS map…
      </div>
    ),
  }
);

const MILESTONES = [
  { key: "queued", label: "Order Placed" },
  { key: "picking", label: "Picking" },
  { key: "packed", label: "Packed" },
  { key: "dispatched", label: "Out for Delivery" },
  { key: "delivered", label: "Delivered" },
];

export default function FleetDispatchPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [simulating, setSimulating] = React.useState(false);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["fulfillment-orders"],
    queryFn: listFulfillmentOrders,
    refetchInterval: 3000,
  });

  const fleetOrders = (ordersQuery.data ?? []).filter(
    (o) => o.vehicle_code || o.status === "dispatched" || o.status === "delivered"
  );
  const activeOrder: FulfillmentOrderDto | null =
    fleetOrders.find((o) => o.id === selectedId) ?? fleetOrders[0] ?? null;

  const pingsQuery = useQuery({
    queryKey: ["fleet-pings", activeOrder?.id],
    queryFn: () => listOrderPings(activeOrder!.id),
    enabled: Boolean(activeOrder?.id),
    refetchInterval: 3000,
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
      updateFulfillmentOrder(id, {
        status: "delivered",
        eta_minutes: 0,
        speed_kmh: 0,
        stops_away: 0,
        proof_of_delivery_note: "Marked delivered by dispatcher",
      }),
    onSuccess: () => {
      setSimulating(false);
      void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["fleet-pings", activeOrder?.id] });
    },
  });

  const vehicleTypeMutation = useMutation({
    mutationFn: ({
      id,
      vehicle_type,
    }: {
      id: string;
      vehicle_type: "car" | "van" | "truck" | "bike" | "arrow";
    }) => updateFulfillmentOrder(id, { vehicle_type }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
    },
  });

  const simulateStepMutation = useMutation({
    mutationFn: (id: string) => simulateOrderStep(id),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
      void queryClient.invalidateQueries({ queryKey: ["fleet-pings", updated.id] });
      if (updated.status === "delivered") {
        setSimulating(false);
      }
    },
  });

  React.useEffect(() => {
    if (!simulating || !activeOrder?.id) return;
    const id = activeOrder.id;
    const timer = window.setInterval(() => {
      simulateStepMutation.mutate(id);
    }, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulating, activeOrder?.id]);

  const activeStageIdx = activeOrder
    ? Math.max(
        0,
        MILESTONES.findIndex((m) => m.key === activeOrder.status)
      )
    : 0;

  const handleCopyLink = (order: FulfillmentOrderDto) => {
    if (!order.public_tracking_token) return;
    const url = `${window.location.origin}/track/${order.public_tracking_token}`;
    void navigator.clipboard.writeText(url);
    setCopiedId(order.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const inTransitCount = fleetOrders.filter((o) => o.status === "dispatched").length;
  const deliveredCount = fleetOrders.filter((o) => o.status === "delivered").length;
  const avgSpeed =
    fleetOrders.length > 0
      ? Math.round(
          fleetOrders.reduce((acc, o) => acc + (o.speed_kmh ?? 0), 0) /
            fleetOrders.length
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* Clean Editorial Header & Live Metrics */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold tracking-tight">
                Fleet Dispatch &amp; Live Tracking
              </h2>
              <Badge variant="outline" className="gap-1.5 text-[11px] font-medium text-emerald-400">
                <Radio className="size-3 animate-pulse" /> Live 3s GPS
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Live GPS routes, 3D vehicle markers, and shareable tracking links.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {fleetOrders.length === 0 && (
              <Button
                size="sm"
                className="h-8 gap-1.5 text-xs"
                disabled={seedMutation.isPending}
                onClick={() => seedMutation.mutate()}
              >
                <Sparkles className="size-3.5" />
                {seedMutation.isPending ? "Seeding…" : "Load sample fleet"}
              </Button>
            )}
            <Link href="/stockroom">
              <Button size="sm" variant="outline" className="h-8 text-xs">
                Back to stockroom
              </Button>
            </Link>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4">
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Active fleet</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">{fleetOrders.length}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">In transit</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums text-sky-400">{inTransitCount}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Delivered</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums text-emerald-400">{deliveredCount}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Average speed</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">{avgSpeed} km/h</div>
          </div>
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
              <div className="flex flex-col items-center justify-center gap-3 py-10 text-center text-muted-foreground">
                <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                  <Truck className="size-4 text-muted-foreground" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium text-foreground">No vehicles dispatched</div>
                  <p className="text-xs">
                    Dispatch an order from Stockroom or load sample fleet data.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 rounded-lg text-xs"
                  disabled={seedMutation.isPending}
                  onClick={() => seedMutation.mutate()}
                >
                  <Truck className="size-3.5" />
                  {seedMutation.isPending ? "Seeding…" : "Load sample fleet"}
                </Button>
              </div>
            ) : (
              fleetOrders.map((v) => {
                const isSelected = activeOrder?.id === v.id;
                const statusBadge =
                  v.status === "delivered"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                    : v.status === "dispatched"
                    ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30"
                    : v.status === "packed"
                    ? "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";
                const statusBar =
                  v.status === "delivered"
                    ? "border-l-emerald-500"
                    : v.status === "dispatched"
                    ? "border-l-sky-500"
                    : v.status === "packed"
                    ? "border-l-violet-500"
                    : "border-l-amber-500";
                return (
                  <div
                    key={v.id}
                    onClick={() => {
                      setSimulating(false);
                      setSelectedId(v.id);
                    }}
                    className={cn(
                      "cursor-pointer space-y-1.5 rounded-xl border border-l-2 p-3 transition-colors",
                      statusBar,
                      isSelected
                        ? "border-primary/50 bg-primary/10"
                        : "border-border bg-card hover:bg-accent/50"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <Truck className="size-3.5 text-primary" />
                        <span>{v.vehicle_code ?? "DXB-204"}</span>
                      </div>
                      <Badge
                        variant="outline"
                        className={cn("text-[11px] font-medium capitalize", statusBadge)}
                      >
                        {v.status}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-foreground">{v.customer_name}</span>
                      <span className="font-mono text-muted-foreground">
                        {v.order_number} · <span className="capitalize font-sans">{v.vehicle_type || "truck"}</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{v.driver_name ?? "Assigned Driver"}</span>
                      <span className="font-medium tabular-nums text-foreground">
                        {v.speed_kmh ?? 0} km/h ·{" "}
                        {typeof v.stops_away === "number" && v.stops_away > 0
                          ? `${v.stops_away} stops`
                          : `ETA ${v.eta_minutes ?? 0}m`}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* RIGHT: Live Tracking Map + Milestone Stepper */}
        <Card className="lg:col-span-8 overflow-hidden">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <Navigation className="size-4 text-primary" /> Live Delivery Corridor (Dubai / UAE)
              </CardTitle>
              {activeOrder && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant={simulating ? "destructive" : "default"}
                    className="h-7 gap-1 text-[11px]"
                    onClick={() => {
                      if (!simulating) {
                        simulateStepMutation.mutate(activeOrder.id);
                      }
                      setSimulating((s) => !s);
                    }}
                  >
                    {simulating ? (
                      <>
                        <Pause className="size-3" /> Stop Live Demo
                      </>
                    ) : (
                      <>
                        <Play className="size-3" /> Simulate Live Drive
                      </>
                    )}
                  </Button>
                  {activeOrder.public_tracking_token && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 text-[11px]"
                        onClick={() => handleCopyLink(activeOrder)}
                      >
                        <Copy className="size-3" />
                        {copiedId === activeOrder.id ? "Copied!" : "Copy Track Link"}
                      </Button>
                      <Link
                        href={`/track/${activeOrder.public_tracking_token}`}
                        target="_blank"
                      >
                        <Button size="sm" variant="outline" className="h-7 gap-1 text-[11px]">
                          <ExternalLink className="size-3" /> Customer View
                        </Button>
                      </Link>
                    </>
                  )}
                  {activeOrder.status === "dispatched" && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 rounded-lg text-xs"
                      onClick={() => markDeliveredMutation.mutate(activeOrder.id)}
                    >
                      <CheckCircle2 className="size-3.5 text-emerald-500" /> Mark delivered
                    </Button>
                  )}
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-4 space-y-4">
            {/* Delivery Milestone Stepper */}
            {activeOrder && (
              <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold">
                    {activeOrder.status === "delivered"
                      ? "Delivered to recipient"
                      : typeof activeOrder.stops_away === "number" && activeOrder.stops_away > 0
                      ? `Your driver is ${activeOrder.stops_away} stop${activeOrder.stops_away === 1 ? "" : "s"} away`
                      : `Arriving in ${activeOrder.eta_minutes ?? 12} minutes`}
                  </div>
                  <Badge variant="outline" className="text-[11px] font-medium">
                    {activeOrder.route_name ?? "Dubai Hub → Customer"}
                  </Badge>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {MILESTONES.map((step, idx) => {
                    const done = idx <= activeStageIdx;
                    return (
                      <div key={step.key} className="space-y-1">
                        <div
                          className={cn(
                            "h-1.5 w-full rounded-full transition-colors",
                            done ? "bg-emerald-500" : "bg-muted"
                          )}
                        />
                        <div
                          className={cn(
                            "text-[11px] truncate",
                            done ? "font-semibold text-foreground" : "text-muted-foreground"
                          )}
                        >
                          {step.label}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <FleetMap
              orders={fleetOrders}
              selectedOrder={activeOrder}
              pings={pingsQuery.data ?? []}
              onSelectOrder={(id) => {
                setSimulating(false);
                setSelectedId(id);
              }}
            />

            {activeOrder && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <MapPin className="size-4 text-primary" />
                  <span>
                    <strong>{activeOrder.vehicle_code ?? "DXB-204"}</strong> delivering{" "}
                    <strong>{activeOrder.order_number}</strong> to{" "}
                    <strong>{activeOrder.customer_name}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <div className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span>Vehicle:</span>
                    <Select
                      value={activeOrder.vehicle_type || "truck"}
                      onValueChange={(v) => {
                        if (v) {
                          vehicleTypeMutation.mutate({
                            id: activeOrder.id,
                            vehicle_type: v as
                              | "car"
                              | "van"
                              | "truck"
                              | "bike"
                              | "arrow",
                          });
                        }
                      }}
                    >
                      <SelectTrigger className="h-7 w-24 rounded-lg text-xs font-medium text-foreground">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="car">Car</SelectItem>
                        <SelectItem value="van">Van</SelectItem>
                        <SelectItem value="truck">Truck</SelectItem>
                        <SelectItem value="bike">Bike</SelectItem>
                        <SelectItem value="arrow">Arrow</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <span className="inline-flex items-center gap-1 text-primary">
                    <Gauge className="size-3.5" /> {activeOrder.speed_kmh ?? 0} km/h
                  </span>
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    ETA: {activeOrder.eta_minutes ?? 0} mins
                  </span>
                  <span className="text-muted-foreground">
                    {(pingsQuery.data ?? []).length} pings
                  </span>
                </div>
              </div>
            )}

            {/* External GPS Hardware & Webhook Connector Reference */}
            <div className="rounded-lg border border-dashed border-border bg-muted/10 px-3 py-2.5 text-[11px] text-muted-foreground flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong className="text-foreground">GPS Feed Webhook:</strong>{" "}
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                  POST /operations/orders/{activeOrder?.id ?? "{id}"}/telemetry
                </code>
              </div>
              <span>
                Compatible with <strong>Traccar</strong>, <strong>Samsara</strong>,{" "}
                <strong>Geotab</strong>, <strong>Wialon</strong>, &amp; Driver PWA
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
