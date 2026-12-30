"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bot,
  CheckCircle2,
  GitBranch,
  Globe,
  Loader2,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  Search,
  Ticket,
  Trash2,
  X,
  Zap,
  CheckSquare,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createWorkflow,
  deleteWorkflow,
  listWorkflows,
  runPendingOutbox,
  toggleWorkflow,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

type NodeKind = "trigger" | "condition" | "ai" | "action";

interface CanvasNode {
  id: string;
  kind: NodeKind;
  title: string;
  subtitle: string;
  x: number;
  y: number;
  event?: string;
  actionType?: string;
  actionTitle?: string;
  conditionExpr?: string;
}

interface CanvasEdge {
  from: string;
  to: string;
}

interface WorkflowTemplate {
  name: string;
  trigger: string;
  actionType: string;
  actionTitle: string;
  condition: string;
}

const NODE_WIDTH = 224;
const NODE_HEIGHT = 84;

const TRIGGER_EVENTS = [
  { value: "deal.won", label: "deal.won", hint: "When a deal moves to Won" },
  { value: "company.created", label: "company.created", hint: "When a new company is added" },
  { value: "ticket.created", label: "ticket.created", hint: "When a support ticket arrives" },
  { value: "marketing.email_sent", label: "marketing.email_sent", hint: "After a campaign email sends" },
] as const;

const ACTION_TYPES = [
  { value: "create_task", label: "Create task" },
  { value: "create_ticket", label: "Create ticket" },
  { value: "log_activity", label: "Log activity" },
] as const;

const TEMPLATES: WorkflowTemplate[] = [
  {
    name: "Auto-onboard won deals",
    trigger: "deal.won",
    actionType: "create_task",
    actionTitle: "Kickoff onboarding call",
    condition: "stage == 'won'",
  },
  {
    name: "VIP ticket triage",
    trigger: "ticket.created",
    actionType: "create_task",
    actionTitle: "Assign senior agent",
    condition: "priority == 'urgent'",
  },
  {
    name: "New company welcome log",
    trigger: "company.created",
    actionType: "log_activity",
    actionTitle: "Account created in CRM",
    condition: "always",
  },
];

const PALETTE_ITEMS: Array<{
  kind: NodeKind;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}> = [
  {
    kind: "trigger",
    label: "CRM Trigger",
    desc: "Start on domain event",
    icon: Zap,
    accent: "bg-primary text-primary-foreground",
  },
  {
    kind: "condition",
    label: "IF Condition",
    desc: "Filter before running",
    icon: GitBranch,
    accent: "bg-sky-500/15 text-sky-400 border border-sky-500/30",
  },
  {
    kind: "ai",
    label: "Shiba AI Step",
    desc: "Enrich or summarize",
    icon: Bot,
    accent: "bg-violet-500/15 text-violet-400 border border-violet-500/30",
  },
  {
    kind: "action",
    label: "CRM Action",
    desc: "Task, ticket, or log",
    icon: CheckSquare,
    accent: "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30",
  },
];

function actionIcon(actionType?: string): React.ComponentType<{ className?: string }> {
  if (actionType === "create_ticket") return Ticket;
  if (actionType === "log_activity") return Activity;
  return CheckSquare;
}

function buildNodesFromWorkflow(w: {
  id: string;
  trigger_event: string;
  action_type: string;
  action_config?: Record<string, unknown> | null;
}): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const titleVal =
    w.action_config && typeof w.action_config.title === "string"
      ? w.action_config.title
      : "Execute CRM action";
  const nodes: CanvasNode[] = [
    {
      id: "trigger",
      kind: "trigger",
      title: "On CRM Event",
      subtitle: w.trigger_event,
      x: 64,
      y: 168,
      event: w.trigger_event,
    },
    {
      id: "condition",
      kind: "condition",
      title: "Validate Event",
      subtitle: "always execute",
      x: 352,
      y: 168,
      conditionExpr: "always",
    },
    {
      id: "action",
      kind: "action",
      title:
        ACTION_TYPES.find((a) => a.value === w.action_type)?.label ??
        w.action_type,
      subtitle: titleVal,
      x: 640,
      y: 168,
      actionType: w.action_type,
      actionTitle: titleVal,
    },
  ];
  const edges: CanvasEdge[] = [
    { from: "trigger", to: "condition" },
    { from: "condition", to: "action" },
  ];
  return { nodes, edges };
}

