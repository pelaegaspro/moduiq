"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Gauge,
  LayoutDashboard,
  Loader2,
  MapPin,
  Navigation,
  Package,
  Radio,
  ShieldCheck,
  Truck,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getPublicTracking } from "@/lib/api-client";
import { getSession } from "@/lib/auth-session";
import { cn } from "@/lib/utils";

const FleetMap = dynamic(
  () => import("@/components/fleet/fleet-map").then((m) => m.FleetMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[500px] items-center justify-center rounded-xl border border-border bg-slate-950 text-xs text-slate-400">
        <Loader2 className="mr-2 size-4 animate-spin" /> Loading live satellite map…
      </div>
    ),
  }
);

const MILESTONES = [
  { key: "queued", label: "Order Confirmed", desc: "Received at fulfillment hub", icon: Package },
  { key: "picking", label: "Picking Items", desc: "Selected from warehouse bin", icon: Clock },
  { key: "packed", label: "Packed & Sealed", desc: "Quality checked for dispatch", icon: ShieldCheck },
  { key: "dispatched", label: "Out for Delivery", desc: "Live GPS tracking active", icon: Truck },
  { key: "delivered", label: "Delivered", desc: "Handed to recipient", icon: CheckCircle2 },
];

export default function PublicTrackingPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-5 animate-spin" /> Loading your live delivery status…
        </div>
      }
    >
      <PublicTrackingContent />
    </React.Suspense>
  );
}

