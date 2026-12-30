"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bike,
  Box,
  Car,
  CheckCircle2,
  Loader2,
  PackageCheck,
  Plus,
  Printer,
  Sparkles,
  Truck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createFulfillmentOrder,
  listFulfillmentOrders,
  seedSampleOperations,
  updateFulfillmentOrder,
  type FulfillmentOrderDto,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";
import { cn } from "@/lib/utils";

const VEHICLE_MODEL_OPTIONS: Array<{
  key: "car" | "van" | "truck" | "bike" | "arrow";
  label: string;
}> = [
  { key: "car", label: "Car" },
  { key: "van", label: "Van" },
  { key: "truck", label: "Truck" },
  { key: "bike", label: "Bike" },
  { key: "arrow", label: "Arrow" },
];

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
  const [showCreate, setShowCreate] = React.useState(false);
  const [newCustomer, setNewCustomer] = React.useState("");
  const [newZone, setNewZone] = React.useState("Fast-Pick A");
  const [newBin, setNewBin] = React.useState("A-08");
  const [newItems, setNewItems] = React.useState(2);
  const [newValue, setNewValue] = React.useState(12500);
  const [newVehicleType, setNewVehicleType] = React.useState<"car" | "van" | "truck" | "bike" | "arrow">("van");

  const ordersQuery = useQuery({
    queryKey: ["fulfillment-orders"],
    queryFn: listFulfillmentOrders,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createFulfillmentOrder({
        customer_name: newCustomer.trim(),
        warehouse_zone: newZone,
        shelf_bin: newBin,
        items_count: Math.max(1, Number(newItems) || 1),
        order_value_aed: Math.max(0, Number(newValue) || 0),
        vehicle_type: newVehicleType,
      }),
    onSuccess: (created) => {
      setShowCreate(false);
      setNewCustomer("");
      setSelectedId(created.id);
      void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
    },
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
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Stockroom</h2>
            <p className="text-xs text-muted-foreground">
              Manage pick queues, bin allocation, vehicle assignment, and fleet handoff.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/fleet">
              <Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-lg text-xs">
                <Truck className="size-3.5" /> Fleet dispatch
              </Button>
            </Link>
            <Button
              size="sm"
              className="h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setShowCreate((v) => !v)}
            >
              <Plus className="size-3.5" /> New order
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 divide-y divide-border/70 border-t border-border/70 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-muted-foreground">Pick queue</div>
            <div className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{queuedCount}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-muted-foreground">Ready to ship</div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-amber-600 tabular-nums dark:text-amber-400">
              {packedCount}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-muted-foreground">Dispatched</div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-emerald-600 tabular-nums dark:text-emerald-400">
              {dispatchedCount}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[11px] font-medium text-muted-foreground">Pick accuracy</div>
            <div className="mt-1 text-xl font-semibold tracking-tight tabular-nums">98.6%</div>
          </div>
        </div>
      </section>

      {showCreate && (
        <Card className="rounded-xl border-primary/40 bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">New fulfillment order</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Customer name</label>
                <Input
                  value={newCustomer}
                  onChange={(e) => setNewCustomer(e.target.value)}
                  placeholder="Al Noor Medical Group"
                  className="h-9 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Vehicle type</label>
                <Select
                  value={newVehicleType}
                  onValueChange={(v) => {
                    if (v) {
                      setNewVehicleType(v as "car" | "van" | "truck" | "bike" | "arrow");
                    }
                  }}
                >
                  <SelectTrigger className="h-9 w-full rounded-lg text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VEHICLE_MODEL_OPTIONS.map((opt) => (
                      <SelectItem key={opt.key} value={opt.key}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Shelf bin</label>
                <Input
                  value={newBin}
                  onChange={(e) => setNewBin(e.target.value)}
                  className="h-9 rounded-lg font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Order value (AED)</label>
                <Input
                  type="number"
                  value={newValue}
                  onChange={(e) => setNewValue(Number(e.target.value))}
                  className="h-9 rounded-lg text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-8 gap-1.5 rounded-lg text-xs"
                disabled={!newCustomer.trim() || createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                {createMutation.isPending ? "Creating…" : "Create order"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="rounded-xl border-border">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold tabular-nums">Fulfillment queue ({orders.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5 text-xs">
          {ordersQuery.isLoading ? (
            <div className="flex h-40 items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" /> Loading orders…
            </div>
          ) : orders.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                <PackageCheck className="size-5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-foreground">No fulfillment orders yet</div>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Move a deal to Won in your pipeline or load sample operations data.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
                disabled={seedMutation.isPending}
                onClick={() => seedMutation.mutate()}
              >
                <Truck className="size-3.5" />
                {seedMutation.isPending ? "Seeding…" : "Load sample operations"}
              </Button>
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
                    "cursor-pointer space-y-2 rounded-xl border p-3.5 transition-colors",
                    isSelected ? "border-primary/60 bg-muted/40" : "border-border hover:bg-muted/25"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        <span>{ord.customer_name}</span>
                        <Badge variant="outline" className="rounded-md font-mono text-[11px] font-normal">
                          {ord.order_number}
                        </Badge>
                        <Badge variant="outline" className="rounded-md text-[11px] font-normal capitalize">
                          {ord.vehicle_type}
                        </Badge>
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                        {ord.warehouse_zone} · Bin {ord.shelf_bin} · {ord.items_count} items ·{" "}
                        {formatAed(ord.order_value_aed)}
                      </div>
                    </div>
                    <Badge variant="secondary" className="rounded-md text-[11px] font-normal capitalize">
                      {ord.status}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                      <Printer className="size-3.5" /> {ord.tracking_code}
                    </span>
                    {action ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 rounded-lg text-xs"
                        disabled={advanceMutation.isPending}
                        onClick={(e) => {
                          e.stopPropagation();
                          advanceMutation.mutate({ id: ord.id, status: action.next });
                        }}
                      >
                        {action.label} <ArrowRight className="size-3.5" />
                      </Button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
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
  );
}
