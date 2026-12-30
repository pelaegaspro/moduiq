"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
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
  Users,
  Workflow,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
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

const ACTIVITY_TABS: {
  kind: ActivityKind;
  label: string;
  placeholder: string;
  submitLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    kind: "note",
    label: "Note",
    placeholder: "Write an internal note about this contact…",
    submitLabel: "Log note",
    icon: FileText,
  },
  {
    kind: "call",
    label: "Call",
    placeholder: "Summarize what was discussed on the call…",
    submitLabel: "Log call",
    icon: Phone,
  },
  {
    kind: "email",
    label: "Email",
    placeholder: "Log an email summary or follow-up details…",
    submitLabel: "Log email",
    icon: Mail,
  },
  {
    kind: "meeting",
    label: "Meeting",
    placeholder: "Add meeting notes, attendees, and next steps…",
    submitLabel: "Log meeting",
    icon: Users,
  },
  {
    kind: "whatsapp",
    label: "WhatsApp",
    placeholder: "Log a WhatsApp message or conversation summary…",
    submitLabel: "Log WhatsApp",
    icon: MessageSquare,
  },
];

const TIMELINE_FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "All" },
  { key: "note", label: "Note" },
  { key: "call", label: "Call" },
  { key: "email", label: "Email" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "meeting", label: "Meeting" },
  { key: "sequence", label: "Sequence" },
];

