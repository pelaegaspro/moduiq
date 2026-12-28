"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Pause, Play, Plus, Trash2, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createWorkflow, deleteWorkflow, listWorkflows, runPendingOutbox, toggleWorkflow } from "@/lib/api-client";

export default function WorkflowsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [trigger, setTrigger] = React.useState("deal.won");
  const [actionType, setActionType] = React.useState("create_task");
  const [actionTitle, setActionTitle] = React.useState("Kickoff onboarding call");
  const [runMsg, setRunMsg] = React.useState<string | null>(null);

  const q = useQuery({ queryKey: ["workflows"], queryFn: listWorkflows });
  const createMut = useMutation({
    mutationFn: () => createWorkflow({ name, trigger_event: trigger, action_type: actionType, action_config: { title: actionTitle } }),
    onSuccess: () => { setOpen(false); setName(""); void qc.invalidateQueries({ queryKey: ["workflows"] }); },
  });
  const toggleMut = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => toggleWorkflow(id, active),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["workflows"] }),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => deleteWorkflow(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["workflows"] }),
  });
  const runMut = useMutation({
    mutationFn: runPendingOutbox,
    onSuccess: (res) => {
      setRunMsg(`Processed ${res.events_processed} event(s), executed ${res.actions_executed} action(s).`);
      setTimeout(() => setRunMsg(null), 4000);
      void qc.invalidateQueries({ queryKey: ["workflows"] });
    },
  });

  const items = q.data ?? [];

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Workflows</h2>
            <p className="text-xs text-muted-foreground">
              Automate tasks, tickets, and timeline entries when CRM events fire.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg text-xs"
              disabled={runMut.isPending}
              onClick={() => runMut.mutate()}
            >
              {runMut.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              Run pending events
            </Button>
            <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setOpen(true)}>
              <Plus className="size-3.5" /> New workflow
            </Button>
          </div>
        </div>
      </section>

      {runMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" /> {runMsg}
        </div>
      )}

      {q.isLoading ? (
        <div className="flex h-36 items-center justify-center rounded-xl border border-border bg-card text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading workflows…
        </div>
      ) : items.length === 0 ? (
        <Card className="rounded-xl border-border">
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
              <Zap className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-foreground">No workflows yet</div>
              <p className="max-w-sm text-xs text-muted-foreground">
                Automate follow-ups whenever deals close, companies are added, or tickets arrive.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setOpen(true)}
            >
              <Plus className="size-3.5" /> Create first workflow
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {items.map((w) => (
            <Card key={w.id} className="rounded-xl border-border">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-sm font-semibold">{w.name}</CardTitle>
                    <span
                      className={
                        w.is_active
                          ? "rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                          : "rounded-md border border-border bg-muted/30 px-2 py-0.5 text-[11px] font-normal text-muted-foreground"
                      }
                    >
                      {w.is_active ? "Active" : "Paused"}
                    </span>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 rounded-lg"
                      aria-label={w.is_active ? "Pause workflow" : "Resume workflow"}
                      onClick={() => toggleMut.mutate({ id: w.id, active: !w.is_active })}
                    >
                      {w.is_active ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${w.name}`}
                      onClick={() => delMut.mutate(w.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="rounded-md font-mono text-[11px] font-normal">
                    If {w.trigger_event}
                  </Badge>
                  <span className="text-muted-foreground">→</span>
                  <Badge variant="outline" className="rounded-md font-mono text-[11px] font-normal">
                    Then {w.action_type}
                  </Badge>
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {w.run_count} {w.run_count === 1 ? "run" : "runs"}
                  {w.last_run_at ? ` · Last: ${new Date(w.last_run_at).toLocaleString()}` : ""}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New workflow</DialogTitle>
            <DialogDescription>Automatically execute an action when an event fires.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label>Workflow name</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Auto-onboard won deals"
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>When event</Label>
                <select
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring/40"
                >
                  <option value="deal.won">deal.won</option>
                  <option value="company.created">company.created</option>
                  <option value="ticket.created">ticket.created</option>
                  <option value="marketing.email_sent">marketing.email_sent</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label>Run action</Label>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring/40"
                >
                  <option value="create_task">Create task</option>
                  <option value="create_ticket">Create ticket</option>
                  <option value="log_activity">Log activity</option>
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Action title</Label>
              <Input
                value={actionTitle}
                onChange={(e) => setActionTitle(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              disabled={!name.trim() || createMut.isPending}
              onClick={() => createMut.mutate()}
            >
              Create workflow
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
