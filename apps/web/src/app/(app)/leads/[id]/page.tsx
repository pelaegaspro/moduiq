"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Circle,
  FileText,
  Gauge,
  Loader2,
  Mail,
  MessageSquare,
  Pause,
  Phone,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  Workflow,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
import {
  advanceEnrollment,
  createLeadActivity,
  createTask,
  enrollLeadInSequence,
  getLead360,
  listSequences,
  recalculateLeadScore,
  updateEnrollmentStatus,
  updateLead,
  updateTask,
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
import { getStageLabel, resolveSectorManifest } from "@/lib/sector-blueprints";
import { cn } from "@/lib/utils";

type ActivityKind = "note" | "call" | "email" | "meeting" | "whatsapp";

const ACTIVITY_TABS: { kind: ActivityKind; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { kind: "note", label: "Note", icon: FileText },
  { kind: "call", label: "Call", icon: Phone },
  { kind: "email", label: "Email", icon: Mail },
  { kind: "meeting", label: "Meeting", icon: Users },
  { kind: "whatsapp", label: "WhatsApp", icon: MessageSquare },
];

export default function Lead360Page() {
  const params = useParams<{ id: string }>();
  const leadId = params?.id ?? "";
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const manifest = resolveSectorManifest(me);

  const [activeTab, setActiveTab] = React.useState<ActivityKind>("note");
  const [timelineFilter, setTimelineFilter] = React.useState<string>("all");
  const [subject, setSubject] = React.useState("");
  const [body, setBody] = React.useState("");
  const [callOutcome, setCallOutcome] = React.useState("Connected");
  const [callDuration, setCallDuration] = React.useState("5");
  const [newTaskTitle, setNewTaskTitle] = React.useState("");
  const [newTaskDue, setNewTaskDue] = React.useState("");
  const [selectedSeqId, setSelectedSeqId] = React.useState("");

  const recordQuery = useQuery({
    queryKey: ["lead-360", leadId],
    queryFn: () => getLead360(leadId),
    enabled: Boolean(leadId),
  });

  const sequencesQuery = useQuery({
    queryKey: ["sequences"],
    queryFn: listSequences,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["lead-360", leadId] });
    void queryClient.invalidateQueries({ queryKey: ["leads"] });
  };

  const logActivityMutation = useMutation({
    mutationFn: () =>
      createLeadActivity(leadId, {
        kind: activeTab,
        subject: subject.trim() || undefined,
        body: body.trim(),
        outcome: activeTab === "call" ? callOutcome : undefined,
        duration_minutes:
          activeTab === "call" && callDuration ? Number(callDuration) : undefined,
      }),
    onSuccess: () => {
      setSubject("");
      setBody("");
      invalidate();
    },
  });

  const rescoreMutation = useMutation({
    mutationFn: () => recalculateLeadScore(leadId),
    onSuccess: invalidate,
  });

  const updateLeadMutation = useMutation({
    mutationFn: (patch: Parameters<typeof updateLead>[1]) => updateLead(leadId, patch),
    onSuccess: invalidate,
  });

  const createTaskMutation = useMutation({
    mutationFn: () =>
      createTask({
        lead_id: leadId,
        title: newTaskTitle.trim(),
        due_date: newTaskDue || null,
      }),
    onSuccess: () => {
      setNewTaskTitle("");
      setNewTaskDue("");
      invalidate();
    },
  });

  const toggleTaskMutation = useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      updateTask(id, { status: done ? "open" : "done" }),
    onSuccess: invalidate,
  });

  const enrollMutation = useMutation({
    mutationFn: (seqId: string) => enrollLeadInSequence(seqId, leadId),
    onSuccess: () => {
      setSelectedSeqId("");
      invalidate();
    },
  });

  const enrollmentStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "paused" | "unenrolled" }) =>
      updateEnrollmentStatus(id, status),
    onSuccess: invalidate,
  });

  const advanceMutation = useMutation({
    mutationFn: (id: string) => advanceEnrollment(id),
    onSuccess: invalidate,
  });

  if (recordQuery.isLoading) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" /> Loading Contact 360° Record…
      </div>
    );
  }

  if (recordQuery.isError || !recordQuery.data) {
    return (
      <div className="space-y-4">
        <Link href="/leads" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" /> Back to Pipeline
        </Link>
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Contact record not found or you do not have permission to view it.
          </CardContent>
        </Card>
      </div>
    );
  }

  const { lead, activities, tasks, quotations, documents, enrollments } = recordQuery.data;
  const stageMeta = getStageLabel(manifest, lead.stage as LeadStage);
  const stageBadgeClass =
    STAGE_META[lead.stage as LeadStage]?.badgeClass ?? STAGE_META.new.badgeClass;
  const score = lead.ai_score ?? 0;
  const scoreTier = score >= 70 ? "Hot" : score >= 40 ? "Warm" : "Cold";
  const breakdown = (lead.score_breakdown ?? {}) as Record<string, number>;

  const filteredActivities = activities.filter((a) =>
    timelineFilter === "all" ? true : a.kind === timelineFilter
  );

  const activeSequences = (sequencesQuery.data ?? []).filter((s) => s.is_active);

  return (
    <div className="space-y-5">
      {/* Top breadcrumb & quick header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/leads">
            <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
              <ArrowLeft className="size-3.5" /> Pipeline
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{lead.full_name}</h1>
              <Badge variant="outline" className={cn("text-[11px]", stageBadgeClass)}>
                {stageMeta.label}
              </Badge>
              <Badge variant="secondary" className="text-[11px]">
                {SOURCE_LABELS[lead.source as LeadSource] ?? lead.source}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {lead.company_name ? `${lead.company_name} · ` : ""}
              {lead.email ?? "No email"} · {lead.phone ?? "No phone"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="rounded-lg border border-border bg-card px-3 py-1.5 text-right">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Deal Value</div>
            <div className="text-sm font-semibold tabular-nums">{formatAed(lead.estimated_value_aed)}</div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 text-xs"
            onClick={() => rescoreMutation.mutate()}
            disabled={rescoreMutation.isPending}
          >
            <RefreshCw className={cn("size-3.5", rescoreMutation.isPending && "animate-spin")} />
            Score: {score}/100 ({scoreTier})
          </Button>
        </div>
      </div>

      {/* 3-column Contact 360° layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN: Contact Properties, Score Breakdown & Sequences */}
        <div className="space-y-4 lg:col-span-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">About this Contact</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">Pipeline Stage</Label>
                <select
                  value={lead.stage}
                  onChange={(e) => updateLeadMutation.mutate({ stage: e.target.value })}
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  {DEFAULT_STAGE_ORDER.map((s) => (
                    <option key={s} value={s}>
                      {getStageLabel(manifest, s).label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">Expected Close Date</Label>
                <Input
                  type="date"
                  value={lead.expected_close_date ?? ""}
                  onChange={(e) =>
                    updateLeadMutation.mutate({ expected_close_date: e.target.value || null })
                  }
                  className="h-8 text-xs"
                />
              </div>

              {lead.stage === "lost" && (
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">Lost Reason</Label>
                  <Input
                    placeholder="Price, timing, competitor…"
                    defaultValue={lead.lost_reason ?? ""}
                    onBlur={(e) =>
                      updateLeadMutation.mutate({ lost_reason: e.target.value || null })
                    }
                    className="h-8 text-xs"
                  />
                </div>
              )}

              <Separator />
              <div className="space-y-1.5 text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Building2 className="size-3.5 shrink-0" />
                  <span className="truncate">{lead.company_name ?? "No company"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Mail className="size-3.5 shrink-0" />
                  <span className="truncate">{lead.email ?? "No email"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="size-3.5 shrink-0" />
                  <span className="truncate">{lead.phone ?? "No phone"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Calendar className="size-3.5 shrink-0" />
                  <span>
                    Last contacted:{" "}
                    {lead.last_contacted_at
                      ? new Date(lead.last_contacted_at).toLocaleDateString()
                      : "Never"}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Lead Score Breakdown */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                  <Gauge className="size-4 text-primary" /> Lead Score
                </CardTitle>
                <Badge variant={score >= 70 ? "default" : "secondary"} className="text-[11px]">
                  {score}/100 · {scoreTier}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full transition-all",
                    score >= 70 ? "bg-emerald-500" : score >= 40 ? "bg-amber-500" : "bg-sky-500"
                  )}
                  style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px] text-muted-foreground">
                <div>Profile: {breakdown.profile ?? "—"}/30</div>
                <div>Value: {breakdown.deal_value ?? "—"}/25</div>
                <div>Stage: {breakdown.stage ?? "—"}/25</div>
                <div>Activity: {breakdown.engagement ?? "—"}/20</div>
              </div>
            </CardContent>
          </Card>

          {/* Sequence Enrollments */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <Workflow className="size-4 text-primary" /> Sequences
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex gap-1.5">
                <select
                  value={selectedSeqId}
                  onChange={(e) => setSelectedSeqId(e.target.value)}
                  className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">Enroll in sequence…</option>
                  {activeSequences.map((seq) => (
                    <option key={seq.id} value={seq.id}>
                      {seq.name} ({seq.steps.length} steps)
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  disabled={!selectedSeqId || enrollMutation.isPending}
                  onClick={() => selectedSeqId && enrollMutation.mutate(selectedSeqId)}
                >
                  Enroll
                </Button>
              </div>

              {enrollments.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">Not enrolled in any sequence.</p>
              ) : (
                <div className="space-y-2">
                  {enrollments.map((enr) => (
                    <div key={enr.id} className="rounded-md border border-border p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-medium">{enr.sequence_name}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {enr.status}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Step {enr.current_step} of {enr.total_steps}
                      </div>
                      {enr.status === "active" && (
                        <div className="flex gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 flex-1 text-[10px]"
                            onClick={() => advanceMutation.mutate(enr.id)}
                          >
                            <Send className="mr-1 size-3" /> Send Next
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[10px]"
                            onClick={() =>
                              enrollmentStatusMutation.mutate({ id: enr.id, status: "paused" })
                            }
                          >
                            <Pause className="size-3" />
                          </Button>
                        </div>
                      )}
                      {enr.status === "paused" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-6 w-full text-[10px]"
                          onClick={() =>
                            enrollmentStatusMutation.mutate({ id: enr.id, status: "active" })
                          }
                        >
                          <Play className="mr-1 size-3" /> Resume
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* CENTER COLUMN: Multi-Channel Activity Composer & Unified Timeline */}
        <div className="space-y-4 lg:col-span-6">
          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
                {ACTIVITY_TABS.map(({ kind, label, icon: Icon }) => (
                  <Button
                    key={kind}
                    type="button"
                    variant={activeTab === kind ? "secondary" : "ghost"}
                    size="sm"
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    onClick={() => setActiveTab(kind)}
                  >
                    <Icon className="size-3.5" /> {label}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {(activeTab === "email" || activeTab === "meeting") && (
                <Input
                  placeholder={activeTab === "email" ? "Email subject…" : "Meeting title…"}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="h-8 text-xs"
                />
              )}
              {activeTab === "call" && (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={callOutcome}
                    onChange={(e) => setCallOutcome(e.target.value)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="Connected">Connected</option>
                    <option value="No Answer">No Answer</option>
                    <option value="Voicemail">Voicemail</option>
                    <option value="Busy">Busy</option>
                  </select>
                  <Input
                    type="number"
                    min={0}
                    placeholder="Duration (mins)"
                    value={callDuration}
                    onChange={(e) => setCallDuration(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              )}
              <Textarea
                rows={3}
                placeholder={`Log a ${activeTab}…`}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="text-xs"
              />
              <div className="flex justify-end">
                <Button
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  disabled={!body.trim() || logActivityMutation.isPending}
                  onClick={() => logActivityMutation.mutate()}
                >
                  {logActivityMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                  Log {activeTab}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Timeline Filter + Events */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold">
                  Activity Timeline ({filteredActivities.length})
                </CardTitle>
                <div className="flex flex-wrap gap-1">
                  {["all", "note", "call", "email", "whatsapp", "meeting", "sequence"].map((f) => (
                    <Button
                      key={f}
                      variant={timelineFilter === f ? "secondary" : "ghost"}
                      size="sm"
                      className="h-6 px-2 text-[11px] capitalize"
                      onClick={() => setTimelineFilter(f)}
                    >
                      {f}
                    </Button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {filteredActivities.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No logged activities yet. Log a note, call, email, or WhatsApp message above.
                </p>
              ) : (
                filteredActivities.map((act) => (
                  <div
                    key={act.id}
                    className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {act.kind}
                        </Badge>
                        {act.outcome && (
                          <Badge variant="secondary" className="text-[10px]">
                            {act.outcome}
                            {act.duration_minutes ? ` · ${act.duration_minutes}m` : ""}
                          </Badge>
                        )}
                        {act.subject && <span className="font-medium">{act.subject}</span>}
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(act.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap text-foreground/90">{act.body}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT COLUMN: Associated Tasks, Quotations & Documents */}
        <div className="space-y-4 lg:col-span-3">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">Tasks ({tasks.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="flex gap-1.5">
                <Input
                  placeholder="Follow-up task…"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="h-8 text-xs"
                />
                <Button
                  size="sm"
                  className="h-8 px-2"
                  disabled={!newTaskTitle.trim() || createTaskMutation.isPending}
                  onClick={() => createTaskMutation.mutate()}
                >
                  <Plus className="size-3.5" />
                </Button>
              </div>
              <Input
                type="date"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="h-7 text-[11px]"
              />
              <div className="space-y-1.5">
                {tasks.map((t) => {
                  const isDone = t.status === "done";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTaskMutation.mutate({ id: t.id, done: isDone })}
                      className="flex w-full items-start gap-2 rounded-md border border-border p-2 text-left hover:bg-muted/40"
                    >
                      {isDone ? (
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className={cn("truncate font-medium", isDone && "line-through text-muted-foreground")}>
                          {t.title}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                          <span className={PRIORITY_META[t.priority as keyof typeof PRIORITY_META]?.className}>
                            {t.priority}
                          </span>
                          {t.due_date && <span>· Due {t.due_date}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                  <Receipt className="size-4 text-primary" /> Quotations ({quotations.length})
                </CardTitle>
                <Link href="/quotes" className="text-[11px] text-primary hover:underline">
                  Manage
                </Link>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {quotations.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">No quotes linked yet.</p>
              ) : (
                quotations.map((q) => (
                  <div key={q.id} className="flex items-center justify-between rounded-md border border-border p-2">
                    <div>
                      <div className="font-medium">{q.quote_number}</div>
                      <div className="text-[10px] text-muted-foreground capitalize">{q.status}</div>
                    </div>
                    <div className="font-semibold tabular-nums">
                      {q.currency} {q.total_amount.toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                  <Sparkles className="size-4 text-primary" /> Documents ({documents.length})
                </CardTitle>
                <Link href="/documents" className="text-[11px] text-primary hover:underline">
                  Vault
                </Link>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {documents.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">No documents attached.</p>
              ) : (
                documents.map((d) => (
                  <div key={d.id} className="flex items-center justify-between rounded-md border border-border p-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{d.file_name}</div>
                      <div className="text-[10px] text-muted-foreground">{d.doc_type}</div>
                    </div>
                    {d.is_verified && (
                      <Badge variant="secondary" className="text-[10px]">
                        Verified
                      </Badge>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