function formatArrivalTime(etaMinutes: number | null): string {
  if (etaMinutes === null) return "Updating…";
  const d = new Date(Date.now() + etaMinutes * 60_000);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function driverInitials(name: string | null): string {
  if (!name) return "MD";
  const parts = name.trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function PublicTrackingContent() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  const [isStaff, setIsStaff] = React.useState(false);

  React.useEffect(() => {
    setIsStaff(Boolean(getSession()?.accessToken));
  }, []);

  const trackingQuery = useQuery({
    queryKey: ["public-tracking", token],
    queryFn: () => getPublicTracking(token),
    enabled: token.length >= 16,
    refetchInterval: 3000,
    retry: 1,
  });

  if (trackingQuery.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading your live delivery status…
      </div>
    );
  }

  if (trackingQuery.isError || !trackingQuery.data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md text-center">
          <CardHeader>
            <Package className="mx-auto mb-2 size-8 text-muted-foreground" />
            <CardTitle className="text-base">Tracking link unavailable</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            This tracking link may be invalid or expired. Please check the link sent in your order confirmation.
          </CardContent>
        </Card>
      </div>
    );
  }

  const order = trackingQuery.data;
  const stageIdx = Math.max(
    0,
    MILESTONES.findIndex((m) => m.key === order.status)
  );
  const mapOrder = {
    id: order.order_number,
    vehicle_code: order.vehicle_code,
    vehicle_type: order.vehicle_type,
    order_number: order.order_number,
    status: order.status,
    speed_kmh: order.speed_kmh,
    lat: order.lat,
    lng: order.lng,
    heading: order.heading,
    stops_away: order.stops_away,
  };

  return (
    <div className="flex min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* Left Navigation Sidebar (shown when viewed by signed-in staff) */}
      {isStaff && (
        <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-card md:flex">
          <div className="flex h-14 items-center gap-2.5 border-b border-border px-4">
            <div className="flex size-7 items-center justify-center rounded-md bg-sky-600 text-xs font-bold text-white">
              M
            </div>
            <span className="text-sm font-semibold tracking-tight">ModuIQ</span>
          </div>
          <nav className="flex-1 space-y-1 p-3 text-xs">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <LayoutDashboard className="size-4" /> Dashboard
            </Link>
            <Link
              href="/leads"
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Users className="size-4" /> Leads &amp; Pipeline
            </Link>
            <Link
              href="/stockroom"
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Package className="size-4" /> Stockroom
            </Link>
            <Link
              href="/fleet"
              className="flex items-center gap-2.5 rounded-md px-3 py-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Truck className="size-4" /> Fleet Dispatch
            </Link>
            <div className="flex items-center gap-2.5 rounded-md bg-sky-500/10 px-3 py-2 font-medium text-sky-600 dark:text-sky-400">
              <Navigation className="size-4" /> Live Tracking
            </div>
          </nav>
        </aside>
      )}

      <div className="flex-1 min-w-0">
      {/* Clean Brand Header */}
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            {isStaff && (
              <Link href="/fleet">
                <Button size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
                  <ArrowLeft className="size-3.5" /> Back to Fleet
                </Button>
              </Link>
            )}
            <div className="flex size-8 items-center justify-center rounded-lg bg-sky-600 text-white shadow-sm">
              <Navigation className="size-4" />
            </div>
            <div>
              <div className="text-sm font-semibold leading-none tracking-tight">
                ModuIQ Live Delivery
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                Order {order.order_number}
              </div>
            </div>
          </div>
          <Badge
            variant={order.status === "delivered" ? "secondary" : "outline"}
            className={cn(
              "gap-1.5 px-2.5 py-1 text-[11px] font-medium",
              order.status !== "delivered" &&
                "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
            )}
          >
            {order.status === "delivered" ? (
              <>
                <CheckCircle2 className="size-3.5 text-emerald-500" /> Delivered
              </>
            ) : (
              <>
                <Radio className="size-3 animate-pulse" /> Live · 3s GPS
              </>
            )}
          </Badge>
        </div>
      </header>

      {/* Main Two-Column Tracking Experience */}
      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-4 py-5 sm:px-6 lg:grid-cols-12">
        {/* LEFT: Big Hero Live Map */}
        <section className="space-y-4 lg:col-span-8">
          <FleetMap
            orders={[mapOrder]}
            selectedOrder={mapOrder}
            pings={Array.isArray(order.pings) ? order.pings : []}
            heightClass="h-[520px]"
          />

          {/* Compact Map Legend & Telemetry Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-xs shadow-sm">
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-5 rounded-full bg-emerald-500" /> Completed path
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-5 rounded-full bg-sky-400" /> Remaining route
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-emerald-500" /> Drop-off
              </span>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-medium">
              <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                <Gauge className="size-3.5" /> {order.speed_kmh ?? 0} km/h
              </span>
              <span className="text-muted-foreground">
                Updated{" "}
                {order.last_ping_at
                  ? new Date(order.last_ping_at).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                      second: "2-digit",
                    })
                  : "just now"}
              </span>
            </div>
          </div>
        </section>

        {/* RIGHT: Amazon-Style ETA Card + Courier + Timeline */}
        <aside className="space-y-4 lg:col-span-4">
          {/* Primary ETA / Stops Hero Card */}
          <Card className="overflow-hidden border-border shadow-sm">
            <div
              className={cn(
                "px-5 py-4 text-white",
                order.status === "delivered"
                  ? "bg-gradient-to-br from-emerald-600 to-teal-700"
                  : "bg-gradient-to-br from-sky-600 to-blue-700"
              )}
            >
              <div className="text-[11px] font-medium uppercase tracking-wider text-white/80">
                {order.status === "delivered" ? "Delivery complete" : "Estimated arrival"}
              </div>
              <div className="mt-1 text-3xl font-bold tracking-tight">
                {order.status === "delivered"
                  ? "Delivered"
                  : typeof order.stops_away === "number" && order.stops_away > 0
                  ? `${order.stops_away} stop${order.stops_away === 1 ? "" : "s"} away`
                  : order.eta_minutes !== null
                  ? `${order.eta_minutes} min`
                  : "On the way"}
              </div>
              <div className="mt-1 text-xs text-white/90">
                {order.status === "delivered"
                  ? order.proof_of_delivery_note ?? "Handed directly to recipient"
                  : `Arriving by ${formatArrivalTime(order.eta_minutes)} · ${
                      order.route_name ?? "Express delivery route"
                    }`}
              </div>
            </div>

            {/* Courier Profile */}
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-sky-600">
                  {driverInitials(order.driver_name)}
                </div>
                <div>
                  <div className="text-sm font-semibold leading-tight">
                    {order.driver_name ?? "Assigned Courier"}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Vehicle <span className="font-mono font-medium text-foreground">{order.vehicle_code ?? "DXB-204"}</span>
                  </div>
                </div>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {order.pings.length} GPS pings
              </Badge>
            </CardContent>
          </Card>

          {/* Vertical Delivery Timeline */}
          <Card className="shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <MapPin className="size-4 text-sky-500" /> Delivery Progress
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-2">
              <ol className="relative space-y-4">
                {MILESTONES.map((step, idx) => {
                  const Icon = step.icon;
                  const done = idx <= stageIdx;
                  const current = idx === stageIdx;
                  const isLast = idx === MILESTONES.length - 1;
                  return (
                    <li key={step.key} className="relative flex items-start gap-3">
                      {!isLast && (
                        <span
                          className={cn(
                            "absolute left-[13px] top-7 h-7 w-0.5",
                            idx < stageIdx ? "bg-emerald-500" : "bg-border"
                          )}
                        />
                      )}
                      <div
                        className={cn(
                          "relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border-2",
                          done
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-border bg-background text-muted-foreground",
                          current && "ring-4 ring-emerald-500/20"
                        )}
                      >
                        <Icon className="size-3.5" />
                      </div>
                      <div className="pt-0.5">
                        <div
                          className={cn(
                            "text-xs font-semibold leading-tight",
                            done ? "text-foreground" : "text-muted-foreground"
                          )}
                        >
                          {step.label}
                          {current && order.status !== "delivered" && (
                            <span className="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {step.desc}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </CardContent>
          </Card>
        </aside>
      </main>
      </div>
    </div>
  );
}
