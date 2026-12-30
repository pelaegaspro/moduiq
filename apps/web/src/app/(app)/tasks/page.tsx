"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CheckCircle2,
  Circle,
  Loader2,
  Plus,
  RotateCcw,
  Search,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  const [search, setSearch] = React.useState("");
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

  const allVisible = (tasksQuery.data ?? []).filter((t) => t.deleted_at === null);
  const openTotal = allVisible.filter((t) => t.status !== "done").length;
  const todayStr = localDateIso();
  const overdueTotal = allVisible.filter(
    (t) => t.status !== "done" && Boolean(t.due_date) && (t.due_date ?? "") < todayStr
  ).length;
  const dueTodayTotal = allVisible.filter(
    (t) => t.status !== "done" && t.due_date === todayStr
  ).length;

  const qLower = search.trim().toLowerCase();
  const filteredRows = React.useMemo(() => {
    const list = (tasksQuery.data ?? []).filter((t) => {
      if (statusFilter === "archived") return t.deleted_at !== null;
      if (t.deleted_at !== null) return false;
      if (statusFilter === "active" && t.status === "done") return false;
      if (statusFilter === "done" && t.status !== "done") return false;
      if (assigneeFilter === "me" && me && t.assigned_to !== me.user.id) {
        return false;
      }
      if (
        qLower &&
        !t.title.toLowerCase().includes(qLower) &&
        !(t.lead_name ?? "").toLowerCase().includes(qLower) &&
        !(t.description ?? "").toLowerCase().includes(qLower)
      ) {
        return false;
      }
      return true;
    });
    return list;
  }, [tasksQuery.data, statusFilter, assigneeFilter, me, qLower]);

  return (
    <div className="space-y-4">
      {/* Underline Tabs + Compact Metadata Row (no duplicate hero card or fake red/green KPI zeros) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex flex-wrap items-center gap-4">
          <Tabs
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "active" | "all" | "done" | "archived")}
          >
            <TabsList variant="line">
              <TabsTrigger value="active" className="text-xs">
                Active
              </TabsTrigger>
              <TabsTrigger value="all" className="text-xs">
                All
              </TabsTrigger>
              <TabsTrigger value="done" className="text-xs">
                Done
              </TabsTrigger>
              {canRestore && (
                <TabsTrigger value="archived" className="text-xs">
                  Archived
                </TabsTrigger>
              )}
            </TabsList>
          </Tabs>
          <div className="hidden items-center gap-2 text-xs text-muted-foreground tabular-nums md:flex">
            <span>{openTotal} open</span>
            {overdueTotal > 0 && (
              <span className="font-medium text-rose-500">{overdueTotal} overdue</span>
            )}
            {dueTodayTotal > 0 && <span>{dueTodayTotal} due today</span>}
          </div>
        </div>

        <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" />
          New {manifest.tasks_label.toLowerCase().includes("recall") ? "follow-up" : "task"}
        </Button>
      </div>

      {/* Filter bar using Base UI Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="h-8 rounded-lg pl-8 text-xs"
          />
        </div>

        <Tabs
          value={assigneeFilter}
          onValueChange={(v) => setAssigneeFilter(v as "all" | "me")}
        >
          <TabsList className="h-8">
            <TabsTrigger value="all" className="text-xs">
              Everyone
            </TabsTrigger>
            <TabsTrigger value="me" className="text-xs">
              Assigned to me
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {tasksQuery.isLoading ? (
        <div className="flex items-center py-10 text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading…
        </div>
      ) : tasksQuery.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3.5 text-xs text-destructive">
          Failed to load: {tasksQuery.error.message}
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="border-t border-border py-12 text-center">
          <p className="text-sm font-medium text-foreground">No items match</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Adjust filters or create a new item.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] font-medium text-muted-foreground">
                <th className="w-10 py-2.5 pr-2" aria-label="Done" />
                <th className="py-2.5 pr-4">Title</th>
                <th className="py-2.5 pr-4">Related record</th>
                <th className="py-2.5 pr-4">Assignee</th>
                <th className="py-2.5 pr-4">Due date</th>
                <th className="py-2.5 pr-4">Priority</th>
                <th className="w-20 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {filteredRows.map((task) => {
                const done = task.status === "done";
                const assignedToMe = Boolean(me && task.assigned_to === me.user.id);
                const overdue =
                  !done && Boolean(task.due_date) && (task.due_date ?? "") < todayStr;
                return (
                  <tr key={task.id} className="transition-colors hover:bg-muted/30">
                    <td className="py-3 pr-2">
                      <button
                        type="button"
                        onClick={() => toggleMutation.mutate(task)}
                        aria-label={done ? "Mark incomplete" : "Mark complete"}
                        className="flex items-center justify-center text-muted-foreground hover:text-foreground"
                      >
                        {done ? (
                          <CheckCircle2 className="size-4 text-emerald-500" />
                        ) : (
                          <Circle className="size-4" />
                        )}
                      </button>
                    </td>
                    <td className="py-3 pr-4">
                      <div
                        className={cn(
                          "font-medium text-foreground",
                          done && "text-muted-foreground line-through"
                        )}
                      >
                        {task.title}
                      </div>
                      {task.description && (
                        <div className="mt-0.5 max-w-md truncate text-[11px] text-muted-foreground">
                          {task.description}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-muted-foreground">
                      {task.lead_name ? (
                        <Link
                          href="/leads"
                          className="underline-offset-4 hover:text-foreground hover:underline"
                        >
                          {task.lead_name}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-3 pr-4 text-muted-foreground">
                      {assignedToMe ? "You" : task.assigned_to ? "Teammate" : "Unassigned"}
                    </td>
                    <td
                      className={cn(
                        "whitespace-nowrap py-3 pr-4 font-mono text-[11px] tabular-nums",
                        overdue ? "font-medium text-rose-500" : "text-muted-foreground"
                      )}
                    >
                      {task.due_date ?? "—"}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4">
                      <Badge
                        variant="outline"
                        className={cn(
                          "rounded-md text-[11px] font-normal",
                          PRIORITY_META[task.priority].className
                        )}
                      >
                        {PRIORITY_META[task.priority].label}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap py-3 text-right">
                      {task.deleted_at ? (
                        <Button
                          variant="outline"
                          size="xs"
                          className="h-7 rounded-md text-[11px]"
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
                          aria-label="Archive item"
                          className="size-7 rounded-md text-muted-foreground hover:text-destructive"
                        >
                          <Archive className="size-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
                <div className="space-y-1.5">
                  <Label htmlFor="task-priority" className="text-xs">
                    Priority
                  </Label>
                  <Select
                    value={priority}
                    onValueChange={(v) => v && setPriority(v as TaskPriority)}
                  >
                    <SelectTrigger id="task-priority" className="h-9 w-full rounded-lg bg-background text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low" className="text-xs">Low</SelectItem>
                      <SelectItem value="medium" className="text-xs">Medium</SelectItem>
                      <SelectItem value="high" className="text-xs">High</SelectItem>
                      <SelectItem value="urgent" className="text-xs">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="task-due" className="text-xs">
                    Due date
                  </Label>
                  <DatePicker
                    id="task-due"
                    value={dueDate}
                    placeholder="Pick due date"
                    onChange={setDueDate}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="task-lead" className="text-xs">
                  Linked lead (optional)
                </Label>
                <Select
                  value={leadId || "__none__"}
                  onValueChange={(v) => setLeadId(v === "__none__" || !v ? "" : String(v))}
                >
                  <SelectTrigger id="task-lead" className="h-9 w-full rounded-lg bg-background text-xs">
                    <SelectValue placeholder="No linked lead" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__" className="text-xs">
                      No linked lead
                    </SelectItem>
                    {(leadsQuery.data ?? []).map((lead) => (
                      <SelectItem key={lead.id} value={lead.id} className="text-xs">
                        {lead.full_name}
                        {lead.company_name ? ` — ${lead.company_name}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
