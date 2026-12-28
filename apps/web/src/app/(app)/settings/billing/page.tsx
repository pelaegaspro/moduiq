"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Check,
  Cpu,
  CreditCard,
  HardDrive,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  fetchAuditLogs,
  fetchBilling,
  listPendingActions,
  resolvePendingAction,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";

function pctOf(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function BillingPage() {
  const queryClient = useQueryClient();

  const billingQuery = useQuery({
    queryKey: ["billing"],
    queryFn: fetchBilling,
  });

  const auditQuery = useQuery({
    queryKey: ["audit-logs"],
    queryFn: () => fetchAuditLogs(50),
    retry: false,
  });

  const pendingQuery = useQuery({
    queryKey: ["pending-actions"],
    queryFn: listPendingActions,
    retry: false,
  });

  const resolveMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approved" | "rejected" }) =>
      resolvePendingAction(id, decision),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["pending-actions"] });
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
    },
  });

  const billing = billingQuery.data;
  const pendingItems = (pendingQuery.data ?? []).filter((p) => p.status === "pending");

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight">Billing &amp; Audit</h2>
              {billing && (
                <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium capitalize text-foreground">
                  {billing.plan_code} · {billing.status}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Track plan usage, storage limits, pending approvals, and activity history.
            </p>
          </div>
          {billing && (
            <div className="text-right">
              <p className="text-[11px] font-medium text-muted-foreground">Monthly plan</p>
              <p className="text-lg font-semibold tabular-nums">
                {billing.monthly_price_amount > 0
                  ? `${formatAed(billing.monthly_price_amount)}/mo`
                  : "AED 0/mo"}
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Plan summary + Quota bars */}
      {billingQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-xl border border-border bg-card py-12 text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading plan quotas…
        </div>
      ) : billingQuery.isError ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
          Failed to load billing: {billingQuery.error.message}
        </div>
      ) : billing ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <Card className="rounded-xl border-border">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <CreditCard className="size-3.5" />
                Current plan
              </CardDescription>
              <CardTitle className="text-xl capitalize">
                {billing.plan_code}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {billing.monthly_price_amount > 0
                ? `${formatAed(billing.monthly_price_amount)} / month (excl. 5% VAT)`
                : "AED 0 / month · Starter tier"}
            </CardContent>
          </Card>

          <QuotaCard
            icon={Users}
            label="Active Seats"
            used={billing.seats.used}
            limit={billing.seats.limit}
          />
          <QuotaCard
            icon={Cpu}
            label="AI Tokens"
            used={billing.ai_tokens.used}
            limit={billing.ai_tokens.limit}
          />
          <QuotaCard
            icon={Activity}
            label="Workflow Executions"
            used={billing.workflow_executions.used}
            limit={billing.workflow_executions.limit}
          />
          <Card className="rounded-xl border-border">
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <HardDrive className="size-3.5" />
                Storage
              </CardDescription>
              <CardTitle className="font-mono text-lg tabular-nums">
                {formatBytes(billing.storage.used)}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  / {formatBytes(billing.storage.limit)}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${pctOf(billing.storage.used, billing.storage.limit)}%` }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground tabular-nums">
                {pctOf(billing.storage.used, billing.storage.limit)}% used
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* HITL Pending Approvals Queue */}
      {!pendingQuery.isError && (
        <section className="space-y-2.5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-4 text-muted-foreground" />
            <h3 className="text-sm font-medium">AI &amp; MCP approval queue</h3>
            <Badge variant="secondary" className="h-5 px-2 text-[11px] font-medium tabular-nums">
              {pendingItems.length} pending
            </Badge>
          </div>
          {pendingQuery.isLoading ? (
            <div className="flex items-center justify-center rounded-xl border border-border bg-card py-8 text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-3.5 animate-spin" />
              Checking approval queue…
            </div>
          ) : pendingItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-6 text-center text-xs text-muted-foreground">
              No pending AI or MCP approvals. Destructive and bulk actions pause here for owner/admin review.
            </div>
          ) : (
            <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
              {pendingItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[11px] font-normal">
                        {item.action_type}
                      </Badge>
                      <Badge variant="secondary" className="text-[11px] font-normal">
                        {item.actor_type}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {item.resource_type}
                        {item.resource_id ? ` · ${item.resource_id}` : ""}
                      </span>
                    </div>
                    {item.reason && (
                      <p className="text-[11px] text-muted-foreground">{item.reason}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-lg text-xs"
                      disabled={resolveMutation.isPending}
                      onClick={() =>
                        resolveMutation.mutate({ id: item.id, decision: "rejected" })
                      }
                    >
                      <X className="size-3.5" />
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      className="h-8 rounded-lg text-xs"
                      disabled={resolveMutation.isPending}
                      onClick={() =>
                        resolveMutation.mutate({ id: item.id, decision: "approved" })
                      }
                    >
                      <Check className="size-3.5" />
                      Approve
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Owner/Admin Audit Logs Table */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-muted-foreground" />
          <h3 className="text-sm font-medium">Audit trail</h3>
          {auditQuery.data && (
            <Badge variant="secondary" className="h-5 px-2 text-[11px] font-medium tabular-nums">
              {auditQuery.data.length} events
            </Badge>
          )}
        </div>

        {auditQuery.isLoading ? (
          <div className="flex items-center justify-center rounded-xl border border-border bg-card py-10 text-xs text-muted-foreground">
            <Loader2 className="mr-2 size-3.5 animate-spin" />
            Loading audit logs…
          </div>
        ) : auditQuery.isError ? (
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
            {auditQuery.error.message}
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Time</th>
                    <th className="px-4 py-3 font-medium">Actor</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Resource</th>
                    <th className="px-4 py-3 font-medium">Reason / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {(auditQuery.data ?? []).length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-8 text-center text-muted-foreground"
                      >
                        No audit events recorded yet.
                      </td>
                    </tr>
                  ) : (
                    auditQuery.data?.map((row) => (
                      <tr key={row.id} className="hover:bg-muted/25">
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {new Date(row.created_at).toLocaleString()}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <Badge variant="secondary" className="text-[11px] font-normal">
                            {row.actor_type}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <Badge
                            variant="outline"
                            className="font-mono text-[11px] font-normal"
                          >
                            {row.action}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                          {row.resource_type}
                        </td>
                        <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                          {row.reason ? `${row.reason} · ` : ""}
                          {JSON.stringify(row.diff_json)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function QuotaCard({
  icon: Icon,
  label,
  used,
  limit,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  used: number;
  limit: number;
}) {
  const pct = pctOf(used, limit);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription className="flex items-center gap-1.5 text-xs">
          <Icon className="size-3.5" />
          {label}
        </CardDescription>
        <CardTitle className="font-mono text-lg tabular-nums">
          {used.toLocaleString()}{" "}
          <span className="text-xs font-normal text-muted-foreground">
            / {limit.toLocaleString()}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-[11px] text-muted-foreground">{pct}% consumed</p>
      </CardContent>
    </Card>
  );
}
