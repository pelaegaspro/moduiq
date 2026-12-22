"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Calendar,
  CheckCircle2,
  Circle,
  Loader2,
  Plus,
  RotateCcw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
import {
  createTask,
  deleteTask,
  listLeads,
  listTasks,
  restoreTask,
  updateTask,
  type TaskDto,
} from "@/lib/api-client";
import { PRIORITY_META, type TaskPriority } from "@/lib/crm-constants";
import { resolveSectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

function localDateIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export default function TasksPage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const manifest = resolveSectorManifest(me);

  const canRestore = Boolean(me?.permissions.includes("tasks:restore"));
  const [statusFilter, setStatusFilter] = React.useState<
    "active" | "all" | "done" | "archived"
  >("active");
  const [assigneeFilter, setAssigneeFilter] = React.useState<"all" | "me">(
    "all"
  );
  const [createOpen, setCreateOpen] = React.useState(false);

  // Create form state
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [leadId, setLeadId] = React.useState("");
  const [priority, setPriority] = React.useState<TaskPriority>("medium");
  const [dueDate, setDueDate] = React.useState(localDateIso());
  const [createError, setCreateError] = React.useState<string | null>(null);

  const tasksQuery = useQuery({
    queryKey: ["tasks", { include_deleted: statusFilter === "archived" }],
    queryFn: () =>
      listTasks(
        statusFilter === "archived" ? { include_deleted: true } : undefined
      ),
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => restoreTask(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  const leadsQuery = useQuery({
    queryKey: ["leads"],
    queryFn: () => listLeads(),
  });

  const toggleMutation = useMutation({
    mutationFn: (task: TaskDto) =>
      updateTask(task.id, { status: task.status === "done" ? "open" : "done" }),
    onMutate: async (task) => {
      await queryClient.cancelQueries({ queryKey: ["tasks"] });
      const previous = queryClient.getQueryData<TaskDto[]>(["tasks"]);
      queryClient.setQueryData<TaskDto[]>(["tasks"], (old) =>
        old
          ? old.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    status: task.status === "done" ? "open" : "done",
                    completed_at:
                      task.status === "done" ? null : new Date().toISOString(),
                  }
                : t
            )
          : []
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["tasks"], ctx.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  const createMutation = useMutation({
    mutationFn: createTask,
    onSuccess: () => {
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setLeadId("");
      setPriority("medium");
      setDueDate(localDateIso());
      setCreateError(null);
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (err: Error) => {
      setCreateError(err.message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTask(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["tasks"] });
      const previous = queryClient.getQueryData<TaskDto[]>(["tasks"]);
      queryClient.setQueryData<TaskDto[]>(["tasks"], (old) =>
        old ? old.filter((t) => t.id !== id) : []
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(["tasks"], ctx.previous);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  const groups = React.useMemo(() => {
    const today = localDateIso();
    const list = (tasksQuery.data ?? []).filter((t) => {
      if (statusFilter === "archived") return t.deleted_at !== null;
      if (t.deleted_at !== null) return false;
      if (statusFilter === "active" && t.status === "done") return false;
      if (statusFilter === "done" && t.status !== "done") return false;
      if (assigneeFilter === "me" && me && t.assigned_to !== me.user.id) {
        return false;
      }
      return true;
    });

    const overdue: TaskDto[] = [];
    const dueToday: TaskDto[] = [];
    const upcoming: TaskDto[] = [];
    const undated: TaskDto[] = [];
    const completed: TaskDto[] = [];

    for (const task of list) {
      if (task.status === "done") {
        completed.push(task);
      } else if (!task.due_date) {
        undated.push(task);
      } else if (task.due_date < today) {
        overdue.push(task);
      } else if (task.due_date === today) {
        dueToday.push(task);
      } else {
        upcoming.push(task);
      }
    }

    return [
      { key: "overdue", label: "Overdue", tone: "text-rose-500", items: overdue },
      { key: "today", label: "Today", tone: "text-foreground", items: dueToday },
      { key: "upcoming", label: "Upcoming", tone: "text-muted-foreground", items: upcoming },
      { key: "undated", label: "No due date", tone: "text-muted-foreground", items: undated },
      { key: "done", label: "Completed", tone: "text-emerald-600 dark:text-emerald-400", items: completed },
    ].filter((g) => g.items.length > 0);
  }, [tasksQuery.data, statusFilter, assigneeFilter, me]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">
              {manifest.tasks_label}
            </h2>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {tasksQuery.data?.filter((t) => t.status !== "done").length ?? 0}{" "}
              open
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Daily action list grouped by due date and filtered by assignee.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-8 items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
            {(
              (canRestore
                ? ["active", "all", "done", "archived"]
                : ["active", "all", "done"]) as ReadonlyArray<
                "active" | "all" | "done" | "archived"
              >
            ).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setStatusFilter(mode)}
                className={cn(
                  "h-7 rounded px-2 font-medium capitalize transition-colors",
                  statusFilter === mode
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          <div className="inline-flex h-8 items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setAssigneeFilter("all")}
              className={cn(
                "h-7 rounded px-2 font-medium transition-colors",
                assigneeFilter === "all"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Everyone
            </button>
            <button
              type="button"
              onClick={() => setAssigneeFilter("me")}
              className={cn(
                "h-7 rounded px-2 font-medium transition-colors",
                assigneeFilter === "me"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Assigned to me
            </button>
          </div>

          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="size-3.5" />
            New task
          </Button>
        </div>
      </div>

      {tasksQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-lg border border-border py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading tasks…
        </div>
      ) : tasksQuery.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
          Failed to load tasks: {tasksQuery.error.message}
        </div>
      ) : groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-16 text-center">
          <p className="text-sm font-medium text-foreground">All caught up</p>
          <p className="text-xs text-muted-foreground">
            No follow-ups match the active filters. Create a task to get started.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <section key={group.key} className="space-y-2">
              <div className="flex items-center gap-2 px-1">
                <h3 className={cn("text-xs font-semibold", group.tone)}>
                  {group.label}
                </h3>
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                  {group.items.length}
                </Badge>
              </div>
              <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {group.items.map((task) => {
                  const done = task.status === "done";
                  const assignedToMe = Boolean(me && task.assigned_to === me.user.id);
                  return (
                    <div
                      key={task.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/30"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <button
                          type="button"
                          onClick={() => toggleMutation.mutate(task)}
                          aria-label={done ? "Mark incomplete" : "Mark complete"}
                          className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
                        >
                          {done ? (
                            <CheckCircle2 className="size-4 text-emerald-500" />
                          ) : (
                            <Circle className="size-4" />
                          )}
                        </button>
                        <div className="min-w-0 space-y-0.5">
                          <p
                            className={cn(
                              "text-xs font-medium text-foreground",
                              done && "text-muted-foreground line-through"
                            )}
                          >
                            {task.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            {task.lead_name && (
                              <Link
                                href="/leads"
                                className="underline-offset-4 hover:text-foreground hover:underline"
                              >
                                Lead: {task.lead_name}
                              </Link>
                            )}
                            {assignedToMe && <span>· Assigned to you</span>}
                            {task.description && (
                              <span className="truncate">· {task.description}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {task.due_date && (
                          <span className="hidden items-center gap-1 font-mono text-[10px] text-muted-foreground sm:inline-flex">
                            <Calendar className="size-3" />
                            {task.due_date}
                          </span>
                        )}
                        <Badge
                          variant="outline"
                          className={cn(
                            "h-5 px-1.5 text-[10px] font-normal",
                            PRIORITY_META[task.priority].className
                          )}
                        >
                          {PRIORITY_META[task.priority].label}
                        </Badge>
                        {task.deleted_at ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={restoreMutation.isPending}
                            onClick={() => restoreMutation.mutate(task.id)}
                          >
                            <RotateCcw className="size-3" />
                            Restore
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => deleteMutation.mutate(task.id)}
                            aria-label="Archive task"
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Archive className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* New Task Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setCreateError(null);
              createMutation.mutate({
                title: title.trim(),
                description: description.trim() || undefined,
                lead_id: leadId || null,
                priority,
                due_date: dueDate || null,
              });
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>New task</DialogTitle>
              <DialogDescription>
                Schedule a follow-up action linked to a lead or workspace item.
              </DialogDescription>
            </DialogHeader>

            {createError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {createError}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="task-title" className="text-xs">
                  Title
                </Label>
                <Input
                  id="task-title"
                  placeholder="Call back about WhatsApp quote"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="task-priority" className="text-xs">
                    Priority
                  </Label>
                  <select
                    id="task-priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="task-due" className="text-xs">
                    Due date
                  </Label>
                  <Input
                    id="task-due"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="task-lead" className="text-xs">
                  Linked lead (optional)
                </Label>
                <select
                  id="task-lead"
                  value={leadId}
                  onChange={(e) => setLeadId(e.target.value)}
                  className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                >
                  <option value="">No linked lead</option>
                  {(leadsQuery.data ?? []).map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.full_name}
                      {lead.company_name ? ` — ${lead.company_name}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="task-desc" className="text-xs">
                  Description
                </Label>
                <Textarea
                  id="task-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Context or follow-up notes…"
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={createMutation.isPending}
              >
                {createMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Create task
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
