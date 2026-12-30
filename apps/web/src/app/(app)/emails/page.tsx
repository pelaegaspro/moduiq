"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Mail, Plus, Send, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
  createEmailCampaign,
  deleteEmailCampaign,
  listEmailCampaigns,
  listSegments,
  sendEmailCampaign,
} from "@/lib/api-client";

export default function MarketingEmailsPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [segmentId, setSegmentId] = React.useState<string>("");
  const [subject, setSubject] = React.useState("");
  const [previewText, setPreviewText] = React.useState("");
  const [bodyText, setBodyText] = React.useState(
    "Hi {{full_name}},\n\nWe have a tailored offer for {{company_name}}. Reply directly to schedule a quick call.\n\nBest regards,"
  );
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);

  const campaignsQuery = useQuery({
    queryKey: ["email-campaigns"],
    queryFn: listEmailCampaigns,
  });

  const segmentsQuery = useQuery({
    queryKey: ["segments"],
    queryFn: listSegments,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createEmailCampaign({
        name: name.trim(),
        segment_id: segmentId || null,
        subject: subject.trim(),
        preview_text: previewText.trim(),
        body_text: bodyText.trim(),
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName("");
      setSubject("");
      setPreviewText("");
      void queryClient.invalidateQueries({ queryKey: ["email-campaigns"] });
    },
  });

  const sendMutation = useMutation({
    mutationFn: (id: string) => sendEmailCampaign(id),
    onSuccess: (res) => {
      setStatusMsg(`Sent to ${res.sent_count} matching recipient(s) & logged in contact timelines.`);
      setTimeout(() => setStatusMsg(null), 4000);
      void queryClient.invalidateQueries({ queryKey: ["email-campaigns"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteEmailCampaign(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["email-campaigns"] }),
  });

  const campaigns = campaignsQuery.data ?? [];
  const segments = segmentsQuery.data ?? [];
  const totalSent = campaigns.reduce((s, c) => s + c.sent_count, 0);
  const sentCampaigns = campaigns.filter((c) => c.status === "sent").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground tabular-nums">
          <span>{campaigns.length} campaigns</span>
          <span>{sentCampaigns} sent</span>
          <span>{totalSent} emails</span>
          <span>{segments.length} segments</span>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/segments">
            <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs">
              Segments
            </Button>
          </Link>
          <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
            <Plus className="size-3.5" /> New campaign
          </Button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" /> {statusMsg}
        </div>
      )}

      <div className="overflow-hidden border-t border-border">
        <CardContent className="p-0">
          {campaignsQuery.isLoading ? (
            <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" /> Loading campaigns…
            </div>
          ) : campaigns.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                <Mail className="size-5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-foreground">No email campaigns yet</div>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Create a campaign targeting a saved CRM segment.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="size-3.5" /> Create first campaign
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Campaign</th>
                    <th className="px-4 py-3 font-medium">Target segment</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Recipients</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {campaigns.map((c) => (
                    <tr key={c.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <div className="font-medium">{c.name}</div>
                        <div className="max-w-xs truncate text-[11px] text-muted-foreground">{c.subject}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="outline" className="rounded-md text-[11px] font-normal">
                          {c.segment_name ?? "All contacts"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={
                            c.status === "sent"
                              ? "rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium capitalize text-emerald-600 dark:text-emerald-400"
                              : "rounded-md border border-border bg-muted/30 px-2 py-0.5 text-[11px] font-normal capitalize text-muted-foreground"
                          }
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{c.sent_count}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {c.status !== "sent" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1.5 rounded-lg text-xs"
                              disabled={sendMutation.isPending}
                              onClick={() => sendMutation.mutate(c.id)}
                            >
                              <Send className="size-3.5" /> Send
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete ${c.name}`}
                            className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                            onClick={() => deleteMutation.mutate(c.id)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>New Marketing Email Campaign</DialogTitle>
            <DialogDescription>
              Use {"{{full_name}}"} and {"{{company_name}}"} merge tags to personalize each email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Campaign Name</Label>
              <Input placeholder="Q1 UAE Executive Outreach" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Target CRM Segment</Label>
              <Select
                value={segmentId || "__all__"}
                onValueChange={(v) => {
                  if (v !== null) setSegmentId(v === "__all__" ? "" : v);
                }}
              >
                <SelectTrigger className="h-9 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All Contacts (with Email)</SelectItem>
                  {segments.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name} ({s.match_count} matching)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Email Subject</Label>
              <Input placeholder="Exclusive offer for {{company_name}}" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Preview Text</Label>
              <Input placeholder="Short inbox preview snippet…" value={previewText} onChange={(e) => setPreviewText(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Email Body</Label>
              <Textarea rows={5} value={bodyText} onChange={(e) => setBodyText(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              disabled={!name.trim() || !subject.trim() || !bodyText.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? "Saving…" : "Save Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
