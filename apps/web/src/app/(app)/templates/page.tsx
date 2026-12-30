"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, FileText, Loader2, Plus, Trash2 } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { createTemplate, deleteTemplate, listTemplates } from "@/lib/api-client";

export default function TemplatesPage() {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [shortcut, setShortcut] = React.useState("");
  const [channel, setChannel] = React.useState("whatsapp");
  const [subject, setSubject] = React.useState("");
  const [body, setBody] = React.useState("");
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const q = useQuery({ queryKey: ["templates"], queryFn: listTemplates });
  const createMut = useMutation({
    mutationFn: () => createTemplate({ title, shortcut, channel, subject, body }),
    onSuccess: () => {
      setOpen(false);
      setTitle(""); setShortcut(""); setSubject(""); setBody("");
      void qc.invalidateQueries({ queryKey: ["templates"] });
    },
  });
  const delMut = useMutation({
    mutationFn: (id: string) => deleteTemplate(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["templates"] }),
  });

  const items = q.data ?? [];

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Templates &amp; snippets</h2>
            <p className="text-xs text-muted-foreground">
              Reusable WhatsApp replies, email templates, and call scripts with merge tags.
            </p>
          </div>
          <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setOpen(true)}>
            <Plus className="size-3.5" /> New template
          </Button>
        </div>
      </section>

      {q.isLoading ? (
        <div className="flex h-36 items-center justify-center rounded-xl border border-border bg-card text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading templates…
        </div>
      ) : items.length === 0 ? (
        <Card className="rounded-xl border-border">
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
              <FileText className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-foreground">No templates yet</div>
              <p className="max-w-sm text-xs text-muted-foreground">
                Save your most-used WhatsApp replies and email snippets for quick reuse.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setOpen(true)}
            >
              <Plus className="size-3.5" /> Create first template
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {items.map((t) => (
            <Card key={t.id} className="rounded-xl border-border">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-sm font-semibold">{t.title}</CardTitle>
                      <Badge variant="outline" className="rounded-md text-[11px] font-normal capitalize">
                        {t.channel.replace("_", " ")}
                      </Badge>
                      {t.shortcut && (
                        <Badge variant="secondary" className="rounded-md font-mono text-[11px] font-normal">
                          /{t.shortcut}
                        </Badge>
                      )}
                    </div>
                    {t.subject && <p className="mt-1 text-xs text-muted-foreground">{t.subject}</p>}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 rounded-lg"
                      aria-label={`Copy ${t.title}`}
                      onClick={() => {
                        void navigator.clipboard.writeText(t.body);
                        setCopiedId(t.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                    >
                      {copiedId === t.id ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                      aria-label={`Delete ${t.title}`}
                      onClick={() => delMut.mutate(t.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="whitespace-pre-wrap text-xs text-muted-foreground">{t.body}</CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New template</DialogTitle>
            <DialogDescription>Use {"{{full_name}}"} and {"{{company_name}}"} merge tags.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Pricing follow-up"
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>Channel</Label>
                <Select
                  value={channel}
                  onValueChange={(v) => {
                    if (v) setChannel(v);
                  }}
                >
                  <SelectTrigger className="h-9 w-full rounded-lg text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="whatsapp">WhatsApp</SelectItem>
                    <SelectItem value="email">Email</SelectItem>
                    <SelectItem value="call_script">Call script</SelectItem>
                    <SelectItem value="snippet">Snippet</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Shortcut</Label>
                <Input
                  value={shortcut}
                  onChange={(e) => setShortcut(e.target.value)}
                  placeholder="pricing"
                  className="h-9 rounded-lg text-xs"
                />
              </div>
            </div>
            {channel === "email" && (
              <div className="space-y-1.5">
                <Label>Subject</Label>
                <Input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Proposal for {{company_name}}"
                  className="h-9 rounded-lg text-xs"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Body</Label>
              <Textarea
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Hi {{full_name}}, ..."
                className="rounded-lg text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              disabled={!title.trim() || !body.trim() || createMut.isPending}
              onClick={() => createMut.mutate()}
            >
              Save template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
