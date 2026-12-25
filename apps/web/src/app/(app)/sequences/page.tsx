"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Sequences &amp; Follow-up Automation</h2>
          <p className="text-xs text-muted-foreground">
            Build multi-step Email, WhatsApp, and Task sequences and enroll leads from any 360° Record.
          </p>
        </div>
        <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" /> New Sequence
        </Button>
      </div>

      {sequencesQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading sequences…
        </div>
      ) : (sequencesQuery.data ?? []).length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <Workflow className="size-8 text-muted-foreground/60" />
            <div className="space-y-1">
              <div className="text-sm font-medium">No sequences yet</div>
              <p className="max-w-md text-xs text-muted-foreground">
                Create an automated follow-up cadence combining WhatsApp, Email, and Task reminders.
              </p>
            </div>
            <Button size="sm" className="h-8 text-xs" onClick={() => setCreateOpen(true)}>
              Create First Sequence
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(sequencesQuery.data ?? []).map((seq) => (
            <Card key={seq.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <CardTitle className="text-base">{seq.name}</CardTitle>
                      <Badge variant={seq.is_active ? "default" : "secondary"} className="text-[10px]">
                        {seq.is_active ? "Active" : "Paused"}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] capitalize">
                        {seq.channel}
                      </Badge>
                    </div>
                    {seq.description && (
                      <p className="mt-1 text-xs text-muted-foreground">{seq.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      title={seq.is_active ? "Pause sequence" : "Activate sequence"}
                      onClick={() => toggleMutation.mutate(seq)}
                    >
                      {seq.is_active ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground hover:text-destructive"
                      title="Delete sequence"
                      onClick={() => deleteMutation.mutate(seq.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="text-[11px] text-muted-foreground">
                  {seq.steps.length} steps · {seq.enrolled_count} active enrolled leads
                </div>
                <div className="space-y-1.5">
                  {seq.steps.map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          Day +{st.delay_days}
                        </Badge>
                        {st.channel === "whatsapp" ? (
                          <MessageSquare className="size-3.5 shrink-0 text-emerald-500" />
                        ) : (
                          <Mail className="size-3.5 shrink-0 text-sky-500" />
                        )}
                        <span className="truncate font-medium">
                          {st.subject || st.body_template}
                        </span>
                      </div>
                      <span className="text-[10px] uppercase text-muted-foreground">{st.channel}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Follow-up Sequence</DialogTitle>
            <DialogDescription>
              Use merge tags like {"{{full_name}}"} and {"{{company_name}}"} in your templates.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Sequence Name</Label>
                <Input
                  placeholder="UAE Inbound 7-Day Nurture"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Primary Channel</Label>
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as "mixed" | "email" | "whatsapp")}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="mixed">Mixed (WhatsApp + Email)</option>
                  <option value="whatsapp">WhatsApp Only</option>
                  <option value="email">Email Only</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Description</Label>
              <Input
                placeholder="Automated follow-up for new WhatsApp & Meta Ads leads"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Steps ({steps.length})</Label>
                <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={addStep}>
                  <Plus className="mr-1 size-3" /> Add Step
                </Button>
              </div>

              {steps.map((st, idx) => (
                <div key={idx} className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Step {idx + 1}</span>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min={0}
                        max={365}
                        value={st.delay_days}
                        onChange={(e) => updateStep(idx, { delay_days: Number(e.target.value) })}
                        className="h-7 w-20 text-xs"
                      />
                      <span className="text-[11px] text-muted-foreground">days delay</span>
                      <select
                        value={st.channel}
                        onChange={(e) =>
                          updateStep(idx, { channel: e.target.value as "email" | "whatsapp" | "task" })
                        }
                        className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="whatsapp">WhatsApp</option>
                        <option value="email">Email</option>
                        <option value="task">Task</option>
                      </select>
                      {steps.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-7"
                          onClick={() => removeStep(idx)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                  <Input
                    placeholder="Subject / Task title"
                    value={st.subject}
                    onChange={(e) => updateStep(idx, { subject: e.target.value })}
                    className="h-8 text-xs"
                  />
                  <Textarea
                    rows={2}
                    placeholder="Message template…"
                    value={st.body_template}
                    onChange={(e) => updateStep(idx, { body_template: e.target.value })}
                    className="text-xs"
                  />
                </div>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!name.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? "Creating…" : "Create Sequence"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
