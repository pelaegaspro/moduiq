"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  LayoutGrid,
  Loader2,
  Plus,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { DynamicWidgetRenderer } from "@/components/dynamic/widget-registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  generateScreenWithAi,
  publishManifest,
  fetchScreenBuilder,
  saveScreenDraft,
  publishScreenDraft,
  rollbackScreen,
  type ScreenBuilderDto,
} from "@/lib/api-client";

const AI_PROMPT_EXAMPLES = [
  "Clinic patient intake with phone, doctor, appointment date, consultation fee AED, and insurance status",
  "Real estate property viewings with unit number, tower, budget AED, viewing date, and agent",
  "Fleet maintenance and fuel log with vehicle plate, odometer km, service type, and cost AED",
  "Catering orders with event date, guest count, menu tier, total price AED, and deposit paid",
];
import {
  STUDIO_TEMPLATES,
  type DynamicFieldDef,
  type DynamicFieldType,
  type DynamicManifestV2,
  type DynamicStatusDef,
  type DynamicWidgetDef,
} from "@/lib/dynamic-manifest";

const FIELD_TYPE_OPTIONS: { value: DynamicFieldType; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "currency_aed", label: "AED Currency" },
  { value: "date", label: "Date" },
  { value: "select", label: "Dropdown" },
  { value: "boolean", label: "Yes / No" },
];

function toSnakeKey(raw: string, fallback = "item"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return fallback;
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `f_${cleaned}`;
  return prefixed.slice(0, 40);
}

interface EditableField {
  id: string;
  label: string;
  type: DynamicFieldType;
  required: boolean;
  optionsText: string;
}

function fieldsFromManifest(fields: DynamicFieldDef[]): EditableField[] {
  return fields.map((f, idx) => ({
    id: `${f.key}-${idx}`,
    label: f.label,
    type: f.type,
    required: Boolean(f.required),
    optionsText: (f.options ?? []).join(", "),
  }));
}

