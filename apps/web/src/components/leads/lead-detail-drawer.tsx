"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Building2,
  CheckCircle2,
  Circle,
  Download,
  ExternalLink,
  FileText,
  Gauge,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  ScanLine,
  Send,
  Trash2,
  Upload,
  Users,
  Webhook,
} from "lucide-react";
import { EmiratesIdScanDialog } from "@/components/leads/emirates-id-scan-dialog";
import { useMe } from "@/hooks/use-me";
import {
  analyzeDocumentText,
  mapAnalysisToCustomFields,
  type DocumentAnalysisResult,
} from "@/lib/document-analyzer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  createDocumentUploadUrl,
  createLeadActivity,
  createTask,
  deleteDocument,
  deleteLead,
  getDocumentDownloadUrl,
  listDocuments,
  listTasks,
  updateLead,
  updateTask,
  type LeadDto,
  type TaskDto,
} from "@/lib/api-client";
import {
  DEFAULT_STAGE_ORDER,
  formatAed,
  PRIORITY_META,
  SOURCE_LABELS,
  STAGE_META,
  type LeadSource,
  type LeadStage,
} from "@/lib/crm-constants";
import { getStageLabel, type SectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

interface LeadDetailDrawerProps {
  lead: LeadDto | null;
  manifest: SectorManifest;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStageChange: (leadId: string, stage: LeadStage) => void;
}

export function LeadDetailDrawer({
  lead,
  manifest,
  open,
  onOpenChange,
  onStageChange,
}: LeadDetailDrawerProps) {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const hasOcrAddon = Boolean(
    me?.active_modules.some((m) => m.slug === "emirates_id_ocr")
  );
  const [noteInput, setNoteInput] = React.useState("");
  const [waReply, setWaReply] = React.useState("");
  const [noteKind, setNoteKind] = React.useState<"note" | "whatsapp" | "n8n">(
    "note"
  );
  const [notesDraft, setNotesDraft] = React.useState(lead?.notes ?? "");
  const [customDraft, setCustomDraft] = React.useState<Record<string, string>>(
    lead?.custom_data ?? {}
  );
  const [newTaskTitle, setNewTaskTitle] = React.useState("");
  const [newTaskDue, setNewTaskDue] = React.useState("");
  const [scanOpen, setScanOpen] = React.useState(false);
  const [docBusy, setDocBusy] = React.useState(false);
  const [docError, setDocError] = React.useState<string | null>(null);
  const [quickActKind, setQuickActKind] = React.useState<"note" | "call" | "email" | "meeting" | "whatsapp" | null>(null);
  const [quickActBody, setQuickActBody] = React.useState("");
  const [quickActSaved, setQuickActSaved] = React.useState<string | null>(null);

  const quickActMutation = useMutation({
    mutationFn: () =>
      createLeadActivity(lead?.id ?? "", {
        kind: quickActKind ?? "note",
        body: quickActBody.trim(),
      }),
    onSuccess: () => {
      const label = quickActKind ?? "activity";
      setQuickActBody("");
      setQuickActKind(null);
      setQuickActSaved(`Logged ${label}`);
      setTimeout(() => setQuickActSaved(null), 2200);
      if (lead?.id) {
        void queryClient.invalidateQueries({ queryKey: ["lead-360", lead.id] });
      }
      void queryClient.invalidateQueries({ queryKey: ["leads"] });
    },
  });

  // Sync notes & custom_data drafts whenever selected lead changes.
  const leadId = lead?.id ?? null;
  const leadNotes = lead?.notes ?? "";
  const leadCustom = lead?.custom_data ?? {};
  const [syncedLeadId, setSyncedLeadId] = React.useState<string | null>(leadId);
  if (syncedLeadId !== leadId) {
    setSyncedLeadId(leadId);
    setNotesDraft(leadNotes);
    setCustomDraft(leadCustom);
    setNoteInput("");
    setWaReply("");
  }

  const tasksQuery = useQuery({
    queryKey: ["tasks", { lead_id: leadId }],
    queryFn: () => listTasks({ lead_id: leadId! }),
    enabled: Boolean(open && leadId),
  });

  const documentsQuery = useQuery({
    queryKey: ["documents", { lead_id: leadId }],
    queryFn: () => listDocuments(leadId!),
    enabled: Boolean(open && leadId),
  });

  const deleteDocMutation = useMutation({
    mutationFn: (docId: string) => deleteDocument(docId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["documents", { lead_id: leadId }] });
    },
  });

  async function handleUploadDocument(file: File | undefined) {
    if (!file || !lead) return;
    setDocError(null);
    const allowed = new Set([
      "application/pdf",
      "image/png",
      "image/jpeg",
      "image/webp",
      "text/plain",
      "text/csv",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ]);
    if (!allowed.has(file.type)) {
      setDocError("Unsupported file. Upload PDF, PNG, JPG, WebP, TXT, CSV, XLSX, or DOCX.");
      return;
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      setDocError("File must be 10 MB or smaller.");
      return;
    }

    setDocBusy(true);
    try {
      let analysis: DocumentAnalysisResult = {
        documentType: "General Document",
        confidence: "Low",
        verified: false,
        fields: [],
      };
      if (file.type === "text/plain" || file.type === "text/csv") {
        const txt = await file.text();
        analysis = analyzeDocumentText(txt);
      } else if (file.type.startsWith("image/")) {
        const { createWorker } = await import("tesseract.js");
        const url = URL.createObjectURL(file);
        const worker = await createWorker("eng");
        try {
          const res = await worker.recognize(url);
          analysis = analyzeDocumentText(res.data.text ?? "");
        } finally {
          URL.revokeObjectURL(url);
          await worker.terminate();
        }
      }

      const extracted: Record<string, string> = {};
      for (const f of analysis.fields) {
        if (f.value.trim()) extracted[f.label] = f.value.trim();
      }
      const expiryField = analysis.fields.find((f) => f.key === "expiry_date");

      const { upload_url } = await createDocumentUploadUrl({
        lead_id: lead.id,
        file_name: file.name,
        content_type: file.type,
        size_bytes: file.size,
        doc_type: analysis.documentType,
        is_verified: analysis.verified,
        expiry_date: expiryField?.value || null,
        extracted_json: extracted,
      });

      const putRes = await fetch(upload_url, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`Upload failed (${putRes.status}).`);
      }

      void queryClient.invalidateQueries({ queryKey: ["documents", { lead_id: lead.id }] });
      const mapped = mapAnalysisToCustomFields(
        analysis,
        manifest.custom_fields.map((f) => f.key)
      );
      const summary = analysis.fields.map((f) => `${f.label}: ${f.value}`).join(" · ");
      patchLeadMutation.mutate({
        id: lead.id,
        payload: {
          ...(Object.keys(mapped).length > 0
            ? { custom_data: { ...customDraft, ...mapped } }
            : {}),
          append_note: summary
            ? `Uploaded [${analysis.documentType}] ${file.name} — ${summary}`
            : `Uploaded document: ${file.name} (${analysis.documentType})`,
          append_kind: "note",
        },
      });
    } catch (err) {
      setDocError(err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setDocBusy(false);
    }
  }

  async function handleDownloadDocument(docId: string) {
    try {
      setDocError(null);
      const res = await getDocumentDownloadUrl(docId);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setDocError(err instanceof Error ? err.message : "Could not get download link.");
    }
  }

  const patchLeadMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Parameters<typeof updateLead>[1];
    }) => updateLead(id, payload),
    onSuccess: (updated) => {
      queryClient.setQueryData<LeadDto[]>(["leads"], (prev) =>
        prev ? prev.map((l) => (l.id === updated.id ? updated : l)) : [updated]
      );
      setNoteInput("");
      setWaReply("");
    },
  });

  const deleteLeadMutation = useMutation({
    mutationFn: (id: string) => deleteLead(id),
    onSuccess: (_, id) => {
      queryClient.setQueryData<LeadDto[]>(["leads"], (prev) =>
        prev ? prev.filter((l) => l.id !== id) : []
      );
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      onOpenChange(false);
    },
  });

  const createTaskMutation = useMutation({
    mutationFn: createTask,
    onSuccess: () => {
      setNewTaskTitle("");
      setNewTaskDue("");
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  const toggleTaskMutation = useMutation({
    mutationFn: (task: TaskDto) =>
      updateTask(task.id, { status: task.status === "done" ? "open" : "done" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  if (!lead) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-full sm:max-w-lg" />
      </Sheet>
    );
  }

  const stageMeta = STAGE_META[lead.stage as LeadStage] ?? STAGE_META.new;
  const sectorStage = getStageLabel(manifest, lead.stage as LeadStage);
  const sourceLabel = SOURCE_LABELS[lead.source as LeadSource] ?? lead.source;
  const allEvents = lead.activity_log ?? [];
  const timeline = [...allEvents].reverse();
  const threadEvents = allEvents.filter(
    (ev) =>
      ev.kind === "whatsapp" ||
      ev.kind === "webhook" ||
      ev.kind === "meta_ads" ||
      ev.kind === "n8n"
  );
  const waDigits = (lead.phone ?? "").replace(/\D/g, "");
  const hasWhatsAppPhone = waDigits.length >= 7;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        {/* Header */}
        <SheetHeader className="border-b border-border px-5 py-4 pr-12">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={cn("h-5 px-2 text-[11px] font-medium", stageMeta.badgeClass)}
            >
              {sectorStage.label}
            </Badge>
            <Badge variant="secondary" className="h-5 px-2 text-[11px] font-normal">
              {sourceLabel}
            </Badge>
            {lead.ai_score !== null && (
              <Badge
                variant="outline"
                className="h-5 gap-1 px-2 text-[11px] font-normal"
              >
                <Gauge className="size-3" />
                Score {lead.ai_score}/100
              </Badge>
            )}
            <Link
              href={`/leads/${lead.id}`}
              onClick={() => onOpenChange(false)}
              className="ml-auto inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted"
            >
              <ExternalLink className="size-3" />
              Open 360° Record
            </Link>
          </div>
          <SheetTitle className="mt-1 text-base font-semibold tracking-tight">
            {lead.full_name}
          </SheetTitle>
          <SheetDescription className="text-xs tabular-nums">
            {formatAed(lead.estimated_value_aed)} estimated value
          </SheetDescription>

          {/* Quick-Activity Icon Strip */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                { kind: "note", label: "Note", icon: FileText },
                { kind: "call", label: "Call", icon: Phone },
                { kind: "email", label: "Email", icon: Mail },
                { kind: "meeting", label: "Meeting", icon: Users },
                { kind: "whatsapp", label: "WhatsApp", icon: MessageSquare },
              ] as const
            ).map(({ kind, label, icon: Icon }) => (
              <button
                key={kind}
                type="button"
                onClick={() => setQuickActKind((prev) => (prev === kind ? null : kind))}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors",
                  quickActKind === kind
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                <Icon className="size-3" />
                {label}
              </button>
            ))}
            {quickActSaved && (
              <span className="ml-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                ✓ {quickActSaved}
              </span>
            )}
          </div>
          {quickActKind && (
            <div className="mt-2 flex gap-1.5">
              <Input
                placeholder={`Quick ${quickActKind} summary…`}
                value={quickActBody}
                onChange={(e) => setQuickActBody(e.target.value)}
                className="h-8 flex-1 text-xs"
                autoFocus
              />
              <Button
                size="sm"
                className="h-8 px-2.5 text-xs"
                disabled={!quickActBody.trim() || quickActMutation.isPending}
                onClick={() => quickActMutation.mutate()}
              >
                {quickActMutation.isPending ? <Loader2 className="size-3.5 animate-spin" /> : "Log"}
              </Button>
            </div>
          )}
        </SheetHeader>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-4">
          {/* Contact metadata & stage selector */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="drawer-stage" className="text-[11px] text-muted-foreground">
                Pipeline stage
              </Label>
              <select
                id="drawer-stage"
                value={lead.stage}
                onChange={(e) => onStageChange(lead.id, e.target.value as LeadStage)}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {DEFAULT_STAGE_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {getStageLabel(manifest, s).label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1 text-xs">
              <span className="text-[11px] text-muted-foreground">Details</span>
              <div className="space-y-1 pt-0.5 text-muted-foreground">
                {lead.company_name && (
                  <div className="flex items-center gap-2 truncate">
                    <Building2 className="size-3.5 shrink-0" />
                    <span className="truncate">{lead.company_name}</span>
                  </div>
                )}
                {lead.phone && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 truncate">
                      <Phone className="size-3.5 shrink-0" />
                      <span className="truncate font-mono text-[11px]">
                        {lead.phone}
                      </span>
                    </div>
                    <a
                      href={`tel:${lead.phone.replace(/[^+\d]/g, "")}`}
                      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-[10px] font-medium text-foreground transition-colors hover:bg-muted"
                    >
                      <Phone className="size-2.5" />
                      Call
                    </a>
                  </div>
                )}
                {lead.email && (
                  <div className="flex items-center gap-2 truncate">
                    <Mail className="size-3.5 shrink-0" />
                    <span className="truncate">{lead.email}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <Separator />

          {/* Sector-specific UAE compliance & custom fields */}
          {manifest.custom_fields.length > 0 && (
            <>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-xs font-medium">
                    {manifest.sector_label} Fields
                  </Label>
                  <div className="flex items-center gap-1.5">
                    {hasOcrAddon ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setScanOpen(true)}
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
                        Scan doc
                      </Link>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={patchLeadMutation.isPending}
                      onClick={() =>
                        patchLeadMutation.mutate({
                          id: lead.id,
                          payload: { custom_data: customDraft },
                        })
                      }
                    >
                      Save fields
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {manifest.custom_fields.map((field) => (
                    <div key={field.key} className="space-y-1">
                      <Label
                        htmlFor={`cf-${field.key}`}
                        className="text-[11px] text-muted-foreground"
                      >
                        {field.label}
                      </Label>
                      <Input
                        id={`cf-${field.key}`}
                        type={field.type === "date" ? "date" : "text"}
                        placeholder={field.placeholder ?? ""}
                        value={customDraft[field.key] ?? ""}
                        onChange={(e) =>
                          setCustomDraft((prev) => ({
                            ...prev,
                            [field.key]: e.target.value,
                          }))
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
              <Separator />
            </>
          )}

          {/* Summary notes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="drawer-notes" className="text-xs font-medium">
                Lead notes
              </Label>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={
                  notesDraft === lead.notes || patchLeadMutation.isPending
                }
                onClick={() =>
                  patchLeadMutation.mutate({
                    id: lead.id,
                    payload: { notes: notesDraft },
                  })
                }
              >
                Save notes
              </Button>
            </div>
            <Textarea
              id="drawer-notes"
              rows={3}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Qualification summary, requirements, VAT details…"
              className="text-xs"
            />
          </div>

          <Separator />

          {/* Linked tasks */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium">Linked tasks &amp; follow-ups</h3>
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                {tasksQuery.data?.length ?? 0}
              </Badge>
            </div>

            {tasksQuery.isLoading ? (
              <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Loading linked tasks…
              </div>
            ) : (tasksQuery.data ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No tasks linked yet. Add a follow-up below.
              </p>
            ) : (
              <div className="space-y-1.5">
                {tasksQuery.data?.map((task) => {
                  const done = task.status === "done";
                  return (
                    <div
                      key={task.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-2.5 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => toggleTaskMutation.mutate(task)}
                        className="flex min-w-0 items-center gap-2 text-left"
                      >
                        {done ? (
                          <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
                        ) : (
                          <Circle className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <span
                          className={cn(
                            "truncate text-xs",
                            done && "text-muted-foreground line-through"
                          )}
                        >
                          {task.title}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {task.due_date && (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {task.due_date}
                          </span>
                        )}
                        <Badge
                          variant="outline"
                          className={cn(
                            "h-4 px-1.5 text-[10px] font-normal",
                            PRIORITY_META[task.priority].className
                          )}
                        >
                          {PRIORITY_META[task.priority].label}
                        </Badge>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newTaskTitle.trim()) return;
                createTaskMutation.mutate({
                  lead_id: lead.id,
                  title: newTaskTitle.trim(),
                  due_date: newTaskDue || null,
                  priority: "medium",
                });
              }}
              className="flex items-center gap-2 pt-1"
            >
              <Input
                placeholder="Add follow-up task…"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                className="h-8 text-xs"
              />
              <Input
                type="date"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="h-8 w-36 text-xs"
              />
              <Button
                type="submit"
                size="icon-sm"
                variant="outline"
                disabled={!newTaskTitle.trim() || createTaskMutation.isPending}
                aria-label="Add task"
              >
                <Plus className="size-3.5" />
              </Button>
            </form>
          </div>

          <Separator />

          {/* Stored Documents (Neon Object Storage + Auto-Classification) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-medium">Documents &amp; attachments</h3>
                <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">
                  {documentsQuery.data?.length ?? 0}
                </Badge>
              </div>
              <label className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-muted">
                {docBusy ? (
                  <>
                    <Loader2 className="size-3 animate-spin" />
                    Uploading…
                  </>
                ) : (
                  <>
                    <Upload className="size-3" />
                    Upload file
                  </>
                )}
                <input
                  type="file"
                  disabled={docBusy}
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.xlsx,.docx"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    void handleUploadDocument(f);
                  }}
                />
              </label>
            </div>

            {docError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive"
              >
                {docError}
              </div>
            )}

            {documentsQuery.isLoading ? (
              <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Loading documents…
              </div>
            ) : (documentsQuery.data ?? []).length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                No files uploaded yet. Upload PDFs, IDs, licenses, or receipts —
                images &amp; text are auto-classified and stored privately.
              </p>
            ) : (
              <div className="space-y-1.5">
                {documentsQuery.data?.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-2.5 py-2"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <FileText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-xs font-medium text-foreground">
                          {doc.file_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal">
                            {doc.doc_type}
                          </Badge>
                          <span>{(doc.size_bytes / 1024).toFixed(1)} KB</span>
                          {doc.expiry_date && (
                            <span className="font-mono">Exp {doc.expiry_date}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Download ${doc.file_name}`}
                        onClick={() => void handleDownloadDocument(doc.id)}
                      >
                        <Download className="size-3" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove ${doc.file_name}`}
                        disabled={deleteDocMutation.isPending}
                        onClick={() => deleteDocMutation.mutate(doc.id)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Separator />

          {/* Live WhatsApp & Webhook Thread */}
          <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <MessageSquare className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                WhatsApp &amp; Webhook Thread
                <Badge
                  variant="secondary"
                  className="h-4 px-1.5 text-[10px] font-normal"
                >
                  {threadEvents.length}
                </Badge>
              </div>
              {hasWhatsAppPhone && (
                <a
                  href={`https://wa.me/${waDigits}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 text-[10px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  Open WhatsApp
                  <ExternalLink className="size-2.5" />
                </a>
              )}
            </div>

            {threadEvents.length === 0 ? (
              <div className="rounded-md border border-dashed border-border bg-background/60 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
                No messages logged yet. Replies logged below and inbound events
                from WhatsApp, Meta Ads, or n8n appear here.{" "}
                <Link
                  href="/settings/mcp/tokens"
                  className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
                >
                  Manage access tokens
                </Link>
                .
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {threadEvents.map((ev) => {
                  const isInbound = ev.direction === "inbound";
                  const channelLabel =
                    ev.kind === "meta_ads"
                      ? "Meta Ads"
                      : ev.kind === "webhook"
                        ? "Webhook"
                        : ev.kind === "n8n"
                          ? "Automation"
                          : "WhatsApp";
                  return (
                    <div
                      key={ev.id}
                      className={cn(
                        "flex flex-col",
                        isInbound ? "items-start" : "items-end"
                      )}
                    >
                      <div
                        className={cn(
                          "max-w-[90%] rounded-lg border px-2.5 py-2 text-xs leading-relaxed",
                          isInbound
                            ? "border-border bg-background text-foreground"
                            : "border-emerald-500/25 bg-emerald-500/10 text-foreground"
                        )}
                      >
                        <div className="mb-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                          <span className="font-medium text-foreground/80">
                            {isInbound ? "Inbound" : "Outbound"}
                          </span>
                          <span>·</span>
                          <span>{channelLabel}</span>
                        </div>
                        <p className="break-words whitespace-pre-wrap">
                          {ev.message}
                        </p>
                        <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                          {new Date(ev.at).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!waReply.trim()) return;
                patchLeadMutation.mutate({
                  id: lead.id,
                  payload: {
                    append_note: waReply.trim(),
                    append_kind: "whatsapp",
                  },
                });
              }}
              className="flex gap-2 pt-0.5"
            >
              <Input
                placeholder="Log WhatsApp reply…"
                value={waReply}
                onChange={(e) => setWaReply(e.target.value)}
                className="h-8 bg-background text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={!waReply.trim() || patchLeadMutation.isPending}
              >
                <Send className="size-3.5" />
                Log
              </Button>
            </form>
          </div>

          {/* Quick Call Log */}
          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <p className="text-xs font-medium text-foreground">Log a call</p>
            <div className="flex flex-wrap gap-1.5">
              {[
                "Answered",
                "No answer",
                "Voicemail",
                "Callback requested",
              ].map((outcome) => (
                <Button
                  key={outcome}
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={patchLeadMutation.isPending}
                  onClick={() =>
                    patchLeadMutation.mutate({
                      id: lead.id,
                      payload: {
                        append_note: `Call logged: ${outcome}`,
                        append_kind: "call",
                      },
                    })
                  }
                >
                  <Phone className="size-2.5" />
                  {outcome}
                </Button>
              ))}
            </div>
          </div>

          {/* Activity Timeline */}
          <div className="space-y-3">
            <h3 className="text-xs font-medium">Activity timeline</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!noteInput.trim()) return;
                patchLeadMutation.mutate({
                  id: lead.id,
                  payload: {
                    append_note: noteInput.trim(),
                    append_kind: noteKind,
                  },
                });
              }}
              className="space-y-2"
            >
              <div className="flex items-center gap-1.5">
                {(["note", "whatsapp", "n8n"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setNoteKind(k)}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[10px] capitalize transition-colors",
                      noteKind === k
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {k}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder={`Log ${noteKind} update…`}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  className="h-8 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!noteInput.trim() || patchLeadMutation.isPending}
                >
                  <Send className="size-3.5" />
                </Button>
              </div>
            </form>

            <div className="space-y-2">
              {timeline.map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start gap-2.5 rounded-md border border-border/70 bg-background px-3 py-2"
                >
                  {ev.kind === "whatsapp" ? (
                    <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
                  ) : ev.kind === "n8n" ? (
                    <Webhook className="mt-0.5 size-3.5 shrink-0 text-indigo-500" />
                  ) : (
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-xs leading-relaxed text-foreground">
                      {ev.message}
                    </p>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      {ev.kind} · {new Date(ev.at).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border px-5 py-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={deleteLeadMutation.isPending}
            onClick={() => deleteLeadMutation.mutate(lead.id)}
          >
            <Archive className="size-3.5" />
            Archive lead
          </Button>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </SheetContent>

      <EmiratesIdScanDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        onApply={(result: DocumentAnalysisResult) => {
          const mapped = mapAnalysisToCustomFields(
            result,
            manifest.custom_fields.map((f) => f.key)
          );
          const nextCustom = { ...customDraft, ...mapped };
          setCustomDraft(nextCustom);
          const summaryParts = result.fields.map((f) => `${f.label}: ${f.value}`);
          patchLeadMutation.mutate({
            id: lead.id,
            payload: {
              ...(result.suggestedName ? { full_name: result.suggestedName } : {}),
              custom_data: nextCustom,
              ...(summaryParts.length > 0
                ? {
                    append_note: `Document analyzed [${result.documentType}${result.verified ? " · Verified" : ""}]: ${summaryParts.join(" · ")}`,
                    append_kind: "note",
                  }
                : {}),
            },
          });
        }}
      />
    </Sheet>
  );
}
