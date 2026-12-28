"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Globe, Loader2, Plus, SearchCheck, Trash2 } from "lucide-react";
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
import { createSeoPage, deleteSeoPage, listSeoPages } from "@/lib/api-client";

export default function SeoPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [url, setUrl] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [metaDesc, setMetaDesc] = React.useState("");
  const [keyword, setKeyword] = React.useState("");
  const [currentRank, setCurrentRank] = React.useState("");
  const [targetRank, setTargetRank] = React.useState("3");
  const [traffic, setTraffic] = React.useState("");

  const pagesQuery = useQuery({
    queryKey: ["seo-pages"],
    queryFn: listSeoPages,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createSeoPage({
        url: url.trim(),
        title: title.trim(),
        meta_description: metaDesc.trim(),
        primary_keyword: keyword.trim(),
        current_rank: currentRank ? Number(currentRank) : null,
        target_rank: targetRank ? Number(targetRank) : null,
        monthly_traffic: traffic ? Number(traffic) : 0,
        indexed: true,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setUrl("");
      setTitle("");
      setMetaDesc("");
      setKeyword("");
      setCurrentRank("");
      setTraffic("");
      void queryClient.invalidateQueries({ queryKey: ["seo-pages"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSeoPage(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["seo-pages"] }),
  });

  const pages = pagesQuery.data ?? [];
  const avgScore = pages.length
    ? Math.round(pages.reduce((s, p) => s + p.seo_score, 0) / pages.length)
    : 0;
  const totalTraffic = pages.reduce((s, p) => s + p.monthly_traffic, 0);
  const optimizedCount = pages.filter((p) => p.seo_score >= 80).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">SEO &amp; On-Page Audit</h2>
          <p className="text-xs text-muted-foreground">
            Track target keywords, rankings, monthly organic traffic, and automatic server-side SEO scores (0–100).
          </p>
        </div>
        <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" /> Audit New Page
        </Button>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Tracked Pages</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{pages.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Avg SEO Score</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{avgScore}/100</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Optimized (80+)</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-500">{optimizedCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <div className="text-[11px] text-muted-foreground">Est. Monthly Traffic</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{totalTraffic.toLocaleString()}</div>
          </CardContent>
        </Card>
      </div>

      {pagesQuery.isLoading ? (
        <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading SEO audit…
        </div>
      ) : pages.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-muted-foreground">
            <SearchCheck className="size-7 opacity-60" />
            <div className="font-medium text-foreground">No SEO pages audited yet</div>
            <p>Add a landing page URL, title, meta description, and keyword to get instant optimization recommendations.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {pages.map((p) => (
            <Card key={p.id}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <CardTitle className="truncate text-sm font-semibold">{p.title || p.url}</CardTitle>
                      <Badge variant={p.seo_score >= 80 ? "default" : p.seo_score >= 45 ? "secondary" : "destructive"} className="text-[10px]">
                        {p.seo_score}/100
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Globe className="size-3 shrink-0" />
                      <span className="truncate">{p.url}</span>
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" className="size-7 text-muted-foreground hover:text-destructive" onClick={() => deleteMutation.mutate(p.id)}>
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <Badge variant="outline">Keyword: {p.primary_keyword || "—"}</Badge>
                  <Badge variant="outline">Rank: {p.current_rank ? `#${p.current_rank}` : "—"} (Target #{p.target_rank ?? "—"})</Badge>
                  <Badge variant="outline">Traffic: {p.monthly_traffic.toLocaleString()}/mo</Badge>
                </div>
                {p.audit_issues.length === 0 ? (
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="size-3.5" /> All on-page SEO checks passed!
                  </div>
                ) : (
                  <ul className="space-y-1 rounded-md border border-border bg-muted/20 p-2.5 text-[11px] text-muted-foreground">
                    {p.audit_issues.map((issue, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <AlertCircle className="mt-0.5 size-3 shrink-0 text-amber-500" />
                        <span>{issue}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Audit New SEO Page</DialogTitle>
            <DialogDescription>Server scores title length (30–60), meta description (120–160), keyword placement, and indexing.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Page URL</Label>
              <Input placeholder="https://yourbrand.ae/dubai-dental-implants" value={url} onChange={(e) => setUrl(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Primary Keyword</Label>
              <Input placeholder="dubai dental implants" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>SEO Title ({title.length}/60 chars)</Label>
              <Input placeholder="Best Dubai Dental Implants | Free Consultation" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Meta Description ({metaDesc.length}/160 chars)</Label>
              <Textarea rows={2} placeholder="Book your consultation in Dubai…" value={metaDesc} onChange={(e) => setMetaDesc(e.target.value)} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>Current Rank</Label>
                <Input type="number" min={1} placeholder="12" value={currentRank} onChange={(e) => setCurrentRank(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Target Rank</Label>
                <Input type="number" min={1} placeholder="3" value={targetRank} onChange={(e) => setTargetRank(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Traffic/mo</Label>
                <Input type="number" min={0} placeholder="850" value={traffic} onChange={(e) => setTraffic(e.target.value)} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button disabled={!url.trim() || createMutation.isPending} onClick={() => createMutation.mutate()}>
              {createMutation.isPending ? "Auditing…" : "Run SEO Audit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
