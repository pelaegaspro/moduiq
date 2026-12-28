"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Database, Loader2, Play, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  getTenantDatabaseSettings,
  runReadOnlySql,
  updateTenantDatabaseSettings,
  type ReadOnlySqlResponse,
} from "@/lib/api-client";

const DATABASE_TOOLS_DISABLED = true;

const PRESET_QUERIES = [
  {
    label: "Top Deals (AED)",
    sql: "SELECT full_name, company_name, stage, estimated_value_aed FROM crm.leads WHERE deleted_at IS NULL ORDER BY estimated_value_aed DESC LIMIT 20",
  },
  {
    label: "Leads by Source",
    sql: "SELECT source, COUNT(*) AS total, SUM(estimated_value_aed) AS total_aed FROM crm.leads WHERE deleted_at IS NULL GROUP BY source ORDER BY total DESC",
  },
  {
    label: "Fulfillment Queue",
    sql: "SELECT order_number, customer_name, warehouse_zone, shelf_bin, status, vehicle_code FROM crm.fulfillment_orders WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 20",
  },
];

export default function DatabaseSettingsPage() {
  const queryClient = useQueryClient();
  const [dbUrl, setDbUrl] = React.useState("");
  const [copyExisting, setCopyExisting] = React.useState(true);
  const [saveMsg, setSaveMsg] = React.useState<string | null>(null);
  const [saveErr, setSaveErr] = React.useState<string | null>(null);

  const [sqlText, setSqlText] = React.useState(PRESET_QUERIES[0]!.sql);
  const [sqlResult, setSqlResult] = React.useState<ReadOnlySqlResponse | null>(null);
  const [sqlErr, setSqlErr] = React.useState<string | null>(null);

  const dbQuery = useQuery({
    queryKey: ["tenant-database-settings"],
    queryFn: getTenantDatabaseSettings,
  });

  const switchModeMutation = useMutation({
    mutationFn: (input: { db_mode: "shared" | "dedicated"; database_url?: string; copy_existing_data?: boolean }) =>
      updateTenantDatabaseSettings(input),
    onSuccess: (res) => {
      setSaveErr(null);
      if (res.db_mode === "dedicated") {
        const c = res.copied;
        setSaveMsg(
          c
            ? `Dedicated database connected! Copied ${c.leads} leads, ${c.tasks} tasks, ${c.quotations} quotes, and ${c.fulfillment_orders} orders.`
            : "Dedicated database connected and encrypted!"
        );
      } else {
        setSaveMsg("Switched back to ModuIQ Shared Database.");
      }
      setDbUrl("");
      void queryClient.invalidateQueries({ queryKey: ["tenant-database-settings"] });
    },
    onError: (err: Error) => {
      setSaveMsg(null);
      setSaveErr(err.message);
    },
  });

  const sqlMutation = useMutation({
    mutationFn: () => runReadOnlySql(sqlText),
    onSuccess: (res) => {
      setSqlErr(null);
      setSqlResult(res);
    },
    onError: (err: Error) => {
      setSqlErr(err.message);
    },
  });

  const currentMode = dbQuery.data?.db_mode ?? "shared";

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Database className="size-5 text-primary" />
          <h2 className="text-xl font-semibold tracking-tight">Database &amp; SQL Explorer</h2>
          <Badge variant={currentMode === "dedicated" ? "default" : "secondary"} className="text-[11px] capitalize">
            {currentMode} DB
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Choose between ModuIQ&apos;s managed Shared Database or connect your own Dedicated PostgreSQL / Neon database.
        </p>
      </div>

      {DATABASE_TOOLS_DISABLED && (
        <div
          role="status"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400"
        >
          Dedicated database mode and Read-Only SQL Explorer are temporarily disabled while we finish data migration and query isolation testing. Shared database mode remains active.
        </div>
      )}

      {/* Mode Selection Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">Storage Mode</CardTitle>
          <CardDescription className="text-xs">
            Shared mode is managed automatically. Dedicated mode routes all your workspace queries to your own database.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className={`rounded-lg border p-3.5 space-y-2 ${currentMode === "shared" ? "border-primary bg-primary/5" : "border-border"}`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold">Shared Managed DB</span>
                {currentMode === "shared" && (
                  <span className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    Active
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Zero setup. Isolated per company using strict Row-Level Security. Automatic upgrades.
              </p>
              {currentMode === "dedicated" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  disabled={switchModeMutation.isPending}
                  onClick={() => switchModeMutation.mutate({ db_mode: "shared" })}
                >
                  Switch to Shared DB
                </Button>
              )}
            </div>

            <div className={`rounded-lg border p-3.5 space-y-2 ${currentMode === "dedicated" ? "border-primary bg-primary/5" : "border-border"}`}>
              <div className="flex items-center justify-between">
                <span className="font-semibold">Dedicated Private DB (BYOD)</span>
                {currentMode === "dedicated" && (
                  <span className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    Connected
                  </span>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Connect your own Neon or PostgreSQL database. Encrypted with AES-256-GCM at rest.
              </p>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <Label className="text-xs">Connect / Update Dedicated PostgreSQL URL</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                type="password"
                placeholder="postgres://user:password@your-neon-host/dbname?sslmode=require"
                value={dbUrl}
                disabled={DATABASE_TOOLS_DISABLED}
                onChange={(e) => setDbUrl(e.target.value)}
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button
                size="sm"
                className="h-8 text-xs"
                disabled={DATABASE_TOOLS_DISABLED || !dbUrl.trim() || switchModeMutation.isPending}
                onClick={() =>
                  switchModeMutation.mutate({
                    db_mode: "dedicated",
                    database_url: dbUrl.trim(),
                    copy_existing_data: copyExisting,
                  })
                }
              >
                {switchModeMutation.isPending ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-1.5 size-3.5" />
                )}
                Test &amp; Connect Dedicated DB
              </Button>
            </div>
            <label className={`flex items-center gap-2 text-[11px] text-muted-foreground select-none ${DATABASE_TOOLS_DISABLED ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
              <input
                type="checkbox"
                checked={copyExisting}
                disabled={DATABASE_TOOLS_DISABLED}
                onChange={(e) => setCopyExisting(e.target.checked)}
                className="size-3.5 rounded border-input"
              />
              Copy my existing CRM data (leads, tasks, quotes, and fulfillment orders) from Shared DB
            </label>
            {saveMsg && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5" /> {saveMsg}
              </div>
            )}
            {saveErr && (
              <div className="text-[11px] text-destructive">{saveErr}</div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Safe Read-Only SQL Explorer */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-semibold">Read-Only SQL Explorer</CardTitle>
              <CardDescription className="text-xs">
                Run custom SELECT reports safely against your active workspace database (max 100 rows).
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_QUERIES.map((p) => (
                <Button
                  key={p.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={DATABASE_TOOLS_DISABLED}
                  onClick={() => setSqlText(p.sql)}
                >
                  {p.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <Textarea
            rows={4}
            value={sqlText}
            readOnly={DATABASE_TOOLS_DISABLED}
            onChange={(e) => setSqlText(e.target.value)}
            className="font-mono text-xs"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">
              Write/DDL queries (INSERT, UPDATE, DELETE, DROP) are automatically blocked.
            </span>
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={DATABASE_TOOLS_DISABLED || !sqlText.trim() || sqlMutation.isPending}
              onClick={() => sqlMutation.mutate()}
            >
              {sqlMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              Run Query
            </Button>
          </div>

          {sqlErr && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
              {sqlErr}
            </div>
          )}

          {sqlResult && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-muted/50 text-muted-foreground">
                  <tr>
                    {sqlResult.columns.map((col) => (
                      <th key={col} className="px-3 py-2 font-medium">{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sqlResult.rows.length === 0 ? (
                    <tr>
                      <td colSpan={Math.max(1, sqlResult.columns.length)} className="px-3 py-4 text-center text-muted-foreground">
                        0 rows returned.
                      </td>
                    </tr>
                  ) : (
                    sqlResult.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-muted/20">
                        {sqlResult.columns.map((col) => (
                          <td key={col} className="px-3 py-1.5 font-mono">
                            {row[col] === null || row[col] === undefined ? "—" : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
