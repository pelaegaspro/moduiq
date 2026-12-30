"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Copy,
  Globe,
  Info,
  Loader2,
  Plus,
  Search,
  SearchCheck,
  Trash2,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  createSeoPage,
  deleteSeoPage,
  listLeads,
  listSeoPages,
} from "@/lib/api-client";
import { getSession } from "@/lib/auth-session";
import { MONGO_EVENTS_URL } from "@/lib/knowledge-client";
import { cn } from "@/lib/utils";

interface CrawlIssue {
  severity: "error" | "warning" | "notice";
  code: string;
  message: string;
}

interface CrawlResult {
  url: string;
  status_code: number;
  response_ms: number;
  seo_score: number;
  title: string;
  meta_description: string;
  canonical: string;
  og_image: string;
  h1_count: number;
  h1_sample: string;
  h2_count: number;
  images_total: number;
  images_missing_alt: number;
  word_count: number;
  has_robots_txt: boolean;
  has_sitemap_xml: boolean;
  issues: CrawlIssue[];
  crawled_at: string;
}

async function crawlLiveUrl(url: string): Promise<CrawlResult> {
  const token = getSession()?.accessToken;
  if (!token) {
    throw new Error("Please sign in again to run a live URL crawl.");
  }
  const res = await fetch(`${MONGO_EVENTS_URL}/api/seo/crawl`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ url }),
  });
  const data = (await res.json().catch(() => ({}))) as CrawlResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Crawl failed (HTTP ${res.status}).`);
  }
  return data;
}

export default function SeoPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = React.useState("overview");
  const [kwSearch, setKwSearch] = React.useState("");

  // Live Crawler state
  const [crawlUrl, setCrawlUrl] = React.useState("");
  const [crawlResult, setCrawlResult] = React.useState<CrawlResult | null>(null);
  const [crawlError, setCrawlError] = React.useState<string | null>(null);
  const [copiedTracker, setCopiedTracker] = React.useState(false);

  // Manual Audit Dialog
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

  const leadsQuery = useQuery({
    queryKey: ["leads"],
    queryFn: () => listLeads().catch(() => []),
  });

  const crawlMutation = useMutation({
    mutationFn: (targetUrl: string) => crawlLiveUrl(targetUrl),
    onSuccess: (data) => {
      setCrawlError(null);
      setCrawlResult(data);
    },
    onError: (err) => {
      setCrawlResult(null);
      setCrawlError(err instanceof Error ? err.message : "Failed to crawl URL.");
    },
  });

  const createMutation = useMutation({
    mutationFn: (payload?: {
      url: string;
      title: string;
      meta_description: string;
      primary_keyword: string;
      current_rank: number | null;
      target_rank: number | null;
      monthly_traffic: number;
      indexed: boolean;
    }) =>
      createSeoPage(
        payload ?? {
          url: url.trim(),
          title: title.trim(),
          meta_description: metaDesc.trim(),
          primary_keyword: keyword.trim(),
          current_rank: currentRank ? Number(currentRank) : null,
          target_rank: targetRank ? Number(targetRank) : null,
          monthly_traffic: traffic ? Number(traffic) : 0,
          indexed: true,
        }
      ),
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
  const leads = leadsQuery.data ?? [];

  const avgScore = pages.length
    ? Math.round(pages.reduce((s, p) => s + p.seo_score, 0) / pages.length)
    : 0;
  const totalTraffic = pages.reduce((s, p) => s + p.monthly_traffic, 0);
  const optimizedCount = pages.filter((p) => p.seo_score >= 80).length;
  const quickWins = pages.filter(
    (p) => p.current_rank !== null && p.current_rank >= 4 && p.current_rank <= 15
  );

  // Real acquisition breakdown from CRM leads
  const sourceCounts = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const lead of leads) {
      const key = (lead.source || "direct").toLowerCase();
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([source, count]) => ({ source, count }))
      .sort((a, b) => b.count - a.count);
  }, [leads]);

  const wonLeads = leads.filter((l) => l.stage.toLowerCase() === "won").length;
  const qualifiedLeads = leads.filter(
    (l) => !["new", "lost"].includes(l.stage.toLowerCase())
  ).length;

  const filteredKeywords = React.useMemo(() => {
    const q = kwSearch.trim().toLowerCase();
    if (!q) return pages;
    return pages.filter(
      (p) =>
        p.primary_keyword.toLowerCase().includes(q) ||
        p.url.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q)
    );
  }, [pages, kwSearch]);

  const pageChartData = pages.slice(0, 8).map((p) => ({
    name: p.primary_keyword || p.title.slice(0, 14) || p.url.replace(/^https?:\/\//, "").slice(0, 14),
    score: p.seo_score,
    traffic: p.monthly_traffic,
  }));

  const trackerSnippet = `<script>
