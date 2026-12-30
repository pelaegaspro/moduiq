"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Bookmark,
  Download,
  Kanban,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  ScanLine,
  Search,
  Table as TableIcon,
  Upload,
  X,
} from "lucide-react";
import { EmiratesIdScanDialog } from "@/components/leads/emirates-id-scan-dialog";
import {
  mapAnalysisToCustomFields,
  type DocumentAnalysisResult,
} from "@/lib/document-analyzer";
import { ImportLeadsDialog } from "@/components/leads/import-leads-dialog";
import { LeadDetailDrawer } from "@/components/leads/lead-detail-drawer";
import { LeadsKanban } from "@/components/leads/leads-kanban";
import { LeadsTable } from "@/components/leads/leads-table";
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
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
import {
  createLead,
  getUserView,
  listLeads,
  listPipelines,
  putUserView,
  restoreLead,
  updateLead,
  type LeadDto,
} from "@/lib/api-client";
import {
  DEFAULT_STAGE_ORDER,
  DEFAULT_TABLE_COLUMN_ORDER,
  formatAed,
  normalizeColumnOrder,
  normalizeStageOrder,
  SOURCE_LABELS,
  type LeadSource,
  type LeadStage,
} from "@/lib/crm-constants";
import { getStageLabel, resolveSectorManifest } from "@/lib/sector-blueprints";

interface SavedLeadView {
  id: string;
  name: string;
  stage: "all" | LeadStage;
  source: "all" | LeadSource;
  highValueOnly: boolean;
  search: string;
}

const VALID_STAGES = new Set<string>(DEFAULT_STAGE_ORDER);
const VALID_SOURCES = new Set<string>(Object.keys(SOURCE_LABELS));

