"use client";

import { useQuery } from "@tanstack/react-query";
import { Activity, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDeveloperUsage, listDomainEvents } from "@/lib/api-client";

export default function DeveloperMonitoringPage() {
  const usageQuery = useQuery({
    queryKey: ["developer-usage"],
    queryFn: getDeveloperUsage,
  });

  const eventsQuery = useQuery({
    queryKey: ["developer-events"],
    queryFn: listDomainEvents,
  });

  const usage = usageQuery.data;
  const events = eventsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="size-5 text-primary" />
            <h2 className="text-xl font-semibold tracking-tight">Monitoring &amp; App Events</h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Live object usage counts and transactional outbox domain events for webhooks, sequences, and log drains.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 text-xs"
          onClick={() => {
            void usageQuery.refetch();
            void eventsQuery.refetch();
          }}
        >
          <RefreshCw className="size-3.5" /> Refresh
        </Button>
      </div>

      {/* Usage Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Leads &amp; Deals</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{usage?.leads_count ?? "—"}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Companies</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{usage?.companies_count ?? "—"}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Pending Events</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-amber-500">{usage?.events_pending ?? "—"}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Failed Events</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-rose-500">{usage?.events_failed ?? "—"}</div>
          </CardContent>
        </Card>
      </div>

      {/* Domain Events Outbox Table */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-semibold">App Events Outbox ({events.length})</CardTitle>
          <CardDescription className="text-xs">
            Every key CRM mutation emits a transactional event (`deal.won`, `company.created`) for reliable downstream automation.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {eventsQuery.isLoading ? (
            <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" /> Loading events…
            </div>
          ) : events.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No domain events emitted yet. Move a deal to <strong>Won</strong> or create a company to see live events.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Event Type</th>
                    <th className="px-4 py-2 font-medium">Aggregate</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Attempts</th>
                    <th className="px-4 py-2 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {events.map((ev) => (
                    <tr key={ev.id} className="hover:bg-muted/20">
                      <td className="px-4 py-2 font-mono font-medium">{ev.event_type}</td>
                      <td className="px-4 py-2 text-muted-foreground">
                        {ev.aggregate_type} · {ev.aggregate_id.slice(0, 8)}
                      </td>
                      <td className="px-4 py-2">
                        <Badge
                          variant={
                            ev.status === "processed"
                              ? "default"
                              : ev.status === "failed"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[10px] capitalize"
                        >
                          {ev.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 tabular-nums">{ev.attempts}</td>
                      <td className="px-4 py-2 text-muted-foreground">
                        {new Date(ev.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
