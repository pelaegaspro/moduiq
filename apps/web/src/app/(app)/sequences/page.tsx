"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckSquare,
  Loader2,
  Mail,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Trash2,
  Workflow,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  createSequence,
  deleteSequence,
  listSequences,
  updateSequence,
  type SequenceDto,
} from "@/lib/api-client";

interface StepDraft {
  delay_days: number;
  channel: "email" | "whatsapp" | "task";
  subject: string;
  body_template: string;
}

const DEFAULT_STEPS: StepDraft[] = [
  {
    delay_days: 0,
    channel: "whatsapp",
    subject: "Welcome to ModuIQ",
    body_template: "Hi {{full_name}}, thanks for reaching out! When is a good time for a quick 10-min intro?",
  },
  {
    delay_days: 2,
    channel: "email",
    subject: "Quick follow-up for {{company_name}}",
    body_template: "Hi {{full_name}},\n\nFollowing up on my message—happy to share a tailored proposal in AED.\n\nBest regards,",
  },
];

export default function SequencesPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [channel, setChannel] = React.useState<"mixed" | "email" | "whatsapp">("mixed");
  const [steps, setSteps] = React.useState<StepDraft[]>(DEFAULT_STEPS);

  const sequencesQuery = useQuery({
    queryKey: ["sequences"],
    queryFn: listSequences,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createSequence({
        name: name.trim(),
        description: description.trim(),
        channel,
        is_active: true,
        steps,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName("");
      setDescription("");
      setSteps(DEFAULT_STEPS);
      void queryClient.invalidateQueries({ queryKey: ["sequences"] });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (seq: SequenceDto) =>
      updateSequence(seq.id, { is_active: !seq.is_active }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sequences"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSequence(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sequences"] });
    },
  });

  function addStep() {
    setSteps((prev) => [
      ...prev,
      {
        delay_days: (prev[prev.length - 1]?.delay_days ?? 0) + 2,
        channel: "email",
        subject: "Follow-up",
        body_template: "Hi {{full_name}}, checking in on our previous conversation.",
      },
    ]);
  }

  function updateStep(index: number, patch: Partial<StepDraft>) {
    setSteps((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  function removeStep(index: number) {
    setSteps((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
  }

  const sequences = sequencesQuery.data ?? [];
  const activeCount = sequences.filter((s) => s.is_active).length;
  const totalSteps = sequences.reduce((sum, s) => sum + s.steps.length, 0);
  const totalEnrolled = sequences.reduce((sum, s) => sum + s.enrolled_count, 0);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Sequences</h2>
            <p className="text-xs text-muted-foreground">
              Automate multi-step email, WhatsApp, and task follow-ups for enrolled leads.
            </p>
          </div>
          <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
            <Plus className="size-3.5" /> New sequence
          </Button>
        </div>

        <div className="mt-5 grid grid-cols-2 divide-y divide-border/70 border-t border-border/70 pt-4 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="pb-3 sm:pb-0 sm:pr-4">
            <div className="text-[11px] font-medium text-muted-foreground">Total sequences</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{sequences.length}</div>
          </div>
          <div className="pb-3 pl-4 sm:px-4 sm:pb-0">
            <div className="text-[11px] font-medium text-muted-foreground">Active</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{activeCount}</div>
          </div>
          <div className="pt-3 sm:px-4 sm:pt-0">
            <div className="text-[11px] font-medium text-muted-foreground">Total steps</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{totalSteps}</div>
          </div>
          <div className="pl-4 pt-3 sm:pl-4 sm:pt-0">
            <div className="text-[11px] font-medium text-muted-foreground">Enrolled leads</div>
            <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{totalEnrolled}</div>
          </div>
        </div>
      </div>

      {sequencesQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading sequences…
        </div>
      ) : sequences.length === 0 ? (
        <Card className="rounded-xl border-border">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
              <Workflow className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium">No sequences yet</div>
              <p className="max-w-sm text-xs text-muted-foreground">
                Create a follow-up cadence combining WhatsApp, email, and task reminders.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" /> Create first sequence
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {sequences.map((seq) => (
            <Card key={seq.id} className="rounded-xl border-border">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-base">{seq.name}</CardTitle>
                      <Badge
                        variant={seq.is_active ? "default" : "secondary"}
                        className="text-[11px] font-medium"
                      >
                        {seq.is_active ? "Active" : "Paused"}
                      </Badge>
                      <Badge variant="outline" className="text-[11px] font-medium capitalize">
                        {seq.channel}
                      </Badge>
                    </div>
                    {seq.description && (
                      <p className="mt-1 text-xs text-muted-foreground">{seq.description}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 rounded-lg"
                      title={seq.is_active ? "Pause sequence" : "Activate sequence"}
                      onClick={() => toggleMutation.mutate(seq)}
                    >
                      {seq.is_active ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                      title="Delete sequence"
                      onClick={() => deleteMutation.mutate(seq.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
                  <span>{seq.steps.length} {seq.steps.length === 1 ? "step" : "steps"}</span>
                  <span className="h-3 w-px bg-border" />
                  <span>{seq.enrolled_count} enrolled</span>
                </div>
                <div className="space-y-1.5">
                  {seq.steps.map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/25 px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Badge variant="outline" className="shrink-0 text-[11px] font-medium tabular-nums">
                          Day +{st.delay_days}
                        </Badge>
                        {st.channel === "whatsapp" ? (
                          <MessageSquare className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : st.channel === "task" ? (
                          <CheckSquare className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <Mail className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                        )}
                        <span className="truncate font-medium">
                          {st.subject || st.body_template}
                        </span>
                      </div>
                      <span className="shrink-0 text-[11px] capitalize text-muted-foreground">
                        {st.channel}
                      </span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create follow-up sequence</DialogTitle>
            <DialogDescription>
              Use merge tags like {"{{full_name}}"} and {"{{company_name}}"} in your templates.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Sequence name</Label>
                <Input
                  placeholder="UAE Inbound 7-Day Nurture"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-9 rounded-lg text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Primary channel</Label>
                <Select
                  value={channel}
                  onValueChange={(v) => v && setChannel(v as "mixed" | "email" | "whatsapp")}
                >
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mixed" className="text-xs">Mixed (WhatsApp + Email)</SelectItem>
                    <SelectItem value="whatsapp" className="text-xs">WhatsApp only</SelectItem>
                    <SelectItem value="email" className="text-xs">Email only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                placeholder="Automated follow-up for new WhatsApp and Meta Ads leads"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="tabular-nums">Steps ({steps.length})</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-lg text-xs"
                  onClick={addStep}
                >
                  <Plus className="size-3.5" /> Add step
                </Button>
              </div>

              {steps.map((st, idx) => (
                <div key={idx} className="space-y-2.5 rounded-xl border border-border bg-muted/15 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium">Step {idx + 1}</span>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min={0}
                        max={365}
                        value={st.delay_days}
                        onChange={(e) => updateStep(idx, { delay_days: Number(e.target.value) })}
                        className="h-8 w-20 rounded-lg text-xs tabular-nums"
                      />
                      <span className="text-[11px] text-muted-foreground">days delay</span>
                      <Select
                        value={st.channel}
                        onValueChange={(v) =>
                          v && updateStep(idx, { channel: v as "email" | "whatsapp" | "task" })
                        }
                      >
                        <SelectTrigger className="h-8 w-[112px] rounded-lg bg-card text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="whatsapp" className="text-xs">WhatsApp</SelectItem>
                          <SelectItem value="email" className="text-xs">Email</SelectItem>
                          <SelectItem value="task" className="text-xs">Task</SelectItem>
                        </SelectContent>
                      </Select>
                      {steps.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                          onClick={() => removeStep(idx)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                  <Input
                    placeholder="Subject or task title"
                    value={st.subject}
                    onChange={(e) => updateStep(idx, { subject: e.target.value })}
                    className="h-9 rounded-lg text-xs"
                  />
                  <Textarea
                    rows={2}
                    placeholder="Message template…"
                    value={st.body_template}
                    onChange={(e) => updateStep(idx, { body_template: e.target.value })}
                    className="rounded-lg text-xs"
                  />
                </div>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              disabled={!name.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? "Creating…" : "Create sequence"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