function normalizeSavedViews(raw: unknown): SavedLeadView[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedLeadView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
    const name =
      typeof obj.name === "string" && obj.name.trim()
        ? obj.name.trim().slice(0, 40)
        : "";
    if (!id || !name) continue;
    const stageRaw = typeof obj.stage === "string" ? obj.stage : "all";
    const sourceRaw = typeof obj.source === "string" ? obj.source : "all";
    out.push({
      id,
      name,
      stage: VALID_STAGES.has(stageRaw) ? (stageRaw as LeadStage) : "all",
      source: VALID_SOURCES.has(sourceRaw) ? (sourceRaw as LeadSource) : "all",
      highValueOnly: Boolean(obj.highValueOnly),
      search: typeof obj.search === "string" ? obj.search : "",
    });
  }
  return out.slice(0, 12);
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export default function LeadsPage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const manifest = resolveSectorManifest(me);
  const [viewMode, setViewMode] = React.useState<"kanban" | "table">("kanban");
  const [showArchived, setShowArchived] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [stageFilter, setStageFilter] = React.useState<"all" | LeadStage>("all");
  const [sourceFilter, setSourceFilter] = React.useState<"all" | LeadSource>(
    "all"
  );
  const [highValueOnly, setHighValueOnly] = React.useState(false);
  const [hotLeadsOnly, setHotLeadsOnly] = React.useState(false);
  const [ownerScope, setOwnerScope] = React.useState<"all" | "my" | "unassigned">("all");
  const [selectedPipelineId, setSelectedPipelineId] = React.useState<string>("all");
  const [wonBanner, setWonBanner] = React.useState<string | null>(null);
  const [activeViewId, setActiveViewId] = React.useState<string | null>(null);
  const [saveViewOpen, setSaveViewOpen] = React.useState(false);
  const [newViewName, setNewViewName] = React.useState("");
  const canRestore = Boolean(me?.permissions.includes("leads:restore"));
  const hasOcrAddon = Boolean(
    me?.active_modules.some((m) => m.slug === "emirates_id_ocr")
  );
  const [selectedLeadId, setSelectedLeadId] = React.useState<string | null>(
    null
  );
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("import") === "1") setImportOpen(true);
    if (sp.get("new") === "1") setCreateOpen(true);
    const viewParam = sp.get("view");
    if (viewParam === "my" || viewParam === "unassigned") setOwnerScope(viewParam);
    if (viewParam === "hot") setHotLeadsOnly(true);
  }, []);
  const [scanNewOpen, setScanNewOpen] = React.useState(false);
  const [layoutStatus, setLayoutStatus] = React.useState<string | null>(null);

  // Create form state
  const [fullName, setFullName] = React.useState("");
  const [companyName, setCompanyName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [source, setSource] = React.useState<LeadSource>("whatsapp");
  const [stage, setStage] = React.useState<LeadStage>("new");
  const [valueAed, setValueAed] = React.useState("");
  const [aiScore, setAiScore] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [customData, setCustomData] = React.useState<Record<string, string>>({});
  const [createError, setCreateError] = React.useState<string | null>(null);

  const leadsQuery = useQuery({
    queryKey: ["leads"],
    queryFn: () => listLeads(),
  });

  const pipelinesQuery = useQuery({
    queryKey: ["pipelines"],
    queryFn: listPipelines,
  });

  const archivedLeadsQuery = useQuery({
    queryKey: ["leads", { include_deleted: true }],
    queryFn: () => listLeads(undefined, { include_deleted: true }),
    enabled: canRestore && showArchived,
  });

  const restoreLeadMutation = useMutation({
    mutationFn: (id: string) => restoreLead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["leads"] });
    },
  });

  const kanbanViewQuery = useQuery({
    queryKey: ["user-view", "leads_kanban"],
    queryFn: () => getUserView("leads_kanban"),
  });

  const tableViewQuery = useQuery({
    queryKey: ["user-view", "leads_table"],
    queryFn: () => getUserView("leads_table"),
  });

  const savedViewsQuery = useQuery({
    queryKey: ["user-view", "leads_saved_views"],
    queryFn: () => getUserView("leads_saved_views"),
  });

  const savedViews = React.useMemo(
    () => normalizeSavedViews(savedViewsQuery.data?.layout_json.views),
    [savedViewsQuery.data]
  );

  const persistSavedViewsMutation = useMutation({
    mutationFn: (nextViews: SavedLeadView[]) =>
      putUserView("leads_saved_views", { views: nextViews }),
    onMutate: async (nextViews) => {
      await queryClient.cancelQueries({
        queryKey: ["user-view", "leads_saved_views"],
      });
      const previous = queryClient.getQueryData([
        "user-view",
        "leads_saved_views",
      ]);
      queryClient.setQueryData(["user-view", "leads_saved_views"], {
        view_key: "leads_saved_views",
        layout_json: { views: nextViews },
        updated_at: new Date().toISOString(),
      });
      setLayoutStatus("Saving view…");
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["user-view", "leads_saved_views"], ctx.previous);
      }
      setLayoutStatus("Failed to save view");
    },
    onSuccess: () => {
      setLayoutStatus("Views saved");
      setTimeout(() => setLayoutStatus(null), 2200);
    },
  });

  const stageOrder = React.useMemo(
    () =>
      kanbanViewQuery.data
        ? normalizeStageOrder(kanbanViewQuery.data.layout_json.stage_order)
        : DEFAULT_STAGE_ORDER,
    [kanbanViewQuery.data]
  );

  const columnOrder = React.useMemo(
    () =>
      tableViewQuery.data
        ? normalizeColumnOrder(tableViewQuery.data.layout_json.column_order)
        : DEFAULT_TABLE_COLUMN_ORDER,
    [tableViewQuery.data]
  );

  // Optimistic stage move mutation
  const moveLeadMutation = useMutation({
    mutationFn: ({ id, targetStage }: { id: string; targetStage: LeadStage }) =>
      updateLead(id, { stage: targetStage }),
    onMutate: async ({ id, targetStage }) => {
      await queryClient.cancelQueries({ queryKey: ["leads"] });
      const previous = queryClient.getQueryData<LeadDto[]>(["leads"]);
      queryClient.setQueryData<LeadDto[]>(["leads"], (old) =>
        old
          ? old.map((lead) =>
              lead.id === id ? { ...lead, stage: targetStage } : lead
            )
          : []
      );
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["leads"], ctx.previous);
      }
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<LeadDto[]>(["leads"], (old) =>
        old ? old.map((lead) => (lead.id === updated.id ? updated : lead)) : [updated]
      );
      if (updated.stage === "won") {
        setWonBanner(`${updated.full_name} moved to Won — queued in Stockroom`);
        void queryClient.invalidateQueries({ queryKey: ["fulfillment-orders"] });
      }
    },
  });

  // Optimistic JSONB view persistence (never touches source files)
  const saveKanbanViewMutation = useMutation({
    mutationFn: (nextOrder: LeadStage[]) =>
      putUserView("leads_kanban", { stage_order: nextOrder }),
    onMutate: async (nextOrder) => {
      await queryClient.cancelQueries({ queryKey: ["user-view", "leads_kanban"] });
      const previous = queryClient.getQueryData(["user-view", "leads_kanban"]);
      queryClient.setQueryData(["user-view", "leads_kanban"], {
        view_key: "leads_kanban",
        layout_json: { stage_order: nextOrder },
        updated_at: new Date().toISOString(),
      });
      setLayoutStatus("Saving stage order…");
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["user-view", "leads_kanban"], ctx.previous);
      }
      setLayoutStatus("Failed to save layout");
    },
    onSuccess: () => {
      setLayoutStatus("Stage order saved");
      setTimeout(() => setLayoutStatus(null), 2200);
    },
  });

  const saveTableViewMutation = useMutation({
    mutationFn: (nextOrder: string[]) =>
      putUserView("leads_table", { column_order: nextOrder }),
    onMutate: async (nextOrder) => {
      await queryClient.cancelQueries({ queryKey: ["user-view", "leads_table"] });
      const previous = queryClient.getQueryData(["user-view", "leads_table"]);
      queryClient.setQueryData(["user-view", "leads_table"], {
        view_key: "leads_table",
        layout_json: { column_order: nextOrder },
        updated_at: new Date().toISOString(),
      });
      setLayoutStatus("Saving column order…");
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) {
        queryClient.setQueryData(["user-view", "leads_table"], ctx.previous);
      }
      setLayoutStatus("Failed to save layout");
    },
    onSuccess: () => {
      setLayoutStatus("Column order saved");
      setTimeout(() => setLayoutStatus(null), 2200);
    },
  });

  const createLeadMutation = useMutation({
    mutationFn: createLead,
    onSuccess: (created) => {
      queryClient.setQueryData<LeadDto[]>(["leads"], (old) =>
        old ? [created, ...old] : [created]
      );
      setCreateOpen(false);
      setFullName("");
      setCompanyName("");
      setPhone("");
      setEmail("");
      setSource("whatsapp");
      setStage("new");
      setValueAed("");
      setAiScore("");
      setNotes("");
      setCustomData({});
      setCreateError(null);
    },
    onError: (err: Error) => {
      setCreateError(err.message);
    },
  });

  const filteredLeads = React.useMemo(() => {
    const list = leadsQuery.data ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((l) => {
      if (selectedPipelineId !== "all" && l.pipeline_id && l.pipeline_id !== selectedPipelineId) return false;
      if (stageFilter !== "all" && l.stage !== stageFilter) return false;
      if (sourceFilter !== "all" && l.source !== sourceFilter) return false;
      if (ownerScope === "my" && me?.user.id && l.assigned_to !== me.user.id) return false;
      if (ownerScope === "unassigned" && l.assigned_to !== null) return false;
      if (highValueOnly && (l.estimated_value_aed ?? 0) < 10000) return false;
      if (hotLeadsOnly && (l.ai_score ?? 0) < 70) return false;
      if (!q) return true;
      return (
        l.full_name.toLowerCase().includes(q) ||
        (l.company_name ?? "").toLowerCase().includes(q) ||
        (l.phone ?? "").toLowerCase().includes(q) ||
        (l.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [leadsQuery.data, search, selectedPipelineId, stageFilter, sourceFilter, ownerScope, me?.user.id, highValueOnly, hotLeadsOnly]);

  const forecastSummary = React.useMemo(() => {
    const defaultProb: Record<string, number> = {
      new: 10,
      qualified: 25,
      proposal: 50,
      negotiation: 75,
      won: 100,
      lost: 0,
    };
    const activePipe = (pipelinesQuery.data ?? []).find((p) =>
      selectedPipelineId === "all" ? p.is_default : p.id === selectedPipelineId
    );
    const stageProb = new Map<string, number>();
    for (const s of activePipe?.stages ?? []) {
      stageProb.set(s.key, s.probability);
    }
    let total = 0;
    let weighted = 0;
    let won = 0;
    for (const l of filteredLeads) {
      const val = l.estimated_value_aed ?? 0;
      total += val;
      if (l.stage === "won") won += val;
      const prob = stageProb.get(l.stage) ?? defaultProb[l.stage] ?? 20;
      weighted += val * (prob / 100);
    }
    const quotaTarget = Math.max(250000, total);
    const quotaPct = Math.min(100, Math.round((won / quotaTarget) * 100));
    return { total, weighted, won, quotaTarget, quotaPct };
  }, [filteredLeads, pipelinesQuery.data, selectedPipelineId]);

  const hasActiveFilters =
    stageFilter !== "all" ||
    sourceFilter !== "all" ||
    ownerScope !== "all" ||
    highValueOnly ||
    hotLeadsOnly ||
    search.trim().length > 0;

  function resetFilters() {
    setStageFilter("all");
    setSourceFilter("all");
    setOwnerScope("all");
    setHighValueOnly(false);
    setHotLeadsOnly(false);
    setSearch("");
    setActiveViewId(null);
  }

  function handleCopyViewLink() {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("view");
    if (ownerScope !== "all") url.searchParams.set("view", ownerScope);
    else if (hotLeadsOnly) url.searchParams.set("view", "hot");
    void navigator.clipboard.writeText(url.toString());
    setLayoutStatus("View link copied");
    setTimeout(() => setLayoutStatus(null), 2000);
  }

  function applySavedView(view: SavedLeadView) {
    setStageFilter(view.stage);
    setSourceFilter(view.source);
    setHighValueOnly(view.highValueOnly);
    setSearch(view.search);
    setActiveViewId(view.id);
  }

  function handleSaveCurrentView(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newViewName.trim().slice(0, 40);
    if (!trimmed) return;
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `v_${Date.now()}`;
    const created: SavedLeadView = {
      id,
      name: trimmed,
      stage: stageFilter,
      source: sourceFilter,
      highValueOnly,
      search: search.trim(),
    };
    const next = [...savedViews.slice(0, 11), created];
    persistSavedViewsMutation.mutate(next);
    setActiveViewId(id);
    setNewViewName("");
    setSaveViewOpen(false);
  }

  function handleDeleteSavedView(id: string) {
    const next = savedViews.filter((v) => v.id !== id);
    persistSavedViewsMutation.mutate(next);
    if (activeViewId === id) {
      setActiveViewId(null);
    }
  }

  function handleExportCsv() {
    const customFields = manifest.custom_fields ?? [];
    const headers = [
      "Full Name",
      "Company",
      "Phone",
      "Email",
      "Source",
      "Stage",
      "Estimated Value (AED)",
      "Score",
      "Notes",
      "Created At",
      ...customFields.map((f) => f.label),
    ];
    const rows = filteredLeads.map((l) => [
      l.full_name,
      l.company_name ?? "",
      l.phone ?? "",
      l.email ?? "",
      SOURCE_LABELS[l.source as LeadSource] ?? l.source,
      getStageLabel(manifest, l.stage as LeadStage).label,
      l.estimated_value_aed ?? 0,
      l.ai_score ?? "",
      l.notes ?? "",
      l.created_at,
      ...customFields.map((f) => l.custom_data?.[f.key] ?? ""),
    ]);
    const csv = [
      headers.map(csvCell).join(","),
      ...rows.map((r) => r.map(csvCell).join(",")),
    ].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const slug = manifest.pipeline_label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    link.href = url;
    link.download = `${slug || "leads"}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setLayoutStatus(`Exported ${filteredLeads.length} rows`);
    setTimeout(() => setLayoutStatus(null), 2200);
  }

  const selectedLead = React.useMemo(
    () => (leadsQuery.data ?? []).find((l) => l.id === selectedLeadId) ?? null,
    [leadsQuery.data, selectedLeadId]
  );

  function openLead(lead: LeadDto) {
    setSelectedLeadId(lead.id);
    setDrawerOpen(true);
  }

  function handleCreateSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    createLeadMutation.mutate({
      full_name: fullName.trim(),
      company_name: companyName.trim() || undefined,
      phone: phone.trim() || undefined,
      email: email.trim() || undefined,
      source,
      stage,
      estimated_value_aed: valueAed ? Number(valueAed) : 0,
      ai_score: aiScore ? Number(aiScore) : null,
      notes,
      custom_data: customData,
    });
  }

  return (
    <div className="space-y-5">
      {/* Header toolbar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight">
                {manifest.pipeline_label}
              </h2>
              <Badge variant="secondary" className="text-[11px] font-normal">
                {filteredLeads.length}
              </Badge>
              <Badge variant="outline" className="text-[11px] font-normal tabular-nums">
                Pipeline: {formatAed(forecastSummary.total)} · Weighted Forecast: {formatAed(forecastSummary.weighted)}
              </Badge>
              {(pipelinesQuery.data ?? []).length > 0 && (
                <Select
                  value={selectedPipelineId}
                  onValueChange={(v) => v && setSelectedPipelineId(String(v))}
                >
                  <SelectTrigger aria-label="Pipeline filter" className="h-7 w-auto min-w-[120px] rounded-lg bg-background text-[11px]">
                    <SelectValue>
                      {selectedPipelineId === "all"
                        ? "All Pipelines"
                        : (pipelinesQuery.data ?? []).find((p) => p.id === selectedPipelineId)?.name ?? "Pipeline"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">All Pipelines</SelectItem>
                    {(pipelinesQuery.data ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id} className="text-xs">
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {layoutStatus && (
                <span className="text-[11px] text-muted-foreground">
                  · {layoutStatus}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {manifest.sector_label} · Drag cards to update stages and drag column headers to save your layout.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              placeholder={`Search ${manifest.record_label_plural.toLowerCase()}…`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-56 rounded-lg pl-8 text-xs sm:w-64"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex h-8 items-center rounded-lg border border-border bg-muted/70 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("kanban")}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  viewMode === "kanban"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Kanban className="size-3.5" />
                Kanban
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  viewMode === "table"
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <TableIcon className="size-3.5" />
                Table
              </button>
            </div>

            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg text-xs"
              onClick={handleExportCsv}
              disabled={filteredLeads.length === 0}
            >
              <Download className="size-3.5" />
              Export CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg text-xs"
              onClick={() => setImportOpen(true)}
            >
              <Upload className="size-3.5" />
              Import
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" />
              New {manifest.record_label_singular}
            </Button>
            {canRestore && (
              <Button
                size="sm"
                variant={showArchived ? "secondary" : "outline"}
                className="h-8 rounded-lg text-xs"
                onClick={() => setShowArchived((prev) => !prev)}
              >
                <Archive className="size-3.5" />
                {showArchived ? "Active" : "Archive"}
              </Button>
            )}
          </div>
        </div>

        {/* Saved filter views & quick filters */}
        {!showArchived && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={resetFilters}
                className={`inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  activeViewId === null && !hasActiveFilters
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveViewId(null);
                  setOwnerScope((prev) => (prev === "my" ? "all" : "my"));
                }}
                className={`inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  ownerScope === "my"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                My {manifest.record_label_plural}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveViewId(null);
                  setOwnerScope((prev) => (prev === "unassigned" ? "all" : "unassigned"));
                }}
                className={`inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  ownerScope === "unassigned"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                Unassigned
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveViewId(null);
                  setHotLeadsOnly((prev) => !prev);
                }}
                className={`inline-flex h-6 items-center rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  hotLeadsOnly
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                Hot Leads (70+)
              </button>
              <button
                type="button"
                onClick={handleCopyViewLink}
                className="inline-flex h-6 items-center rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                title="Copy shareable link to current view"
              >
                Copy link
              </button>
              {savedViews.map((v) => (
                <span
                  key={v.id}
                  className={`inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors ${
                    activeViewId === v.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:bg-muted"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => applySavedView(v)}
                    className="max-w-32 truncate"
                  >
                    {v.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSavedView(v.id)}
                    aria-label={`Remove saved view ${v.name}`}
                    className="opacity-60 hover:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}

              {saveViewOpen ? (
                <form
                  onSubmit={handleSaveCurrentView}
                  className="flex items-center gap-1"
                >
                  <Input
                    value={newViewName}
                    onChange={(e) => setNewViewName(e.target.value)}
                    placeholder="View name…"
                    className="h-6 w-32 bg-background px-2 text-[11px]"
                    maxLength={40}
                    autoFocus
                  />
                  <Button
                    type="submit"
                    size="xs"
                    disabled={
                      !newViewName.trim() || persistSavedViewsMutation.isPending
                    }
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setSaveViewOpen(false);
                      setNewViewName("");
                    }}
                  >
                    Cancel
                  </Button>
                </form>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setSaveViewOpen(true)}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Bookmark className="size-3" />
                  Save view
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Select
                value={stageFilter}
                onValueChange={(v) => {
                  if (v) {
                    setStageFilter(v as "all" | LeadStage);
                    setActiveViewId(null);
                  }
                }}
              >
                <SelectTrigger aria-label="Filter by stage" className="h-7 w-auto min-w-[108px] rounded-lg bg-card text-[11px]">
                  <SelectValue>
                    {stageFilter === "all"
                      ? "All stages"
                      : getStageLabel(manifest, stageFilter).label}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">All stages</SelectItem>
                  {DEFAULT_STAGE_ORDER.map((s) => (
                    <SelectItem key={s} value={s} className="text-xs">
                      {getStageLabel(manifest, s).label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={sourceFilter}
                onValueChange={(v) => {
                  if (v) {
                    setSourceFilter(v as "all" | LeadSource);
                    setActiveViewId(null);
                  }
                }}
              >
                <SelectTrigger aria-label="Filter by source" className="h-7 w-auto min-w-[108px] rounded-lg bg-card text-[11px]">
                  <SelectValue>
                    {sourceFilter === "all" ? "All sources" : SOURCE_LABELS[sourceFilter]}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all" className="text-xs">All sources</SelectItem>
                  {(Object.keys(SOURCE_LABELS) as LeadSource[]).map((s) => (
                    <SelectItem key={s} value={s} className="text-xs">
                      {SOURCE_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <button
                type="button"
                onClick={() => {
                  setHighValueOnly((prev) => !prev);
                  setActiveViewId(null);
                }}
                className={`inline-flex h-7 items-center rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
                  highValueOnly
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-input bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                ≥ 10k
              </button>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main content */}
      {showArchived && canRestore ? (
        archivedLeadsQuery.isLoading ? (
          <div className="flex items-center justify-center rounded-lg border border-border py-16 text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" />
            Loading archive…
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {(archivedLeadsQuery.data ?? []).filter((l) => l.deleted_at !== null)
              .length === 0 ? (
              <div className="px-4 py-12 text-center text-xs text-muted-foreground">
                No archived records. Soft-deleted items stay recoverable here.
              </div>
            ) : (
              (archivedLeadsQuery.data ?? [])
                .filter((l) => l.deleted_at !== null)
                .map((lead) => (
                  <div
                    key={lead.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-medium text-foreground">{lead.full_name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        Archived by{" "}
                        <span className="font-mono">
                          {lead.deleted_by_actor_type ?? "human"}
                        </span>{" "}
                        · {new Date(lead.deleted_at!).toLocaleString()}
                        {lead.delete_reason ? ` · "${lead.delete_reason}"` : ""}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={restoreLeadMutation.isPending}
                      onClick={() => restoreLeadMutation.mutate(lead.id)}
                    >
                      <RotateCcw className="size-3.5" />
                      Restore
                    </Button>
                  </div>
                ))
            )}
          </div>
        )
      ) : leadsQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-lg border border-border py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading pipeline…
        </div>
      ) : leadsQuery.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
          Failed to load leads: {leadsQuery.error.message}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Quota Attainment & Won-to-Stockroom Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-3 min-w-[260px] flex-1">
              <span className="font-semibold whitespace-nowrap">
                Quota: {forecastSummary.quotaPct}%
              </span>
              <div className="h-2 flex-1 max-w-xs overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${forecastSummary.quotaPct}%` }}
                />
              </div>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {formatAed(forecastSummary.won)} won / {formatAed(forecastSummary.quotaTarget)}
              </span>
            </div>

            {wonBanner && (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                <span>{wonBanner}</span>
                <Link href="/stockroom" className="font-semibold underline">
                  Open Stockroom →
                </Link>
                <button type="button" onClick={() => setWonBanner(null)} className="opacity-70 hover:opacity-100">
                  <X className="size-3" />
                </button>
              </div>
            )}
          </div>

          {viewMode === "kanban" ? (
        <LeadsKanban
          leads={filteredLeads}
          manifest={manifest}
          stageOrder={stageOrder}
          onStageOrderChange={(next) => saveKanbanViewMutation.mutate(next)}
          onMoveLead={(id, targetStage) =>
            moveLeadMutation.mutate({ id, targetStage })
          }
          onSelectLead={openLead}
        />
      ) : (
        <LeadsTable
          leads={filteredLeads}
          manifest={manifest}
          columnOrder={columnOrder}
          onColumnOrderChange={(next) => saveTableViewMutation.mutate(next)}
          onSelectLead={openLead}
        />
      )}
        </div>
      )}

      {/* Screen 6: Lead Detail Drawer */}
      <LeadDetailDrawer
        lead={selectedLead}
        manifest={manifest}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        onStageChange={(id, targetStage) =>
          moveLeadMutation.mutate({ id, targetStage })
        }
      />

      {/* New Record Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <DialogHeader>
              <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                <DialogTitle>New {manifest.record_label_singular}</DialogTitle>
                {hasOcrAddon ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setScanNewOpen(true)}
                  >
                    <ScanLine className="size-3" />
                    Scan doc
                  </Button>
                ) : (
                  <Link
                    href="/marketplace"
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-muted/40 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                    title="Enable Smart Document & ID Scanner add-on in Marketplace"
                  >
                    <Lock className="size-2.5" />
                    Enable Doc Scan
                  </Link>
                )}
              </div>
              <DialogDescription>
                Add a new {manifest.record_label_singular.toLowerCase()} to your {manifest.sector_label} pipeline.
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="lead-name" className="text-xs">
                  Full name
                </Label>
                <Input
                  id="lead-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Rashid Al-Maktoum"
                  required
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="lead-company" className="text-xs">
                  Company
                </Label>
                <Input
                  id="lead-company"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Gulf Freight LLC"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lead-phone" className="text-xs">
                  Phone / WhatsApp
                </Label>
                <Input
                  id="lead-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+971501234567"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lead-email" className="text-xs">
                  Email
                </Label>
                <Input
                  id="lead-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="lead@company.ae"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lead-source" className="text-xs">
                  Source
                </Label>
                <Select
                  value={source}
                  onValueChange={(v) => v && setSource(v as LeadSource)}
                >
                  <SelectTrigger id="lead-source" className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue>{SOURCE_LABELS[source]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SOURCE_LABELS) as LeadSource[]).map((s) => (
                      <SelectItem key={s} value={s} className="text-xs">
                        {SOURCE_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="lead-stage" className="text-xs">
                  Stage
                </Label>
                <Select
                  value={stage}
                  onValueChange={(v) => v && setStage(v as LeadStage)}
                >
                  <SelectTrigger id="lead-stage" className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue>{getStageLabel(manifest, stage).label}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {DEFAULT_STAGE_ORDER.map((s) => (
                      <SelectItem key={s} value={s} className="text-xs">
                        {getStageLabel(manifest, s).label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="lead-value" className="text-xs">
                  Estimated value (AED)
                </Label>
                <Input
                  id="lead-value"
                  type="number"
                  min="0"
                  step="0.01"
                  value={valueAed}
                  onChange={(e) => setValueAed(e.target.value)}
                  placeholder="25000"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lead-score" className="text-xs">
                  AI score (0–100)
                </Label>
                <Input
                  id="lead-score"
                  type="number"
                  min="0"
                  max="100"
                  value={aiScore}
                  onChange={(e) => setAiScore(e.target.value)}
                  placeholder="85"
                />
              </div>
              {manifest.custom_fields.map((field) => (
                <div key={field.key} className="space-y-1">
                  <Label htmlFor={`new-cf-${field.key}`} className="text-xs">
                    {field.label}
                  </Label>
                  <Input
                    id={`new-cf-${field.key}`}
                    type={field.type === "date" ? "date" : "text"}
                    placeholder={field.placeholder ?? ""}
                    value={customData[field.key] ?? ""}
                    onChange={(e) =>
                      setCustomData((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                  />
                </div>
              ))}
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="lead-notes" className="text-xs">
                  Notes
                </Label>
                <Textarea
                  id="lead-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="WhatsApp qualification summary…"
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
                disabled={createLeadMutation.isPending}
              >
                {createLeadMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Create lead
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ImportLeadsDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        manifest={manifest}
      />

      <EmiratesIdScanDialog
        open={scanNewOpen}
        onOpenChange={setScanNewOpen}
        onApply={(result: DocumentAnalysisResult) => {
          if (result.suggestedName) setFullName(result.suggestedName);
          const mapped = mapAnalysisToCustomFields(
            result,
            manifest.custom_fields.map((f) => f.key)
          );
          if (Object.keys(mapped).length > 0) {
            setCustomData((prev) => ({ ...prev, ...mapped }));
          }
          const meta = result.fields
            .map((f) => `${f.label}: ${f.value}`)
            .join(" · ");
          if (meta) {
            const line = `[${result.documentType}] ${meta}`;
            setNotes((prev) => (prev ? `${prev}\n${line}` : line));
          }
        }}
      />
    </div>
  );
}