(function(){
  const p = new URLSearchParams(location.search);
  fetch("${MONGO_EVENTS_URL}/api/webhook-events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: "web_analytics",
      event_type: "pageview",
      payload: {
        url: location.href,
        referrer: document.referrer,
        utm_source: p.get("utm_source"),
        utm_medium: p.get("utm_medium"),
        utm_campaign: p.get("utm_campaign")
      }
    })
  });
})();
</script>`;

  function handleSaveCrawled() {
    if (!crawlResult) return;
    createMutation.mutate({
      url: crawlResult.url,
      title: crawlResult.title || crawlResult.url,
      meta_description: crawlResult.meta_description || "",
      primary_keyword: crawlResult.h1_sample || crawlResult.title.split("|")[0]?.trim() || "",
      current_rank: null,
      target_rank: 3,
      monthly_traffic: 0,
      indexed: !crawlResult.issues.some((i) => i.code === "noindex"),
    });
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            SEO, SEM &amp; Analytics
          </h2>
          <p className="text-xs text-muted-foreground">
            Live URL technical audits, keyword positions, and acquisition attribution connected to your CRM pipeline.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setActiveTab("audit")}
          >
            <SearchCheck className="size-3.5" />
            Crawl URL
          </Button>
          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="size-3.5" />
            Add Page
          </Button>
        </div>
      </div>

      {/* Unboxed Line Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <div className="border-b border-border">
          <TabsList variant="line" className="h-9 gap-4">
            <TabsTrigger value="overview" className="text-xs">
              Overview
            </TabsTrigger>
            <TabsTrigger value="analytics" className="text-xs">
              Analytics (GA4)
            </TabsTrigger>
            <TabsTrigger value="keywords" className="text-xs">
              Keywords (SEM)
            </TabsTrigger>
            <TabsTrigger value="audit" className="text-xs">
              Site Audit
            </TabsTrigger>
          </TabsList>
        </div>

        {/* OVERVIEW */}
        <TabsContent value="overview" className="space-y-5 pt-4">
          <div className="grid grid-cols-2 divide-y divide-border border-y border-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="py-3 pr-4">
              <div className="text-[11px] text-muted-foreground">Tracked Pages</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {pages.length}
              </div>
            </div>
            <div className="py-3 sm:px-4">
              <div className="text-[11px] text-muted-foreground">Avg SEO Score</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {avgScore}
                <span className="text-sm font-normal text-muted-foreground">/100</span>
              </div>
            </div>
            <div className="py-3 pr-4 sm:px-4">
              <div className="text-[11px] text-muted-foreground">Optimized (80+)</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {optimizedCount}
              </div>
            </div>
            <div className="py-3 sm:pl-4">
              <div className="text-[11px] text-muted-foreground">Quick-Win Keywords</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {quickWins.length}
                <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                  (#4–#15)
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Score Bar Chart */}
            <div className="space-y-3 lg:col-span-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-foreground">
                  Page Health Scores
                </h3>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  Est. Traffic: {totalTraffic.toLocaleString()}/mo
                </span>
              </div>
              {pageChartData.length === 0 ? (
                <div className="flex h-56 flex-col items-center justify-center rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
                  <BarChart3 className="mb-2 size-6 opacity-50" />
                  <p>No audited pages yet. Crawl a URL or add a page to view score trends.</p>
                </div>
              ) : (
                <div className="h-56 w-full rounded-xl border border-border bg-card p-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={pageChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" vertical={false} />
                      <XAxis dataKey="name" tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis domain={[0, 100]} tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: "8px",
                          fontSize: "12px",
                          border: "1px solid rgba(148,163,184,0.25)",
                          background: "#0f172a",
                          color: "#f8fafc",
                        }}
                      />
                      <Bar dataKey="score" radius={[6, 6, 0, 0]} maxBarSize={42}>
                        {pageChartData.map((entry) => (
                          <Cell
                            key={entry.name}
                            fill={
                              entry.score >= 80
                                ? "#10b981"
                                : entry.score >= 50
                                  ? "#f59e0b"
                                  : "#f43f5e"
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Lead Funnel Summary */}
            <div className="space-y-3">
              <h3 className="text-sm font-medium text-foreground">
                CRM Conversion Funnel
              </h3>
              <div className="divide-y divide-border rounded-xl border border-border bg-card">
                <div className="flex items-center justify-between px-4 py-3 text-xs">
                  <span className="text-muted-foreground">Total Leads Captured</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {leads.length}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3 text-xs">
                  <span className="text-muted-foreground">Active / Qualified</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {qualifiedLeads}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3 text-xs">
                  <span className="text-muted-foreground">Converted (Won)</span>
                  <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {wonLeads}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3 text-xs">
                  <span className="text-muted-foreground">Win Rate</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {leads.length > 0
                      ? `${Math.round((wonLeads / leads.length) * 100)}%`
                      : "—"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ANALYTICS (GA4) */}
        <TabsContent value="analytics" className="space-y-5 pt-4">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Acquisition Channels from Real CRM Leads */}
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-medium text-foreground">
                  Acquisition Channels (Live CRM Leads)
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Attributed directly from captured lead sources inside ModuIQ.
                </p>
              </div>
              {sourceCounts.length === 0 ? (
                <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">
                  No lead attribution data yet.
                </div>
              ) : (
                <div className="h-52 w-full rounded-xl border border-border bg-card p-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sourceCounts} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" vertical={false} />
                      <XAxis dataKey="source" tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: "8px",
                          fontSize: "12px",
                          border: "1px solid rgba(148,163,184,0.25)",
                          background: "#0f172a",
                          color: "#f8fafc",
                        }}
                      />
                      <Bar dataKey="count" fill="#6366f1" radius={[6, 6, 0, 0]} maxBarSize={42} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* First-party ModuIQ Web Tracker + GA4 Connector */}
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-medium text-foreground">
                      First-Party Web Tracker
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Paste before &lt;/head&gt; on your website to stream pageviews and UTM tags into MongoDB.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-[11px]"
                    onClick={() => {
                      void navigator.clipboard.writeText(trackerSnippet);
                      setCopiedTracker(true);
                      setTimeout(() => setCopiedTracker(false), 1800);
                    }}
                  >
                    <Copy className="size-3" />
                    {copiedTracker ? "Copied" : "Copy"}
                  </Button>
                </div>
                <pre className="mt-3 max-h-36 overflow-x-auto rounded-lg border border-border bg-muted/40 p-2.5 text-[10.5px] leading-relaxed text-foreground">
                  {trackerSnippet}
                </pre>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">
                    Google Analytics 4 &amp; Search Console
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Connect OAuth in Settings → Connected Apps to sync live clicks, impressions, and GA4 sessions.
                  </div>
                </div>
                <a
                  href="/settings/connectors"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  Connectors
                  <ArrowUpRight className="size-3" />
                </a>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* KEYWORDS (SEM) */}
        <TabsContent value="keywords" className="space-y-4 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={kwSearch}
                onChange={(e) => setKwSearch(e.target.value)}
                placeholder="Filter keyword or URL…"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {filteredKeywords.length} keyword(s) · {quickWins.length} quick win(s) (#4–#15)
            </span>
          </div>

          <div className="overflow-x-auto border-y border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-[11px] text-muted-foreground">
                <tr>
                  <th className="py-2.5 pr-4 font-medium">Keyword</th>
                  <th className="px-4 py-2.5 font-medium">Landing Page</th>
                  <th className="px-4 py-2.5 text-right font-medium">Rank</th>
                  <th className="px-4 py-2.5 text-right font-medium">Target</th>
                  <th className="px-4 py-2.5 text-right font-medium">Gap</th>
                  <th className="px-4 py-2.5 text-right font-medium">Traffic/mo</th>
                  <th className="py-2.5 pl-4 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredKeywords.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      No keywords match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredKeywords.map((p) => {
                    const gap =
                      p.current_rank !== null && p.target_rank !== null
                        ? p.current_rank - p.target_rank
                        : null;
                    const isQuickWin =
                      p.current_rank !== null &&
                      p.current_rank >= 4 &&
                      p.current_rank <= 15;
                    return (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="py-2.5 pr-4 font-medium text-foreground">
                          <div className="flex items-center gap-2">
                            <span>{p.primary_keyword || "—"}</span>
                            {isQuickWin && (
                              <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                Quick win
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="max-w-[240px] truncate px-4 py-2.5 text-muted-foreground">
                          {p.url}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                          {p.current_rank ? `#${p.current_rank}` : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                          {p.target_rank ? `#${p.target_rank}` : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {gap === null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : gap <= 0 ? (
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              Hit
                            </span>
                          ) : (
                            <span className="font-medium text-rose-600 dark:text-rose-400">
                              -{gap}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-foreground">
                          {p.monthly_traffic.toLocaleString()}
                        </td>
                        <td className="py-2.5 pl-4 text-right tabular-nums">
                          <span
                            className={cn(
                              "font-semibold",
                              p.seo_score >= 80
                                ? "text-emerald-600 dark:text-emerald-400"
                                : p.seo_score >= 50
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-rose-600 dark:text-rose-400"
                            )}
                          >
                            {p.seo_score}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* SITE AUDIT (LIVE CRAWLER + SAVED PAGES) */}
        <TabsContent value="audit" className="space-y-5 pt-4">
          {/* Live URL Crawler Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = crawlUrl.trim();
              if (!trimmed) return;
              const normalized = /^https?:\/\//i.test(trimmed)
                ? trimmed
                : `https://${trimmed}`;
              setCrawlUrl(normalized);
              crawlMutation.mutate(normalized);
            }}
            className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3"
          >
            <div className="relative min-w-[220px] flex-1">
              <Globe className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={crawlUrl}
                onChange={(e) => setCrawlUrl(e.target.value)}
                placeholder="https://example.com — run live technical SEO crawl"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button
              type="submit"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              disabled={!crawlUrl.trim() || crawlMutation.isPending}
            >
              {crawlMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <SearchCheck className="size-3.5" />
              )}
              {crawlMutation.isPending ? "Crawling…" : "Crawl URL"}
            </Button>
          </form>

          {crawlError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {crawlError}
            </div>
          )}

          {crawlResult && (
            <div className="space-y-4 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {crawlResult.title || crawlResult.url}
                    </span>
                    <span
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums",
                        crawlResult.seo_score >= 80
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : crawlResult.seo_score >= 50
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      )}
                    >
                      {crawlResult.seo_score}/100
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                    {crawlResult.url} · HTTP {crawlResult.status_code} · {crawlResult.response_ms} ms · {crawlResult.word_count} words
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={createMutation.isPending}
                  onClick={handleSaveCrawled}
                >
                  Save to Audit
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-3 border-y border-border py-3 text-xs sm:grid-cols-4">
                <div>
                  <div className="text-[11px] text-muted-foreground">H1 / H2 tags</div>
                  <div className="mt-0.5 font-medium tabular-nums text-foreground">
                    {crawlResult.h1_count} H1 · {crawlResult.h2_count} H2
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">Images missing alt</div>
                  <div className="mt-0.5 font-medium tabular-nums text-foreground">
                    {crawlResult.images_missing_alt} / {crawlResult.images_total}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">robots.txt</div>
                  <div className="mt-0.5 font-medium text-foreground">
                    {crawlResult.has_robots_txt ? "Found" : "Missing"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">sitemap.xml</div>
                  <div className="mt-0.5 font-medium text-foreground">
                    {crawlResult.has_sitemap_xml ? "Found" : "Missing"}
                  </div>
                </div>
              </div>

              {crawlResult.issues.length === 0 ? (
                <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-4" />
                  All technical and on-page checks passed.
                </div>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {crawlResult.issues.map((issue) => (
                    <li key={issue.code} className="flex items-start gap-2">
                      {issue.severity === "error" ? (
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-rose-500" />
                      ) : issue.severity === "warning" ? (
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                      ) : (
                        <Info className="mt-0.5 size-3.5 shrink-0 text-sky-500" />
                      )}
                      <span className="text-foreground">{issue.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Saved Audited Pages */}
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-foreground">
              Saved Audited Pages ({pages.length})
            </h3>
            {pagesQuery.isLoading ? (
              <div className="flex h-28 items-center justify-center text-xs text-muted-foreground">
                <Loader2 className="mr-2 size-4 animate-spin" />
                Loading saved audits…
              </div>
            ) : pages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                No saved pages yet. Crawl a URL above and click &ldquo;Save to Audit&rdquo;.
              </div>
            ) : (
              <div className="divide-y divide-border border-y border-border">
                {pages.map((p) => (
                  <div key={p.id} className="flex items-start justify-between gap-4 py-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-foreground">
                          {p.title || p.url}
                        </span>
                        <span
                          className={cn(
                            "text-[11px] font-semibold tabular-nums",
                            p.seo_score >= 80
                              ? "text-emerald-600 dark:text-emerald-400"
                              : p.seo_score >= 50
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-rose-600 dark:text-rose-400"
                          )}
                        >
                          {p.seo_score}/100
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {p.url} · Keyword: {p.primary_keyword || "—"}
                      </div>
                      {p.audit_issues.length > 0 && (
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                          {p.audit_issues.slice(0, 3).map((issue, idx) => (
                            <span key={idx}>· {issue}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() => deleteMutation.mutate(p.id)}
                      aria-label="Delete audited page"
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Add Manual SEO Page Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add SEO Page</DialogTitle>
            <DialogDescription>
              Server scores title length (30–60), meta description (120–160), keyword placement, and indexing.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Page URL</Label>
              <Input
                placeholder="https://yourbrand.ae/dubai-dental-implants"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Primary Keyword</Label>
              <Input
                placeholder="dubai dental implants"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>SEO Title ({title.length}/60 chars)</Label>
              <Input
                placeholder="Best Dubai Dental Implants | Free Consultation"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Meta Description ({metaDesc.length}/160 chars)</Label>
              <Textarea
                rows={2}
                placeholder="Book your consultation in Dubai…"
                value={metaDesc}
                onChange={(e) => setMetaDesc(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>Current Rank</Label>
                <Input
                  type="number"
                  min={1}
                  placeholder="12"
                  value={currentRank}
                  onChange={(e) => setCurrentRank(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Target Rank</Label>
                <Input
                  type="number"
                  min={1}
                  placeholder="3"
                  value={targetRank}
                  onChange={(e) => setTargetRank(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>Traffic/mo</Label>
                <Input
                  type="number"
                  min={0}
                  placeholder="850"
                  value={traffic}
                  onChange={(e) => setTraffic(e.target.value)}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!url.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate(undefined)}
            >
              {createMutation.isPending ? "Saving…" : "Run SEO Audit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
