"use client";

import * as React from "react";
import {
  Activity,
  Archive,
  Briefcase,
  Building2,
  ClipboardCheck,
  FileText,
  Layers,
  Package,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { ModuleRecordDto } from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";
import type {
  DynamicManifestV2,
  DynamicWidgetDef,
} from "@/lib/dynamic-manifest";

interface WidgetRegistryProps {
  manifest: DynamicManifestV2;
  records: ModuleRecordDto[];
  viewMode?: "table" | "board";
  canDelete?: boolean;
  canRestore?: boolean;
  onStatusChange?: (recordId: string, nextStatus: string) => void;
  onArchive?: (recordId: string) => void;
  onRestore?: (recordId: string) => void;
}

function formatFieldCell(val: unknown, type: string): string {
  if (val === undefined || val === null || val === "") return "—";
  if (type === "currency_aed") {
    const num = Number(val);
    return Number.isFinite(num) ? formatAed(num) : String(val);
  }
  if (type === "boolean") {
    return val ? "Yes" : "No";
  }
  return String(val);
}

export function ModuleIcon({
  name,
  className,
}: {
  name?: string;
  className?: string;
}) {
  switch (name) {
    case "shield_alert":
      return <ShieldAlert className={className} />;
    case "clipboard_check":
      return <ClipboardCheck className={className} />;
    case "file_text":
      return <FileText className={className} />;
    case "activity":
      return <Activity className={className} />;
    case "briefcase":
      return <Briefcase className={className} />;
    case "package":
      return <Package className={className} />;
    case "building":
      return <Building2 className={className} />;
    case "sparkles":
      return <Sparkles className={className} />;
    default:
      return <Layers className={className} />;
  }
}

/**
 * Static declarative widget renderer for ModuIQ v2.0 JSONB manifests.
 * Never executes dynamic JS/HTML or mutates source files (`AGENTS.md` Rule 4).
 */
export function DynamicWidgetRenderer({
  manifest,
  records,
  viewMode = "table",
  canDelete = false,
  canRestore = false,
  onStatusChange,
  onArchive,
  onRestore,
}: WidgetRegistryProps) {
  const activeRecords = React.useMemo(
    () => records.filter((r) => !r.deleted_at),
    [records]
  );

  const kpiWidgets = manifest.widgets.filter((w) => w.type === "kpi_card");
  const chartWidgets = manifest.widgets.filter(
    (w) => w.type === "chart_bar" || w.type === "status_summary"
  );
  const hasBoard = manifest.widgets.some((w) => w.type === "kanban_board");

  const statusLabelMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of manifest.statuses) map[s.key] = s.label;
    return map;
  }, [manifest.statuses]);

  const statusChartData = React.useMemo(
    () =>
      manifest.statuses.map((s) => ({
        status: s.label,
        count: activeRecords.filter((r) => r.status === s.key).length,
      })),
    [manifest.statuses, activeRecords]
  );

  return (
    <div className="space-y-5">
      {/* KPI cards */}
      {kpiWidgets.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {kpiWidgets.map((w) => (
            <KpiWidgetCard key={w.id} widget={w} records={activeRecords} />
          ))}
        </div>
      )}

      {/* Declarative Recharts bar chart */}
      {chartWidgets.length > 0 && (
        <div className="grid grid-cols-1 gap-4">
          {chartWidgets.map((w) => (
            <Card key={w.id}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium">{w.title}</CardTitle>
                <CardDescription className="text-xs">
                  Entries by status
                </CardDescription>
              </CardHeader>
              <CardContent className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusChartData}>
                    <XAxis
                      dataKey="status"
                      tick={{ fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={28}
                    />
                    <Tooltip />
                    <Bar
                      dataKey="count"
                      fill="currentColor"
                      className="fill-primary"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Table or Status Board view */}
      {viewMode === "board" && hasBoard ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {manifest.statuses.map((st) => {
            const colRecords = activeRecords.filter((r) => r.status === st.key);
            return (
              <div
                key={st.key}
                className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground">
                    {st.label}
                  </span>
                  <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                    {colRecords.length}
                  </Badge>
                </div>
                <div className="space-y-2">
                  {colRecords.length === 0 ? (
                    <p className="rounded border border-dashed border-border px-2 py-4 text-center text-[11px] text-muted-foreground">
                      Empty
                    </p>
                  ) : (
                    colRecords.map((rec) => (
                      <Card key={rec.id} className="gap-2 p-3">
                        <p className="text-xs font-medium text-foreground">
                          {rec.title}
                        </p>
                        <div className="space-y-0.5 text-[11px] text-muted-foreground">
                          {manifest.fields.slice(0, 2).map((f) => (
                            <div key={f.key} className="flex justify-between gap-2">
                              <span>{f.label}</span>
                              <span className="truncate font-mono text-foreground">
                                {formatFieldCell(rec.data_json[f.key], f.type)}
                              </span>
                            </div>
                          ))}
                        </div>
                        {onStatusChange && (
                          <select
                            value={rec.status}
                            onChange={(e) => onStatusChange(rec.id, e.target.value)}
                            className="mt-1 flex h-7 w-full rounded border border-input bg-background px-2 text-[11px] outline-none"
                          >
                            {manifest.statuses.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </Card>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 font-medium">Title</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  {manifest.fields.map((f) => (
                    <th key={f.key} className="px-3 py-2.5 font-medium">
                      {f.label}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {records.length === 0 ? (
                  <tr>
                    <td
                      colSpan={manifest.fields.length + 3}
                      className="px-4 py-10 text-center text-muted-foreground"
                    >
                      No entries yet. Click New entry to add one.
                    </td>
                  </tr>
                ) : (
                  records.map((rec) => (
                    <tr key={rec.id} className="hover:bg-muted/25">
                      <td className="px-3 py-2 font-medium text-foreground">
                        {rec.title}
                        {rec.deleted_at && (
                          <Badge
                            variant="secondary"
                            className="ml-2 h-4 px-1.5 text-[10px] font-normal"
                          >
                            Archived
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {onStatusChange && !rec.deleted_at ? (
                          <select
                            value={rec.status}
                            onChange={(e) => onStatusChange(rec.id, e.target.value)}
                            className="h-7 rounded border border-input bg-background px-1.5 text-[11px] outline-none"
                          >
                            {manifest.statuses.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Badge variant="outline" className="text-[10px] font-normal">
                            {statusLabelMap[rec.status] ?? rec.status}
                          </Badge>
                        )}
                      </td>
                      {manifest.fields.map((f) => (
                        <td
                          key={f.key}
                          className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-muted-foreground"
                        >
                          {formatFieldCell(rec.data_json[f.key], f.type)}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right">
                        {rec.deleted_at ? (
                          canRestore && onRestore ? (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => onRestore(rec.id)}
                            >
                              <RotateCcw className="size-3" />
                              Restore
                            </Button>
                          ) : null
                        ) : canDelete && onArchive ? (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            aria-label="Archive record"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => onArchive(rec.id)}
                          >
                            <Archive className="size-3.5" />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiWidgetCard({
  widget,
  records,
}: {
  widget: DynamicWidgetDef;
  records: ModuleRecordDto[];
}) {
  let display = String(records.length);
  if (widget.metric === "field_equals" && widget.field) {
    const rawTarget = String(widget.value ?? "").toLowerCase();
    const targets = rawTarget.split(",").map((s) => s.trim()).filter(Boolean);
    if (
      widget.field === "severity" &&
      rawTarget === "critical" &&
      widget.title.toLowerCase().includes("high") &&
      !targets.includes("high")
    ) {
      targets.push("high");
    }
    const cnt = records.filter((r) => {
      const fieldVal =
        widget.field === "status" ? r.status : r.data_json[widget.field!];
      return targets.includes(String(fieldVal ?? "").toLowerCase());
    }).length;
    display = String(cnt);
  } else if (widget.metric === "sum_currency" && widget.field) {
    const sum = records.reduce((acc, r) => {
      const n = Number(r.data_json[widget.field!]);
      return Number.isFinite(n) ? acc + n : acc;
    }, 0);
    display = formatAed(sum);
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription className="text-xs">{widget.title}</CardDescription>
        <CardTitle className="font-mono text-2xl tabular-nums">{display}</CardTitle>
      </CardHeader>
    </Card>
  );
}
