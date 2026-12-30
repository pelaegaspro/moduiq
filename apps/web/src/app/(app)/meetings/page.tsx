"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, Check, Copy, Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createMeetingLink, deleteMeetingLink, listMeetingLinks } from "@/lib/api-client";

export default function MeetingsPage() {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [duration, setDuration] = React.useState("30");
  const [loc, setLoc] = React.useState("video");
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const q = useQuery({ queryKey: ["meeting-links"], queryFn: listMeetingLinks });
  const createMut = useMutation({
    mutationFn: () => createMeetingLink({ title, slug, duration_minutes: Number(duration) || 30, location_type: loc }),
    onSuccess: () => { setOpen(false); setTitle(""); setSlug(""); void qc.invalidateQueries({ queryKey: ["meeting-links"] }); },
  });
  const delMut = useMutation({
    mutationFn: (id: string) => deleteMeetingLink(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["meeting-links"] }),
  });

  const items = q.data ?? [];

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Meetings</h2>
            <p className="text-xs text-muted-foreground">
              Shareable booking links for demos, discovery calls, and consultations.
            </p>
          </div>
          <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setOpen(true)}>
            <Plus className="size-3.5" /> New meeting link
          </Button>
        </div>
      </section>

      {q.isLoading ? (
        <div className="flex h-36 items-center justify-center rounded-xl border border-border bg-card text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading…
        </div>
      ) : items.length === 0 ? (
        <Card className="rounded-xl border-border">
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
              <Calendar className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-foreground">No scheduling links yet</div>
              <p className="max-w-sm text-xs text-muted-foreground">
                Create a 15, 30, or 60-minute booking link to share over WhatsApp or email.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setOpen(true)}
            >
              <Plus className="size-3.5" /> Create first link
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {items.map((m) => {
            const link =
              typeof window !== "undefined" ? `${window.location.origin}/book/${m.slug}` : `/book/${m.slug}`;
            return (
              <Card key={m.id} className="rounded-xl border-border">
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-sm font-semibold">{m.title}</CardTitle>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Badge variant="outline" className="rounded-md text-[11px] font-normal tabular-nums">
                          {m.duration_minutes} mins
                        </Badge>
                        <Badge variant="secondary" className="rounded-md text-[11px] font-normal capitalize">
                          {m.location_type.replace("_", " ")}
                        </Badge>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${m.title}`}
                      className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                      onClick={() => delMut.mutate(m.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <Input readOnly value={link} className="h-8 rounded-lg font-mono text-[11px]" />
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label="Copy link"
                      className="size-8 shrink-0 rounded-lg"
                      onClick={() => {
                        void navigator.clipboard.writeText(link);
                        setCopiedId(m.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                    >
                      {copiedId === m.id ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                    </Button>
                  </div>
                  <div className="text-[11px] text-muted-foreground tabular-nums">
                    {m.bookings_count} {m.bookings_count === 1 ? "booking" : "bookings"}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New meeting link</DialogTitle>
            <DialogDescription>Shareable scheduling link for prospects.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="30-min discovery call"
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Slug</Label>
              <Input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="discovery-30"
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>Duration</Label>
                <Select value={duration} onValueChange={(v) => v && setDuration(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="15" className="text-xs">15 min</SelectItem>
                    <SelectItem value="30" className="text-xs">30 min</SelectItem>
                    <SelectItem value="45" className="text-xs">45 min</SelectItem>
                    <SelectItem value="60" className="text-xs">60 min</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Location</Label>
                <Select value={loc} onValueChange={(v) => v && setLoc(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="video" className="text-xs">Video call</SelectItem>
                    <SelectItem value="phone" className="text-xs">Phone call</SelectItem>
                    <SelectItem value="in_person" className="text-xs">In person</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              disabled={!title.trim() || !slug.trim() || createMut.isPending}
              onClick={() => createMut.mutate()}
            >
              Create link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