export default function ScreenStudioPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const initial = STUDIO_TEMPLATES[0];
  const [slug, setSlug] = React.useState(initial.manifest.module_slug);
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [displayName, setDisplayName] = React.useState(initial.manifest.title);
  const [description, setDescription] = React.useState(initial.description);
  const [icon, setIcon] = React.useState(initial.manifest.icon ?? "layers");

  const [statuses, setStatuses] = React.useState<DynamicStatusDef[]>(
    initial.manifest.statuses
  );
  const [newStatusLabel, setNewStatusLabel] = React.useState("");

  const [fields, setFields] = React.useState<EditableField[]>(() =>
    fieldsFromManifest(initial.manifest.fields)
  );

  const [includeKpis, setIncludeKpis] = React.useState(true);
  const [includeChart, setIncludeChart] = React.useState(true);
  const [includeBoard, setIncludeBoard] = React.useState(true);
  const [publishError, setPublishError] = React.useState<string | null>(null);
  const [builderSlugInput, setBuilderSlugInput] = React.useState("");
  const [builderState, setBuilderState] = React.useState<ScreenBuilderDto | null>(null);
  const [builderLoading, setBuilderLoading] = React.useState(false);
  const [builderError, setBuilderError] = React.useState<string | null>(null);
  const [draftUpdatedAt, setDraftUpdatedAt] = React.useState<string | null>(null);
  const [selectedRollbackVersion, setSelectedRollbackVersion] = React.useState("");
  const [draftStatus, setDraftStatus] = React.useState<string | null>(null);
  const [aiPrompt, setAiPrompt] = React.useState("");
  const [aiSummary, setAiSummary] = React.useState<{ engine: string; explanation: string } | null>(null);
  const [aiError, setAiError] = React.useState<string | null>(null);

  const aiGenerateMutation = useMutation({
    mutationFn: (prompt: string) => generateScreenWithAi(prompt),
    onSuccess: (res) => {
      const m = res.manifest;
      setAiError(null);
      setAiSummary({ engine: res.engine, explanation: res.explanation });
      setSlug(m.module_slug);
      setSlugEdited(true);
      setDisplayName(m.title);
      setDescription(m.description ?? "");
      setIcon(m.icon ?? "layers");
      setStatuses(m.statuses ?? [{ key: "open", label: "Open" }]);
      setFields(fieldsFromManifest(m.fields ?? []));
      const widgetTypes = new Set((m.widgets ?? []).map((w) => w.type));
      setIncludeKpis(widgetTypes.size === 0 || widgetTypes.has("kpi_card"));
      setIncludeChart(widgetTypes.size === 0 || widgetTypes.has("chart_bar"));
      setIncludeBoard(widgetTypes.size === 0 || widgetTypes.has("kanban_board"));
      setPublishError(null);
    },
    onError: (err: Error) => {
      setAiError(err.message);
    },
  });

  const builtManifest = React.useMemo<DynamicManifestV2>(() => {
    const safeSlug = toSnakeKey(slug || displayName, "custom_module");
    const safeStatuses = statuses
      .map((s) => ({
        key: toSnakeKey(s.key || s.label, "open"),
        label: s.label.trim().slice(0, 40) || "Open",
      }))
      .slice(0, 8);

    const usedFieldKeys = new Set<string>();
    const safeFields: DynamicFieldDef[] = fields.slice(0, 20).map((f, idx) => {
      const base = toSnakeKey(f.label, `field_${idx + 1}`);
      let key = base;
      let n = 2;
      while (usedFieldKeys.has(key)) {
        key = `${base.slice(0, 36)}_${n++}`;
      }
      usedFieldKeys.add(key);

      const out: DynamicFieldDef = {
        key,
        label: f.label.trim().slice(0, 60) || `Field ${idx + 1}`,
        type: f.type,
        required: f.required,
      };
      if (f.type === "select") {
        const opts = f.optionsText
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean)
          .slice(0, 25);
        out.options = opts.length > 0 ? opts : ["Option 1", "Option 2"];
      }
      return out;
    });

    const widgets: DynamicWidgetDef[] = [];
    if (includeKpis) {
      widgets.push({
        id: "kpi_total",
        type: "kpi_card",
        title: `Total ${displayName.trim() || "Items"}`.slice(0, 60),
        metric: "count",
      });
      const currencyField = safeFields.find((f) => f.type === "currency_aed");
      if (currencyField) {
        widgets.push({
          id: "kpi_amount",
          type: "kpi_card",
          title: `Total ${currencyField.label}`.slice(0, 60),
          metric: "sum_currency",
          field: currencyField.key,
        });
      }
    }
    if (includeChart) {
      widgets.push({
        id: "chart_status",
        type: "chart_bar",
        title: "Entries by Status",
        group_by: "status",
      });
    }
    widgets.push({
      id: "table_main",
      type: "data_table",
      title: "Records",
    });
    if (includeBoard) {
      widgets.push({
        id: "board_main",
        type: "kanban_board",
        title: "Status Board",
      });
    }

    return {
      schema_version: "2.0",
      module_slug: safeSlug,
      title: displayName.trim().slice(0, 80) || "Custom Module",
      description: description.trim().slice(0, 300),
      icon,
      statuses:
        safeStatuses.length > 0
          ? safeStatuses
          : [{ key: "open", label: "Open" }],
      fields:
        safeFields.length > 0
          ? safeFields
          : [{ key: "notes", label: "Notes", type: "text", required: false }],
      widgets,
    };
  }, [
    slug,
    displayName,
    description,
    icon,
    statuses,
    fields,
    includeKpis,
    includeChart,
    includeBoard,
  ]);

  const publishMutation = useMutation({
    mutationFn: () =>
      publishManifest({
        module_slug: builtManifest.module_slug,
        display_name: builtManifest.title,
        description: builtManifest.description ?? "",
        version: "1.0.0",
        manifest: builtManifest,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
      void queryClient.invalidateQueries({ queryKey: ["marketplace"] });
      router.push(`/modules/${res.slug}`);
    },
    onError: (err: Error) => setPublishError(err.message),
  });

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      saveScreenDraft(builderState?.module_slug ?? builtManifest.module_slug, {
        display_name: builtManifest.title,
        description: builtManifest.description ?? "",
        manifest: builtManifest,
        expected_updated_at: draftUpdatedAt,
      }),
    onSuccess: (res) => {
      setDraftUpdatedAt(res.updated_at);
      setDraftStatus("Draft saved.");
      void queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
    },
    onError: (err: Error) => setDraftStatus(err.message),
  });

  const publishDraftMutation = useMutation({
    mutationFn: () => {
      const slug = builderState?.module_slug ?? builtManifest.module_slug;
      if (!draftUpdatedAt) throw new Error("Save a draft first.");
      return publishScreenDraft(slug, draftUpdatedAt);
    },
    onSuccess: (res) => {
      setDraftUpdatedAt(null);
      setDraftStatus(`Published ${res.version}.`);
      setBuilderSlugInput(res.slug);
      void queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
      void loadBuilder();
    },
    onError: (err: Error) => setDraftStatus(err.message),
  });

  const rollbackMutation = useMutation({
    mutationFn: () => {
      const slug = builderState?.module_slug ?? builtManifest.module_slug;
      if (!selectedRollbackVersion) throw new Error("Select a version.");
      return rollbackScreen(slug, selectedRollbackVersion);
    },
    onSuccess: (res) => {
      setDraftStatus(`Rolled back to ${res.version}.`);
      setBuilderSlugInput(res.slug);
      void loadBuilder();
    },
    onError: (err: Error) => setDraftStatus(err.message),
  });

  async function loadBuilder() {
    const slugToLoad = builderSlugInput.trim().toLowerCase();
    if (!slugToLoad) return;
    setBuilderLoading(true);
    setBuilderError(null);
    setDraftStatus(null);
    try {
      const state = await fetchScreenBuilder(slugToLoad);
      setBuilderState(state);
      const source = state.draft?.manifest ?? state.manifest;
      if (source) {
        setSlug(state.module_slug);
        setSlugEdited(true);
        setDisplayName(
          state.draft?.display_name ?? state.title ?? source.title
        );
        setDescription(state.draft?.description ?? source.description ?? "");
        setIcon(source.icon ?? "layers");
        setStatuses(source.statuses ?? [{ key: "open", label: "Open" }]);
        setFields(fieldsFromManifest(source.fields ?? []));
        setIncludeKpis(
          (source.widgets ?? []).some((w) => w.type === "kpi_card")
        );
        setIncludeChart(
          (source.widgets ?? []).some((w) => w.type === "chart_bar")
        );
        setIncludeBoard(
          (source.widgets ?? []).some((w) => w.type === "kanban_board")
        );
      }
      setDraftUpdatedAt(state.draft?.updated_at ?? null);
      if (state.versions.length > 0) {
        setSelectedRollbackVersion(state.versions[0].version);
      }
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : "Failed to load screen");
      setBuilderState(null);
    } finally {
      setBuilderLoading(false);
    }
  }

  function loadTemplate(id: string) {
    const tpl = STUDIO_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    setSlug(tpl.manifest.module_slug);
    setSlugEdited(false);
    setDisplayName(tpl.manifest.title);
    setDescription(tpl.description);
    setIcon(tpl.manifest.icon ?? "layers");
    setStatuses(tpl.manifest.statuses);
    setFields(fieldsFromManifest(tpl.manifest.fields));
    setIncludeKpis(tpl.manifest.widgets.some((w) => w.type === "kpi_card"));
    setIncludeChart(tpl.manifest.widgets.some((w) => w.type === "chart_bar"));
    setIncludeBoard(tpl.manifest.widgets.some((w) => w.type === "kanban_board"));
    setPublishError(null);
  }

  function addStatus() {
    const label = newStatusLabel.trim();
    if (!label || statuses.length >= 8) return;
    const key = toSnakeKey(label, `status_${statuses.length + 1}`);
    if (statuses.some((s) => s.key === key)) return;
    setStatuses((prev) => [...prev, { key, label }]);
    setNewStatusLabel("");
  }

  function addField() {
    if (fields.length >= 20) return;
    setFields((prev) => [
      ...prev,
      {
        id: `fld-${Date.now()}-${prev.length}`,
        label: "",
        type: "text",
        required: false,
        optionsText: "",
      },
    ]);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <LayoutGrid className="size-5 text-primary" />
            <h2 className="text-xl font-semibold tracking-tight">
              Screen Studio
            </h2>
            <Badge variant="outline" className="text-[11px] font-normal">
              Private to workspace
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Create and manage custom screens for your team.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {STUDIO_TEMPLATES.map((tpl) => (
            <Button
              key={tpl.id}
              size="sm"
              variant="outline"
              onClick={() => loadTemplate(tpl.id)}
            >
              Load {tpl.name}
            </Button>
          ))}
        </div>
      </div>

      <Card className="rounded-xl border-border bg-card">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm font-semibold">Screen builder</CardTitle>
            <span className="text-[11px] text-muted-foreground">Plain English to schema</span>
          </div>
          <CardDescription className="text-xs">
            Describe the fields, stages, amounts, and dates your team tracks. ModuIQ generates the schema, metrics, table, and board ready to preview and publish.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && aiPrompt.trim().length >= 4 && !aiGenerateMutation.isPending) {
                  aiGenerateMutation.mutate(aiPrompt.trim());
                }
              }}
              placeholder="e.g. Build a clinic patient intake screen with phone, doctor, date, and fee in AED"
              className="h-9 flex-1 rounded-lg text-xs"
            />
            <Button
              size="sm"
              className="h-9 gap-1.5 rounded-lg text-xs"
              disabled={aiPrompt.trim().length < 4 || aiGenerateMutation.isPending}
              onClick={() => aiGenerateMutation.mutate(aiPrompt.trim())}
            >
              {aiGenerateMutation.isPending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" /> Generating…
                </>
              ) : (
                "Generate screen"
              )}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {AI_PROMPT_EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => {
                  setAiPrompt(example);
                  aiGenerateMutation.mutate(example);
                }}
                className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
              >
                {example.split(" with ")[0]}
              </button>
            ))}
          </div>
          {aiError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {aiError}
            </div>
          )}
          {aiSummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400">
              <span>{aiSummary.explanation}</span>
              <Badge variant="outline" className="rounded-md font-mono text-[11px] font-normal">
                {aiSummary.engine}
              </Badge>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Existing screen drafts</CardTitle>
          <CardDescription className="text-xs">
            Load a screen to edit its draft, publish a new version, or roll back.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="builder-slug" className="text-xs">
                Screen slug
              </Label>
              <Input
                id="builder-slug"
                value={builderSlugInput}
                onChange={(e) => setBuilderSlugInput(e.target.value)}
                placeholder="custom_risk_matrix"
                className="font-mono text-xs"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={builderLoading || !builderSlugInput.trim()}
              onClick={() => void loadBuilder()}
            >
              {builderLoading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : null}
              Load screen
            </Button>
          </div>
          {builderError && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {builderError}
            </div>
          )}
          {builderState && (
            <div className="space-y-2 text-xs text-muted-foreground">
              <div>
                Current version: {builderState.version ?? "none"} · Status:{" "}
                {draftUpdatedAt ? "draft pending" : "no draft"}
              </div>
              {draftStatus && (
                <div className="text-foreground">{draftStatus}</div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={saveDraftMutation.isPending}
                  onClick={() => {
                    setDraftStatus(null);
                    saveDraftMutation.mutate();
                  }}
                >
                  {saveDraftMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : null}
                  Save draft
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!draftUpdatedAt || publishDraftMutation.isPending}
                  onClick={() => {
                    setDraftStatus(null);
                    publishDraftMutation.mutate();
                  }}
                >
                  {publishDraftMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : null}
                  Publish draft
                </Button>
                {builderState.versions.length > 0 && (
                  <div className="flex items-center gap-2">
                    <Select
                      value={selectedRollbackVersion}
                      onValueChange={(v) => {
                        if (v) setSelectedRollbackVersion(v);
                      }}
                    >
                      <SelectTrigger className="h-8 w-36 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {builderState.versions.map((v) => (
                          <SelectItem key={v.version_id} value={v.version}>
                            {v.version}
                            {v.is_current ? " (current)" : ""}
                            {v.deprecated ? " (deprecated)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rollbackMutation.isPending}
                      onClick={() => {
                        setDraftStatus(null);
                        rollbackMutation.mutate();
                      }}
                    >
                      {rollbackMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : null}
                      Roll back
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* Left: Visual No-Code Builder (zero raw JSON exposed) */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium">
              Configure Screen
            </CardTitle>
            <CardDescription className="text-xs">
              Pick a template or customize fields, statuses, and views. Your module is built and validated privately server-side.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="st-name" className="text-xs">
                  Screen name
                </Label>
                <Input
                  id="st-name"
                  value={displayName}
                  onChange={(e) => {
                    const next = e.target.value;
                    setDisplayName(next);
                    if (!slugEdited) {
                      setSlug(toSnakeKey(next, "custom_module"));
                    }
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="st-slug" className="text-xs">
                  URL identifier
                </Label>
                <Input
                  id="st-slug"
                  value={slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                  placeholder="custom_risk_matrix"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="st-desc" className="text-xs">
                Description
              </Label>
              <Input
                id="st-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            {/* Workflow Statuses */}
            <div className="space-y-2">
              <Label className="text-xs">Workflow statuses</Label>
              <div className="flex flex-wrap gap-1.5">
                {statuses.map((st) => (
                  <Badge
                    key={st.key}
                    variant="secondary"
                    className="gap-1.5 py-1 pr-1.5 pl-2.5 text-[11px] font-normal"
                  >
                    {st.label}
                    {statuses.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove ${st.label}`}
                        onClick={() =>
                          setStatuses((prev) =>
                            prev.filter((item) => item.key !== st.key)
                          )
                        }
                        className="text-muted-foreground hover:text-destructive"
                      >
                        ×
                      </button>
                    )}
                  </Badge>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Add status (e.g. Approved)"
                  value={newStatusLabel}
                  onChange={(e) => setNewStatusLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addStatus();
                    }
                  }}
                  className="h-8 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!newStatusLabel.trim() || statuses.length >= 8}
                  onClick={addStatus}
                >
                  <Plus className="size-3.5" />
                  Add
                </Button>
              </div>
            </div>

            {/* Custom Fields */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Fields ({fields.length}/20)</Label>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={fields.length >= 20}
                  onClick={addField}
                >
                  <Plus className="size-3" />
                  Add field
                </Button>
              </div>
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {fields.map((field) => (
                  <div
                    key={field.id}
                    className="space-y-2 rounded-md border border-border bg-muted/20 p-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        placeholder="Field label"
                        value={field.label}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((f) =>
                              f.id === field.id
                                ? { ...f, label: e.target.value }
                                : f
                            )
                          )
                        }
                        className="h-8 flex-1 text-xs"
                      />
                      <Select
                        value={field.type}
                        onValueChange={(v) => {
                          if (!v) return;
                          setFields((prev) =>
                            prev.map((f) =>
                              f.id === field.id
                                ? {
                                    ...f,
                                    type: v as DynamicFieldType,
                                  }
                                : f
                            )
                          );
                        }}
                      >
                        <SelectTrigger className="h-8 w-32 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FIELD_TYPE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={field.required}
                          onChange={(e) =>
                            setFields((prev) =>
                              prev.map((f) =>
                                f.id === field.id
                                  ? { ...f, required: e.target.checked }
                                  : f
                              )
                            )
                          }
                        />
                        Req
                      </label>
                      {fields.length > 1 && (
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          aria-label="Remove field"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() =>
                            setFields((prev) =>
                              prev.filter((f) => f.id !== field.id)
                            )
                          }
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                    {field.type === "select" && (
                      <Input
                        placeholder="Dropdown options (comma-separated, e.g. Low, Medium, High)"
                        value={field.optionsText}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((f) =>
                              f.id === field.id
                                ? { ...f, optionsText: e.target.value }
                                : f
                            )
                          )
                        }
                        className="h-7 text-[11px]"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Widget View Toggles */}
            <div className="space-y-2">
              <Label className="text-xs">Included views &amp; widgets</Label>
              <div className="flex flex-wrap gap-2 text-xs">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 hover:bg-muted/30">
                  <input
                    type="checkbox"
                    checked={includeKpis}
                    onChange={(e) => setIncludeKpis(e.target.checked)}
                  />
                  KPI Cards
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 hover:bg-muted/30">
                  <input
                    type="checkbox"
                    checked={includeChart}
                    onChange={(e) => setIncludeChart(e.target.checked)}
                  />
                  Status Chart
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 hover:bg-muted/30">
                  <input
                    type="checkbox"
                    checked={includeBoard}
                    onChange={(e) => setIncludeBoard(e.target.checked)}
                  />
                  Status Board
                </label>
              </div>
            </div>

            {publishError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {publishError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3.5 text-emerald-600" />
                Processed &amp; validated strictly on the backend
              </span>
              <Button
                size="sm"
                disabled={!displayName.trim() || publishMutation.isPending}
                onClick={() => {
                  setPublishError(null);
                  publishMutation.mutate();
                }}
              >
                {publishMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Rocket className="size-3.5" />
                )}
                Publish module
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Right: Live Safe Renderer Preview */}
        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium">
              Live Preview
            </CardTitle>
            <CardDescription className="text-xs">
              Preview how this custom screen renders for your team. No code or raw schemas are exposed.
            </CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 overflow-x-auto">
            <DynamicWidgetRenderer
              manifest={builtManifest}
              records={[]}
              viewMode="table"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