const KIND_LABELS: Record<string, string> = {
  note: "Note",
  call: "Call",
  email: "Email",
  whatsapp: "WhatsApp",
  meeting: "Meeting",
  sequence: "Sequence",
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function getKindIcon(kind: string) {
  switch (kind) {
    case "call":
      return Phone;
    case "email":
      return Mail;
    case "whatsapp":
      return MessageSquare;
    case "meeting":
      return Users;
    case "sequence":
      return Workflow;
    default:
      return FileText;
  }
}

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
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: "active" | "paused" | "unenrolled";
    }) => updateEnrollmentStatus(id, status),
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
      <div className="space-y-4 p-6">
        <Link
          href="/leads"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" /> Back to Pipeline
        </Link>
        <div className="rounded-xl border border-border bg-card py-12 text-center text-sm text-muted-foreground">
          Contact record not found or you do not have permission to view it.
        </div>
      </div>
    );
  }

  const { lead, activities, tasks, quotations, documents, enrollments } =
    recordQuery.data;
  const stageMeta = getStageLabel(manifest, lead.stage as LeadStage);
  const stageBadgeClass =
    STAGE_META[lead.stage as LeadStage]?.badgeClass ?? STAGE_META.new.badgeClass;
  const score = lead.ai_score ?? 0;
  const scoreTier = score >= 70 ? "Hot" : score >= 40 ? "Warm" : "Cold";
  const breakdown = (lead.score_breakdown ?? {}) as Record<string, number>;
  const activeTabMeta =
    ACTIVITY_TABS.find((t) => t.kind === activeTab) ?? ACTIVITY_TABS[0]!;

  const filteredActivities = activities.filter((a) =>
    timelineFilter === "all" ? true : a.kind === timelineFilter
  );
  const activeSequences = (sequencesQuery.data ?? []).filter((s) => s.is_active);

  const canLog = body.trim().length > 0 && !logActivityMutation.isPending;
  const canEnroll = Boolean(selectedSeqId) && !enrollMutation.isPending;
  const canAddTask = newTaskTitle.trim().length > 0 && !createTaskMutation.isPending;

  return (
    <div className="-mx-4 -mt-4 flex min-h-[calc(100dvh-3.5rem)] flex-col bg-background sm:-mx-6 sm:-mt-6">
      {/* Top Record Header Strip */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-card/50 px-5 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3.5">
          <Link
            href="/leads"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <ArrowLeft className="size-3.5" />
            <span>Pipeline</span>
          </Link>

          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
            {getInitials(lead.full_name)}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-lg font-semibold tracking-tight text-foreground">
                {lead.full_name}
              </h1>
              <Badge
                variant="outline"
                className={cn("h-5 rounded-md px-2 text-[11px] font-medium", stageBadgeClass)}
              >
                {stageMeta.label}
              </Badge>
              <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {SOURCE_LABELS[lead.source as LeadSource] ?? lead.source}
              </span>
            </div>
            {lead.company_name && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {lead.company_name}
              </p>
            )}
          </div>
        </div>

        {/* Right Aligned Metrics & Action */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="flex items-center gap-3 rounded-lg border border-border bg-background px-3.5 py-2">
            <div className="leading-none">
              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Deal Value
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {formatAed(lead.estimated_value_aed)}
              </div>
            </div>
            <div className="h-7 w-px bg-border" />
            <div className="leading-none">
              <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Score
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums text-foreground">
                {score}
                <span className="font-normal text-muted-foreground">/100</span>
                <span className="ml-1.5 text-[11px] font-medium text-muted-foreground">
                  {scoreTier}
                </span>
              </div>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="h-10 gap-1.5 px-3 text-xs"
            onClick={() => rescoreMutation.mutate()}
            disabled={rescoreMutation.isPending}
          >
            <RefreshCw
              className={cn("size-3.5", rescoreMutation.isPending && "animate-spin")}
            />
            Recalculate
          </Button>
        </div>
      </header>

      {/* Clean 3-Pane Flat Layout with Hairline Vertical Dividers */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)_290px] xl:grid-cols-[310px_minmax(0,1fr)_310px]">
        {/* LEFT PANE: Contact Properties, Lead Score & Sequences */}
        <aside className="divide-y divide-border border-b border-border lg:border-r lg:border-b-0">
          <section className="space-y-4 p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              About this Contact
            </h2>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="lead-stage" className="text-xs font-medium text-foreground">
                  Pipeline stage
                </Label>
                <Select
                  value={lead.stage}
                  onValueChange={(val) => {
                    if (val) updateLeadMutation.mutate({ stage: String(val) });
                  }}
                >
                  <SelectTrigger id="lead-stage" className="h-9 w-full rounded-lg bg-background text-xs">
                    <SelectValue>{stageMeta.label}</SelectValue>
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

              <div className="space-y-1.5">
                <Label
                  htmlFor="lead-close-date"
                  className="text-xs font-medium text-foreground"
                >
                  Expected close date
                </Label>
                <DatePicker
                  id="lead-close-date"
                  value={lead.expected_close_date ?? ""}
                  placeholder="Pick close date"
                  onChange={(val) =>
                    updateLeadMutation.mutate({
                      expected_close_date: val || null,
                    })
                  }
                />
              </div>

              {lead.stage === "lost" && (
                <div className="space-y-1.5">
                  <Label
                    htmlFor="lead-lost-reason"
                    className="text-xs font-medium text-foreground"
                  >
                    Lost reason
                  </Label>
                  <Input
                    id="lead-lost-reason"
                    placeholder="Price, timing, competitor…"
                    defaultValue={lead.lost_reason ?? ""}
                    onBlur={(e) =>
                      updateLeadMutation.mutate({
                        lost_reason: e.target.value || null,
                      })
                    }
                    className="h-9 rounded-lg text-xs"
                  />
                </div>
              )}
            </div>

            <div className="space-y-2.5 border-t border-border pt-4 text-xs">
              <div className="flex items-center gap-2.5">
                <Building2 className="size-3.5 shrink-0 text-muted-foreground" />
                <span
                  className={cn(
                    "truncate",
                    lead.company_name ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {lead.company_name ?? "No company linked"}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Mail className="size-3.5 shrink-0 text-muted-foreground" />
                <span
                  className={cn(
                    "truncate",
                    lead.email ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {lead.email ?? "No email added"}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Phone className="size-3.5 shrink-0 text-muted-foreground" />
                <span
                  className={cn(
                    "truncate tabular-nums",
                    lead.phone ? "text-foreground" : "text-muted-foreground"
                  )}
                >
                  {lead.phone ?? "No phone added"}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <Calendar className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-muted-foreground">
                  Last contacted:{" "}
                  <span className="text-foreground">
                    {lead.last_contacted_at
                      ? new Date(lead.last_contacted_at).toLocaleDateString()
                      : "Never"}
                  </span>
                </span>
              </div>
            </div>
          </section>

          {/* Lead Score Section */}
          <section className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Gauge className="size-3.5" />
                Lead Score
              </h2>
              <span className="text-xs font-semibold tabular-nums text-foreground">
                {score}/100 · {scoreTier}
              </span>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  score >= 70
                    ? "bg-emerald-500"
                    : score >= 40
                      ? "bg-amber-500"
                      : "bg-sky-500"
                )}
                style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
              />
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Profile</span>
                <span className="font-medium tabular-nums text-foreground">
                  {breakdown.profile ?? 0}/30
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Value</span>
                <span className="font-medium tabular-nums text-foreground">
                  {breakdown.deal_value ?? 0}/25
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Stage</span>
                <span className="font-medium tabular-nums text-foreground">
                  {breakdown.stage ?? 0}/25
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Activity</span>
                <span className="font-medium tabular-nums text-foreground">
                  {breakdown.engagement ?? 0}/20
                </span>
              </div>
            </div>
          </section>

          {/* Sequences Section */}
          <section className="space-y-3 p-5">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Workflow className="size-3.5" />
              Sequences
            </h2>

            <div className="space-y-2">
              <Select
                value={selectedSeqId}
                onValueChange={(val) => setSelectedSeqId(val ? String(val) : "")}
              >
                <SelectTrigger aria-label="Choose a sequence" className="h-9 w-full rounded-lg bg-background text-xs">
                  <SelectValue placeholder="Choose a sequence…" />
                </SelectTrigger>
                <SelectContent>
                  {activeSequences.length === 0 ? (
                    <div className="px-2.5 py-2 text-xs text-muted-foreground">
                      No active sequences
                    </div>
                  ) : (
                    activeSequences.map((seq) => (
                      <SelectItem key={seq.id} value={seq.id} className="text-xs">
                        {seq.name} ({seq.steps.length})
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              <button
                type="button"
                disabled={!canEnroll}
                onClick={() =>
                  selectedSeqId && enrollMutation.mutate(selectedSeqId)
                }
                className={cn(
                  "flex h-9 w-full items-center justify-center rounded-lg text-xs font-medium transition-colors",
                  canEnroll
                    ? "bg-primary text-primary-foreground hover:opacity-90"
                    : "cursor-not-allowed border border-border bg-muted text-muted-foreground"
                )}
              >
                {enrollMutation.isPending ? "Enrolling…" : "Enroll in sequence"}
              </button>
            </div>

            {enrollments.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Not enrolled in any active sequence.
              </p>
            ) : (
              <div className="space-y-2 pt-1">
                {enrollments.map((enr) => (
                  <div
                    key={enr.id}
                    className="space-y-2 rounded-lg border border-border bg-card p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-foreground">
                        {enr.sequence_name}
                      </span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium capitalize text-muted-foreground">
                        {enr.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      Step {enr.current_step} of {enr.total_steps}
                    </div>
                    {enr.status === "active" && (
                      <div className="flex gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 flex-1 text-[11px]"
                          onClick={() => advanceMutation.mutate(enr.id)}
                        >
                          <Send className="mr-1 size-3" /> Send Next
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 px-2"
                          aria-label="Pause sequence"
                          onClick={() =>
                            enrollmentStatusMutation.mutate({
                              id: enr.id,
                              status: "paused",
                            })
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
                        className="h-7 w-full text-[11px]"
                        onClick={() =>
                          enrollmentStatusMutation.mutate({
                            id: enr.id,
                            status: "active",
                          })
                        }
                      >
                        <Play className="mr-1 size-3" /> Resume
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>

        {/* CENTER PANE: Activity Composer & Unified Timeline */}
        <main className="flex min-w-0 flex-col divide-y divide-border border-b border-border lg:border-b-0">
          {/* Composer */}
          <section className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-1 border-b border-border">
              {ACTIVITY_TABS.map(({ kind, label, icon: Icon }) => {
                const isActive = activeTab === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setActiveTab(kind)}
                    className={cn(
                      "relative -mb-px inline-flex items-center gap-1.5 border-b-2 px-3 pb-2.5 pt-1 text-xs font-medium transition-colors",
                      isActive
                        ? "border-primary text-foreground"
                        : "border-transparent text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 space-y-3">
              {(activeTab === "email" || activeTab === "meeting") && (
                <div className="space-y-1.5">
                  <Label htmlFor="activity-subject" className="text-xs font-medium">
                    {activeTab === "email" ? "Email subject" : "Meeting title"}
                  </Label>
                  <Input
                    id="activity-subject"
                    placeholder={
                      activeTab === "email"
                        ? "e.g. Follow-up on quotation"
                        : "e.g. Product walkthrough"
                    }
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="h-9 rounded-lg text-xs"
                  />
                </div>
              )}

              {activeTab === "call" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="call-outcome" className="text-xs font-medium">
                      Outcome
                    </Label>
                    <Select
                      value={callOutcome}
                      onValueChange={(val) => {
                        if (val) setCallOutcome(String(val));
                      }}
                    >
                      <SelectTrigger id="call-outcome" className="h-9 w-full rounded-lg bg-background text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {["Connected", "No Answer", "Voicemail", "Busy"].map((opt) => (
                          <SelectItem key={opt} value={opt} className="text-xs">
                            {opt}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="call-duration" className="text-xs font-medium">
                      Duration (minutes)
                    </Label>
                    <Input
                      id="call-duration"
                      type="number"
                      min={0}
                      placeholder="5"
                      value={callDuration}
                      onChange={(e) => setCallDuration(e.target.value)}
                      className="h-9 rounded-lg text-xs tabular-nums"
                    />
                  </div>
                </div>
              )}

              <Textarea
                rows={4}
                placeholder={activeTabMeta.placeholder}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="min-h-[104px] rounded-xl border-input bg-background text-[13px] leading-relaxed focus-visible:border-primary"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  Saved to this contact&apos;s activity history
                </span>
                <button
                  type="button"
                  disabled={!canLog}
                  onClick={() => logActivityMutation.mutate()}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-medium transition-colors",
                    canLog
                      ? "bg-primary text-primary-foreground hover:opacity-90"
                      : "cursor-not-allowed border border-border bg-muted text-muted-foreground"
                  )}
                >
                  {logActivityMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                  {activeTabMeta.submitLabel}
                </button>
              </div>
            </div>
          </section>

          {/* Activity Timeline */}
          <section className="flex-1 space-y-4 p-5 sm:p-6">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  Activity Timeline
                  <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                    ({filteredActivities.length})
                  </span>
                </h2>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {TIMELINE_FILTERS.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setTimelineFilter(f.key)}
                    className={cn(
                      "rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors",
                      timelineFilter === f.key
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-transparent bg-muted/60 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredActivities.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-12 text-center">
                <p className="text-xs font-medium text-foreground">
                  No logged activities yet
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Use the tabs above to log a note, call, email, meeting, or WhatsApp message.
                </p>
              </div>
            ) : (
              <ol className="relative space-y-4 border-l border-border pl-5">
                {filteredActivities.map((act) => {
                  const Icon = getKindIcon(act.kind);
                  return (
                    <li key={act.id} className="relative space-y-1.5">
                      <span className="absolute -left-[29px] top-0.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
                        <Icon className="size-3" />
                      </span>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-foreground">
                            {KIND_LABELS[act.kind] ?? act.kind}
                          </span>
                          {act.outcome && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {act.outcome}
                              {act.duration_minutes ? ` · ${act.duration_minutes}m` : ""}
                            </span>
                          )}
                          {act.subject && (
                            <span className="font-medium text-foreground">
                              {act.subject}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {new Date(act.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">
                        {act.body}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </main>

        {/* RIGHT PANE: Tasks, Quotations & Documents */}
        <aside className="divide-y divide-border lg:border-l">
          {/* Tasks */}
          <section className="space-y-3 p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Tasks ({tasks.length})
            </h2>

            <div className="space-y-2.5">
              <div className="space-y-1.5">
                <Label htmlFor="new-task-title" className="text-xs font-medium">
                  Task title
                </Label>
                <Input
                  id="new-task-title"
                  placeholder="Follow-up call, send quote…"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="h-9 rounded-lg text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-task-due" className="text-xs font-medium">
                  Due date
                </Label>
                <DatePicker
                  id="new-task-due"
                  value={newTaskDue}
                  placeholder="Pick due date"
                  onChange={setNewTaskDue}
                />
              </div>

              <button
                type="button"
                aria-label="Add task"
                disabled={!canAddTask}
                onClick={() => createTaskMutation.mutate()}
                className={cn(
                  "flex h-9 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors",
                  canAddTask
                    ? "bg-primary text-primary-foreground hover:opacity-90"
                    : "cursor-not-allowed border border-border bg-muted text-muted-foreground"
                )}
              >
                <Plus className="size-3.5" />
                Add task
              </button>
            </div>

            {tasks.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-3">
                {tasks.map((t) => {
                  const isDone = t.status === "done";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        toggleTaskMutation.mutate({ id: t.id, done: isDone })
                      }
                      className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-card p-2.5 text-left transition-colors hover:bg-muted/50"
                    >
                      {isDone ? (
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                      ) : (
                        <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            "truncate text-xs font-medium text-foreground",
                            isDone && "line-through text-muted-foreground"
                          )}
                        >
                          {t.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span
                            className={
                              PRIORITY_META[
                                t.priority as keyof typeof PRIORITY_META
                              ]?.className
                            }
                          >
                            {t.priority}
                          </span>
                          {t.due_date && <span>· Due {t.due_date}</span>}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Quotations */}
          <section className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Receipt className="size-3.5" />
                Quotations ({quotations.length})
              </h2>
              <Link
                href="/quotes"
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
              >
                Manage
                <ArrowUpRight className="size-3" />
              </Link>
            </div>

            {quotations.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No quotations linked to this contact yet.
              </p>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border bg-card">
                {quotations.map((q) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between px-3 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-medium text-foreground">
                        {q.quote_number}
                      </div>
                      <div className="text-[11px] capitalize text-muted-foreground">
                        {q.status}
                      </div>
                    </div>
                    <div className="font-semibold tabular-nums text-foreground">
                      {q.currency} {q.total_amount.toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Documents */}
          <section className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <FileText className="size-3.5" />
                Documents ({documents.length})
              </h2>
              <Link
                href="/documents"
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline"
              >
                Vault
                <ArrowUpRight className="size-3" />
              </Link>
            </div>

            {documents.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No documents attached yet.
              </p>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border bg-card">
                {documents.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">
                          {d.file_name}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {d.doc_type}
                        </div>
                      </div>
                    </div>
                    {d.is_verified && (
                      <span className="shrink-0 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        Verified
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
