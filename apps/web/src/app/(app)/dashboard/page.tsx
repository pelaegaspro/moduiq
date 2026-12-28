"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  GripVertical,
  Kanban,
  Layers,
  ShieldCheck,
} from "lucide-react";
import { GettingStartedChecklist } from "@/components/dashboard/getting-started-checklist";
import { KpiSparkline } from "@/components/dashboard/kpi-sparkline";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useMe } from "@/hooks/use-me";
import {
  getUserView,
  listLeads,
  listTasks,
  putUserView,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";
import { resolveSectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

type KpiId = "leads_total" | "ai_qualified" | "pipeline_aed" | "tasks_due";
type WidgetId = "permissions" | "modules";

const DEFAULT_KPI_ORDER: KpiId[] = [
  "leads_total",
  "ai_qualified",
  "pipeline_aed",
  "tasks_due",
];
const DEFAULT_WIDGET_ORDER: WidgetId[] = ["permissions", "modules"];

function normalizeOrder<T extends string>(raw: unknown, fallback: T[]): T[] {
  if (!Array.isArray(raw)) return fallback;
  const set = new Set<T>(fallback);
  const picked: T[] = [];
  for (const item of raw) {
    if (typeof item === "string" && set.has(item as T) && !picked.includes(item as T)) {
      picked.push(item as T);
    }
  }
  for (const item of fallback) {
    if (!picked.includes(item)) picked.push(item);
  }
  return picked;
}

export default function DashboardPage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const [saveNote, setSaveNote] = React.useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const leadsQuery = useQuery({ queryKey: ["leads"], queryFn: () => listLeads() });
  const tasksQuery = useQuery({ queryKey: ["tasks"], queryFn: () => listTasks() });
  const layoutQuery = useQuery({
    queryKey: ["user-view", "dashboard_layout"],
    queryFn: () => getUserView("dashboard_layout"),
  });

  const kpiOrder = React.useMemo(
    () =>
      normalizeOrder<KpiId>(
        layoutQuery.data?.layout_json.kpi_order,
        DEFAULT_KPI_ORDER
      ),
    [layoutQuery.data]
  );

  const widgetOrder = React.useMemo(
    () =>
      normalizeOrder<WidgetId>(
        layoutQuery.data?.layout_json.widget_order,
        DEFAULT_WIDGET_ORDER
      ),
    [layoutQuery.data]
  );

  const saveLayoutMutation = useMutation({
    mutationFn: (next: { kpi_order: KpiId[]; widget_order: WidgetId[] }) =>
      putUserView("dashboard_layout", next),
    onMutate: async (next) => {
      await queryClient.cancelQueries({
        queryKey: ["user-view", "dashboard_layout"],
      });
      const previous = queryClient.getQueryData([
        "user-view",
        "dashboard_layout",
      ]);
      queryClient.setQueryData(["user-view", "dashboard_layout"], {
        view_key: "dashboard_layout",
        layout_json: next,
        updated_at: new Date().toISOString(),
      });
      setSaveNote("Saving layout…");
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["user-view", "dashboard_layout"], ctx.previous);
      }
      setSaveNote("Failed to save layout");
    },
    onSuccess: () => {
      setSaveNote("Layout saved");
      setTimeout(() => setSaveNote(null), 2200);
    },
  });

  const leads = leadsQuery.data ?? [];
  const tasks = tasksQuery.data ?? [];
  const manifest = resolveSectorManifest(me);
  const aiQualifiedCount = leads.filter(
    (l) => l.stage === "qualified" || (l.ai_score ?? 0) >= 70
  ).length;
  const openPipelineAed = leads
    .filter((l) => l.stage !== "lost")
    .reduce((sum, l) => sum + (l.estimated_value_aed ?? 0), 0);
  const openTasksCount = tasks.filter((t) => t.status !== "done").length;

  const kpiMeta = (id: KpiId, fallbackLabel: string, fallbackHint: string) => {
    const found = manifest.kpis.find((k) => k.id === id);
    return found ?? { id, label: fallbackLabel, hint: fallbackHint };
  };

  const kpiCards: Record<
    KpiId,
    { label: string; value: string; hint: string; series: { v: number }[] }
  > = {
    leads_total: {
      ...kpiMeta("leads_total", "Total Leads", "Across all pipeline stages"),
      value: String(leads.length),
      series: [{ v: 12 }, { v: 18 }, { v: 14 }, { v: 22 }, { v: 26 }, { v: Math.max(1, leads.length) }],
    },
    ai_qualified: {
      ...kpiMeta("ai_qualified", "Qualified", "Stage qualified or score ≥ 70"),
      value: String(aiQualifiedCount),
      series: [{ v: 5 }, { v: 9 }, { v: 8 }, { v: 13 }, { v: 16 }, { v: Math.max(1, aiQualifiedCount) }],
    },
    pipeline_aed: {
      ...kpiMeta("pipeline_aed", "Open Pipeline (AED)", "Excludes lost deals"),
      value: formatAed(openPipelineAed),
      series: [{ v: 40 }, { v: 48 }, { v: 45 }, { v: 58 }, { v: 62 }, { v: 69 }],
    },
    tasks_due: {
      ...kpiMeta("tasks_due", "Open Follow-ups", "Pending CRM tasks"),
      value: String(openTasksCount),
      series: [{ v: 9 }, { v: 7 }, { v: 11 }, { v: 6 }, { v: 8 }, { v: Math.max(1, openTasksCount) }],
    },
  };

  function handleKpiDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = kpiOrder.indexOf(active.id as KpiId);
    const newIdx = kpiOrder.indexOf(over.id as KpiId);
    if (oldIdx !== -1 && newIdx !== -1) {
      saveLayoutMutation.mutate({
        kpi_order: arrayMove(kpiOrder, oldIdx, newIdx),
        widget_order: widgetOrder,
      });
    }
  }

  function handleWidgetDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = widgetOrder.indexOf(active.id as WidgetId);
    const newIdx = widgetOrder.indexOf(over.id as WidgetId);
    if (oldIdx !== -1 && newIdx !== -1) {
      saveLayoutMutation.mutate({
        kpi_order: kpiOrder,
        widget_order: arrayMove(widgetOrder, oldIdx, newIdx),
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              {me ? me.tenant.name : "Command Dashboard"}
            </h2>
            <Badge variant="outline" className="text-[11px] font-normal">
              {manifest.sector_label}
            </Badge>
            {me && (
              <span className="text-xs text-muted-foreground">
                · {me.role.name}
              </span>
            )}
            {saveNote && (
              <span className="text-xs text-muted-foreground">
                · {saveNote}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Drag any KPI card or widget handle to reorder. Layout saves automatically.
          </p>
          {manifest.compliance_tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {manifest.compliance_tags.map((tag) => (
                <Badge key={tag} variant="secondary" className="h-5 px-2 text-[11px] font-normal">
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <Link
          href="/leads"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <Kanban className="size-3.5" />
          Open {manifest.pipeline_label}
        </Link>
      </div>

      {/* Dismissible onboarding checklist */}
      <GettingStartedChecklist
        me={me}
        manifest={manifest}
        leadsCount={leads.length}
        tasksCount={tasks.length}
      />

      {/* Reorderable KPI Cards */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleKpiDragEnd}
      >
        <SortableContext items={kpiOrder} strategy={rectSortingStrategy}>
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {kpiOrder.map((id) => {
              const kpi = kpiCards[id];
              const accentMap: Record<KpiId, string> = {
                leads_total: "#8470ff",
                ai_qualified: "#3ec972",
                pipeline_aed: "#67bfff",
                tasks_due: "#f0bb33",
              };
              const color = accentMap[id];
              return (
                <SortableCard key={id} id={id}>
                  {(dragHandle) => (
                    <Card className="h-full gap-3 p-4 transition-colors hover:border-primary/40">
                      <CardHeader className="p-0">
                        <div className="flex items-center justify-between gap-2">
                          <CardDescription className="text-xs font-medium text-muted-foreground">
                            {kpi.label}
                          </CardDescription>
                          {dragHandle}
                        </div>
                        <CardTitle className="text-2xl font-semibold tracking-tight tabular-nums">
                          {kpi.value}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-1.5 p-0">
                        <KpiSparkline data={kpi.series} color={color} />
                        <p className="text-xs text-muted-foreground">
                          {kpi.hint}
                        </p>
                      </CardContent>
                    </Card>
                  )}
                </SortableCard>
              );
            })}
          </section>
        </SortableContext>
      </DndContext>

      {/* Reorderable Bottom Widgets */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleWidgetDragEnd}
      >
        <SortableContext items={widgetOrder} strategy={rectSortingStrategy}>
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {widgetOrder.map((id) => (
              <SortableCard key={id} id={id}>
                {(dragHandle) =>
                  id === "permissions" ? (
                    <Card className="h-full py-5">
                      <CardHeader className="px-5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="mb-2 inline-flex size-8 items-center justify-center rounded-md border border-border bg-muted/50">
                            <ShieldCheck className="size-4 text-foreground" />
                          </div>
                          {dragHandle}
                        </div>
                        <CardTitle className="text-sm font-medium">
                          Workspace Overview
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Your account and workspace quick links.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3 px-5 pt-0">
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-md border border-border bg-muted/30 px-3 py-2">
                            <p className="text-[11px] text-muted-foreground">Role</p>
                            <p className="font-medium capitalize text-foreground">
                              {me?.role.name ?? "Owner"}
                            </p>
                          </div>
                          <div className="rounded-md border border-border bg-muted/30 px-3 py-2">
                            <p className="text-[11px] text-muted-foreground">Region</p>
                            <p className="font-medium text-foreground">
                              {me?.tenant.default_currency ?? "AED"} · {me?.tenant.timezone ?? "Asia/Dubai"}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Link
                            href="/studio"
                            className="inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-muted"
                          >
                            New Custom Screen
                          </Link>
                          <Link
                            href="/mcp/authorize"
                            className="inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-muted"
                          >
                            Connect Agent
                          </Link>
                        </div>
                      </CardContent>
                    </Card>
                  ) : (
                    <Card className="h-full py-5">
                      <CardHeader className="px-5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="mb-2 inline-flex size-8 items-center justify-center rounded-md border border-border bg-muted/50">
                            <Layers className="size-4 text-foreground" />
                          </div>
                          {dragHandle}
                        </div>
                        <CardTitle className="text-sm font-medium">
                          Active Modules
                        </CardTitle>
                        <CardDescription className="text-xs">
                          Apps and modules enabled in this workspace.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-2 px-5 pt-0">
                        {me?.active_modules.map((mod) => (
                          <div
                            key={mod.id}
                            className="flex items-center justify-between rounded-md border border-border bg-muted/30 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-foreground">
                                {mod.display_name}
                              </p>
                              <p className="text-[11px] capitalize text-muted-foreground">
                                {mod.module_type}
                              </p>
                            </div>
                            <Badge
                              variant="secondary"
                              className="text-[11px] font-normal"
                            >
                              {mod.is_primary_blueprint
                                ? "Primary blueprint"
                                : mod.module_type}
                            </Badge>
                          </div>
                        ))}
                      </CardContent>
                    </Card>
                  )
                }
              </SortableCard>
            ))}
          </section>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function SortableCard({
  id,
  children,
}: {
  id: string;
  children: (dragHandle: React.ReactNode) => React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const handle = (
    <button
      type="button"
      {...attributes}
      {...listeners}
      aria-label={`Reorder ${id}`}
      className="cursor-grab text-muted-foreground/50 hover:text-foreground active:cursor-grabbing"
    >
      <GripVertical className="size-3.5" />
    </button>
  );

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn("h-full", isDragging && "z-10 opacity-70")}
    >
      {children(handle)}
    </div>
  );
}