function buildDefaultDraft(): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  return buildNodesFromWorkflow({
    id: "draft",
    trigger_event: "deal.won",
    action_type: "create_task",
    action_config: { title: "Kickoff onboarding call" },
  });
}

export default function WorkflowsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["workflows"], queryFn: listWorkflows });
  const items = React.useMemo(() => q.data ?? [], [q.data]);

  const [search, setSearch] = React.useState("");
  const [selectedWorkflowId, setSelectedWorkflowId] = React.useState<string | null>(null);
  const [nodes, setNodes] = React.useState<CanvasNode[]>(() => buildDefaultDraft().nodes);
  const [edges, setEdges] = React.useState<CanvasEdge[]>(() => buildDefaultDraft().edges);
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>("trigger");
  const [zoom, setZoom] = React.useState(1);

  // Create modal state
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newTrigger, setNewTrigger] = React.useState("deal.won");
  const [newActionType, setNewActionType] = React.useState("create_task");
  const [newActionTitle, setNewActionTitle] = React.useState("Kickoff onboarding call");

  // Execution animation state
  const [isSimulating, setIsSimulating] = React.useState(false);
  const [completedNodeIds, setCompletedNodeIds] = React.useState<string[]>([]);
  const [runMsg, setRunMsg] = React.useState<string | null>(null);

  // Node dragging state
  const dragRef = React.useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const selectedWorkflow = React.useMemo(
    () => items.find((w) => w.id === selectedWorkflowId) ?? null,
    [items, selectedWorkflowId]
  );

  // Auto-select first workflow when list loads
  React.useEffect(() => {
    if (!selectedWorkflowId && items.length > 0 && items[0]) {
      setSelectedWorkflowId(items[0].id);
      const graph = buildNodesFromWorkflow(items[0]);
      setNodes(graph.nodes);
      setEdges(graph.edges);
      setSelectedNodeId("trigger");
    }
  }, [items, selectedWorkflowId]);

  const filteredItems = React.useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return items;
    return items.filter(
      (w) =>
        w.name.toLowerCase().includes(s) ||
        w.trigger_event.toLowerCase().includes(s) ||
        w.action_type.toLowerCase().includes(s)
    );
  }, [items, search]);

  const selectedNode = React.useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  function loadWorkflowOnCanvas(w: (typeof items)[number]) {
    setSelectedWorkflowId(w.id);
    const graph = buildNodesFromWorkflow(w);
    setNodes(graph.nodes);
    setEdges(graph.edges);
    setSelectedNodeId("trigger");
    setCompletedNodeIds([]);
  }

  function applyTemplate(tpl: WorkflowTemplate) {
    setNewName(tpl.name);
    setNewTrigger(tpl.trigger);
    setNewActionType(tpl.actionType);
    setNewActionTitle(tpl.actionTitle);
    setCreateOpen(true);
  }

  function addNodeFromPalette(kind: NodeKind) {
    const id = `${kind}-${Date.now()}`;
    const lastNode = nodes[nodes.length - 1];
    const nextX = lastNode ? lastNode.x + 288 : 64;
    const nextY = lastNode ? lastNode.y : 168;
    const newNode: CanvasNode =
      kind === "trigger"
        ? { id, kind, title: "On CRM Event", subtitle: "deal.won", x: nextX, y: nextY, event: "deal.won" }
        : kind === "condition"
          ? { id, kind, title: "IF Condition", subtitle: "value > 5,000 AED", x: nextX, y: nextY, conditionExpr: "value > 5000" }
          : kind === "ai"
            ? { id, kind, title: "Shiba AI Step", subtitle: "Summarize & score lead", x: nextX, y: nextY }
            : { id, kind, title: "Create task", subtitle: "Follow up in 24h", x: nextX, y: nextY, actionType: "create_task", actionTitle: "Follow up in 24h" };

    setNodes((prev) => [...prev, newNode]);
    if (lastNode) {
      setEdges((prev) => [...prev, { from: lastNode.id, to: id }]);
    }
    setSelectedNodeId(id);
  }

  function updateSelectedNode(patch: Partial<CanvasNode>) {
    if (!selectedNodeId) return;
    setNodes((prev) =>
      prev.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n))
    );
  }

  function removeSelectedNode() {
    if (!selectedNodeId || nodes.length <= 1) return;
    setNodes((prev) => prev.filter((n) => n.id !== selectedNodeId));
    setEdges((prev) =>
      prev.filter((e) => e.from !== selectedNodeId && e.to !== selectedNodeId)
    );
    setSelectedNodeId(null);
  }

  function onPointerDownNode(e: React.PointerEvent, node: CanvasNode) {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedNodeId(node.id);
    dragRef.current = {
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
  }

  function onPointerMoveCanvas(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / zoom;
    const dy = (e.clientY - drag.startY) / zoom;
    const snappedX = Math.max(16, Math.round((drag.origX + dx) / 8) * 8);
    const snappedY = Math.max(16, Math.round((drag.origY + dy) / 8) * 8);
    setNodes((prev) =>
      prev.map((n) =>
        n.id === drag.nodeId ? { ...n, x: snappedX, y: snappedY } : n
      )
    );
  }

  function onPointerUpCanvas() {
    dragRef.current = null;
  }

  const createMut = useMutation({
    mutationFn: () =>
      createWorkflow({
        name: newName.trim(),
        trigger_event: newTrigger,
        action_type: newActionType,
        action_config: { title: newActionTitle.trim() || "Follow up" },
      }),
    onSuccess: (created) => {
      setCreateOpen(false);
      setNewName("");
      void qc.invalidateQueries({ queryKey: ["workflows"] });
      if (created && created.id) {
        loadWorkflowOnCanvas(created);
      }
    },
  });

  const toggleMut = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      toggleWorkflow(id, active),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["workflows"] }),
  });

  const delMut = useMutation({
    mutationFn: (id: string) => deleteWorkflow(id),
    onSuccess: () => {
      setSelectedWorkflowId(null);
      const draft = buildDefaultDraft();
      setNodes(draft.nodes);
      setEdges(draft.edges);
      void qc.invalidateQueries({ queryKey: ["workflows"] });
    },
  });

  const runMut = useMutation({
    mutationFn: runPendingOutbox,
    onSuccess: (res) => {
      setRunMsg(
        `Processed ${res.events_processed} event(s), executed ${res.actions_executed} action(s).`
      );
      setTimeout(() => setRunMsg(null), 5000);
      void qc.invalidateQueries({ queryKey: ["workflows"] });
    },
  });

  function handleExecuteDemo() {
    setIsSimulating(true);
    setCompletedNodeIds([]);
    runMut.mutate();
    nodes.forEach((n, idx) => {
      setTimeout(() => {
        setCompletedNodeIds((prev) => [...prev, n.id]);
        if (idx === nodes.length - 1) {
          setTimeout(() => setIsSimulating(false), 600);
        }
      }, (idx + 1) * 420);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Studio Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card px-4 py-3 shadow-(--shadow-card)">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Zap className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold tracking-tight">
                {selectedWorkflow ? selectedWorkflow.name : "Workflow Studio"}
              </h2>
              {selectedWorkflow && (
                <Badge
                  variant="outline"
                  className={cn(
                    "text-xs font-medium",
                    selectedWorkflow.is_active
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                      : "text-muted-foreground"
                  )}
                >
                  {selectedWorkflow.is_active ? "Active" : "Paused"}
                </Badge>
              )}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {selectedWorkflow
                ? `${selectedWorkflow.run_count} run${selectedWorkflow.run_count === 1 ? "" : "s"} · Drag nodes to arrange · Click any node to inspect`
                : "Visual event-driven automation builder"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedWorkflow && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  toggleMut.mutate({
                    id: selectedWorkflow.id,
                    active: !selectedWorkflow.is_active,
                  })
                }
              >
                {selectedWorkflow.is_active ? (
                  <>
                    <Pause className="size-4" /> Pause
                  </>
                ) : (
                  <>
                    <Play className="size-4" /> Activate
                  </>
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete workflow"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => delMut.mutate(selectedWorkflow.id)}
              >
                <Trash2 className="size-4" />
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={runMut.isPending || isSimulating}
            onClick={handleExecuteDemo}
          >
            {runMut.isPending || isSimulating ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Play className="size-4 text-primary" />
            )}
            Execute
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            New workflow
          </Button>
        </div>
      </header>

      {runMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs font-medium text-emerald-500">
          <CheckCircle2 className="size-4 shrink-0" />
          {runMsg}
        </div>
      )}

      {/* 3-Pane n8n Workspace */}
      <div className="grid min-h-[560px] grid-cols-1 overflow-hidden rounded-xl border border-border bg-card shadow-(--shadow-card) lg:grid-cols-[248px_minmax(0,1fr)_288px]">
        {/* Left Rail: Workflows + Node Palette */}
        <aside className="flex flex-col border-b border-border bg-muted/20 lg:border-r lg:border-b-0">
          <div className="space-y-2 border-b border-border p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Workflows ({items.length})
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="New workflow"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="size-3" />
              </Button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search flows…"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="max-h-56 space-y-1 overflow-y-auto border-b border-border p-2">
            {q.isLoading ? (
              <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" /> Loading…
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="space-y-2 p-2">
                <p className="text-xs text-muted-foreground">
                  No saved workflows yet. Start from a template:
                </p>
                {TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="w-full cursor-pointer rounded-lg border border-border bg-card p-2 text-left text-xs transition-colors hover:border-primary/50"
                  >
                    <div className="font-medium text-foreground">{tpl.name}</div>
                    <div className="font-mono text-muted-foreground">{tpl.trigger}</div>
                  </button>
                ))}
              </div>
            ) : (
              filteredItems.map((w) => {
                const active = w.id === selectedWorkflowId;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => loadWorkflowOnCanvas(w)}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors",
                      active
                        ? "bg-accent text-accent-foreground border border-primary/40"
                        : "border border-transparent hover:bg-muted"
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-foreground">
                        {w.name}
                      </div>
                      <div className="truncate font-mono text-muted-foreground">
                        {w.trigger_event}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        w.is_active ? "bg-emerald-400" : "bg-muted-foreground/40"
                      )}
                    />
                  </button>
                );
              })
            )}
          </div>

          {/* Node Palette */}
          <div className="flex-1 space-y-2 p-3">
            <span className="text-xs font-semibold text-foreground">
              Add node
            </span>
            <div className="space-y-2">
              {PALETTE_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() => addNodeFromPalette(item.kind)}
                    className="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-border bg-card p-2 text-left shadow-(--shadow-control) transition-colors hover:border-primary/50"
                  >
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-md",
                        item.accent
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-foreground">
                        {item.label}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {item.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Center: n8n Dot-Grid Interactive Canvas */}
        <div
          className="relative min-h-[460px] overflow-auto bg-background select-none"
          style={{
            backgroundImage:
              "radial-gradient(circle, rgba(148,163,184,0.22) 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
          onPointerMove={onPointerMoveCanvas}
          onPointerUp={onPointerUpCanvas}
          onPointerLeave={onPointerUpCanvas}
          onClick={() => setSelectedNodeId(null)}
        >
          <div
            className="relative min-h-[540px] min-w-[960px] origin-top-left transition-transform duration-150"
            style={{ transform: `scale(${zoom})` }}
          >
            {/* SVG Cubic Bezier Connectors */}
            <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              <defs>
                <marker
                  id="wf-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#facc15" />
                </marker>
              </defs>
              {edges.map((edge) => {
                const src = nodes.find((n) => n.id === edge.from);
                const dst = nodes.find((n) => n.id === edge.to);
                if (!src || !dst) return null;
                const x1 = src.x + NODE_WIDTH;
                const y1 = src.y + NODE_HEIGHT / 2;
                const x2 = dst.x;
                const y2 = dst.y + NODE_HEIGHT / 2;
                const cx = Math.max(48, Math.abs(x2 - x1) * 0.5);
                const d = `M ${x1} ${y1} C ${x1 + cx} ${y1}, ${x2 - cx} ${y2}, ${x2} ${y2}`;
                const activePulse = isSimulating || completedNodeIds.includes(dst.id);
                return (
                  <g key={`${edge.from}-${edge.to}`}>
                    <path
                      d={d}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      className="text-border"
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke="#facc15"
                      strokeWidth="2"
                      strokeDasharray={activePulse ? "6 6" : "0"}
                      markerEnd="url(#wf-arrow)"
                      className={cn(
                        "transition-opacity duration-200",
                        activePulse ? "opacity-100 animate-pulse" : "opacity-60"
                      )}
                    />
                  </g>
                );
              })}
            </svg>

            {/* Draggable n8n-style Nodes */}
            {nodes.map((node) => {
              const isSelected = node.id === selectedNodeId;
              const isDone = completedNodeIds.includes(node.id);
              const Icon =
                node.kind === "trigger"
                  ? Zap
                  : node.kind === "condition"
                    ? GitBranch
                    : node.kind === "ai"
                      ? Bot
                      : actionIcon(node.actionType);
              const iconStyle =
                node.kind === "trigger"
                  ? "bg-primary text-primary-foreground"
                  : node.kind === "condition"
                    ? "bg-sky-500/15 text-sky-400"
                    : node.kind === "ai"
                      ? "bg-violet-500/15 text-violet-400"
                      : "bg-emerald-500/15 text-emerald-400";

              return (
                <div
                  key={node.id}
                  onPointerDown={(e) => onPointerDownNode(e, node)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(node.id);
                  }}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: NODE_WIDTH,
                    height: NODE_HEIGHT,
                  }}
                  className={cn(
                    "absolute flex cursor-grab items-center gap-3 rounded-xl border bg-card px-4 shadow-(--shadow-card) transition-colors active:cursor-grabbing",
                    isSelected
                      ? "border-primary ring-2 ring-ring/40"
                      : "border-border hover:border-primary/50"
                  )}
                >
                  {/* Input Port */}
                  {node.kind !== "trigger" && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1/2 -left-2 size-3 -translate-y-1/2 rounded-full border-2 border-card bg-muted-foreground"
                    />
                  )}

                  <span
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-lg",
                      iconStyle
                    )}
                  >
                    <Icon className="size-5" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {node.title}
                    </div>
                    <div className="truncate font-mono text-xs text-muted-foreground">
                      {node.subtitle}
                    </div>
                  </div>

                  {isDone && (
                    <CheckCircle2 className="absolute -top-2 -right-2 size-5 rounded-full bg-card text-emerald-400" />
                  )}

                  {/* Output Port */}
                  <span
                    aria-hidden="true"
                    className="absolute top-1/2 -right-2 size-3 -translate-y-1/2 rounded-full border-2 border-card bg-primary"
                  />
                </div>
              );
            })}
          </div>

          {/* Floating Bottom-Left Canvas Controls */}
          <div className="sticky bottom-4 left-4 z-10 inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(1))))}
            >
              <Minus className="size-3" />
            </Button>
            <span className="px-2 font-mono text-xs text-muted-foreground tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(1))))}
            >
              <Plus className="size-3" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Reset zoom"
              onClick={() => setZoom(1)}
            >
              <Maximize2 className="size-3" />
            </Button>
          </div>
        </div>

        {/* Right Inspector Panel */}
        <aside className="flex flex-col border-t border-border bg-muted/15 p-4 lg:border-t-0 lg:border-l">
          {selectedNode ? (
            <div className="flex h-full flex-col gap-4">
              <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
                <div>
                  <span className="font-mono text-xs uppercase text-muted-foreground">
                    {selectedNode.kind} node
                  </span>
                  <h3 className="text-sm font-semibold text-foreground">
                    {selectedNode.title}
                  </h3>
                </div>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Close inspector"
                  onClick={() => setSelectedNodeId(null)}
                >
                  <X className="size-4" />
                </Button>
              </div>

              <div className="space-y-4 text-xs">
                <div className="space-y-2">
                  <Label className="text-xs">Node label</Label>
                  <Input
                    value={selectedNode.title}
                    onChange={(e) => updateSelectedNode({ title: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>

                {selectedNode.kind === "trigger" && (
                  <div className="space-y-2">
                    <Label className="text-xs">Trigger event</Label>
                    <Select
                      value={selectedNode.event ?? "deal.won"}
                      onValueChange={(v) => {
                        if (v) updateSelectedNode({ event: v, subtitle: v });
                      }}
                    >
                      <SelectTrigger className="h-9 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TRIGGER_EVENTS.map((ev) => (
                          <SelectItem key={ev.value} value={ev.value} className="text-xs">
                            {ev.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {selectedNode.kind === "condition" && (
                  <div className="space-y-2">
                    <Label className="text-xs">Condition expression</Label>
                    <Input
                      value={selectedNode.conditionExpr ?? ""}
                      onChange={(e) =>
                        updateSelectedNode({
                          conditionExpr: e.target.value,
                          subtitle: e.target.value || "always",
                        })
                      }
                      placeholder="value > 5000"
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                )}

                {selectedNode.kind === "action" && (
                  <>
                    <div className="space-y-2">
                      <Label className="text-xs">Action type</Label>
                      <Select
                        value={selectedNode.actionType ?? "create_task"}
                        onValueChange={(v) => {
                          if (!v) return;
                          const lbl =
                            ACTION_TYPES.find((a) => a.value === v)?.label ?? v;
                          updateSelectedNode({ actionType: v, title: lbl });
                        }}
                      >
                        <SelectTrigger className="h-9 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ACTION_TYPES.map((a) => (
                            <SelectItem key={a.value} value={a.value} className="text-xs">
                              {a.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label className="text-xs">Action title</Label>
                      <Input
                        value={selectedNode.actionTitle ?? ""}
                        onChange={(e) =>
                          updateSelectedNode({
                            actionTitle: e.target.value,
                            subtitle: e.target.value,
                          })
                        }
                        className="h-9 text-xs"
                      />
                    </div>
                  </>
                )}

                {selectedNode.kind === "ai" && (
                  <div className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
                    Uses <strong className="text-foreground">Shiba AI</strong> to summarize event context and score priority before downstream actions run.
                  </div>
                )}
              </div>

              <div className="mt-auto space-y-2 border-t border-border pt-4">
                {selectedWorkflow && (
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Last run</span>
                    <span className="tabular-nums">
                      {selectedWorkflow.last_run_at
                        ? new Date(selectedWorkflow.last_run_at).toLocaleDateString()
                        : "Never"}
                    </span>
                  </div>
                )}
                {nodes.length > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-destructive hover:text-destructive"
                    onClick={removeSelectedNode}
                  >
                    <Trash2 className="size-4" />
                    Remove node
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-muted-foreground">
              <Globe className="size-5" />
              <p>Select any node on the canvas to configure its parameters.</p>
            </div>
          )}
        </aside>
      </div>

      {/* Create New Workflow Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New workflow</DialogTitle>
            <DialogDescription>
              Create an event-driven automation and open it on the canvas.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-2">
              <Label>Workflow name</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Auto-onboard won deals"
                className="h-9 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>When event</Label>
                <Select value={newTrigger} onValueChange={(v) => v && setNewTrigger(String(v))}>
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TRIGGER_EVENTS.map((ev) => (
                      <SelectItem key={ev.value} value={ev.value} className="text-xs">
                        {ev.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Run action</Label>
                <Select value={newActionType} onValueChange={(v) => v && setNewActionType(String(v))}>
                  <SelectTrigger className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ACTION_TYPES.map((a) => (
                      <SelectItem key={a.value} value={a.value} className="text-xs">
                        {a.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Action title</Label>
              <Input
                value={newActionTitle}
                onChange={(e) => setNewActionTitle(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!newName.trim() || createMut.isPending}
              onClick={() => createMut.mutate()}
            >
              {createMut.isPending && <Loader2 className="size-4 animate-spin" />}
              Create workflow
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
