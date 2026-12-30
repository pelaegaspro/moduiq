"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  Megaphone,
  Pause,
  Play,
  PlugZap,
  Plus,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  connectAdAccount,
  createAdCampaign,
  deleteAdCampaign,
  disconnectAdAccount,
  listAdAccounts,
  listAdCampaigns,
  updateAdCampaign,
  type AdAccountDto,
  type AdCampaignDto,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";
import { cn } from "@/lib/utils";

const PLATFORM_LABELS: Record<string, string> = {
  meta_ads: "Meta Ads",
  google_ads: "Google Ads",
  tiktok_ads: "TikTok Ads",
  linkedin_ads: "LinkedIn Ads",
  snapchat_ads: "Snapchat Ads",
  seo_organic: "SEO Organic",
};

const AD_BRAND_STYLE: Record<
  string,
  { dot: string; border: string; btnClass: string; desc: string }
> = {
  meta_ads: {
    dot: "bg-[#0467DF]",
    border: "border-t-[#0467DF]",
    btnClass: "bg-[#0467DF] text-white hover:bg-[#0356BA]",
    desc: "Facebook & Instagram Lead Ads",
  },
  google_ads: {
    dot: "bg-[#4285F4]",
    border: "border-t-[#4285F4]",
    btnClass: "bg-[#4285F4] text-white hover:bg-[#3367D6]",
    desc: "Search, Display & YouTube",
  },
  tiktok_ads: {
    dot: "bg-slate-900 dark:bg-white",
    border: "border-t-slate-900 dark:border-t-pink-500",
    btnClass: "bg-slate-900 text-white hover:bg-slate-800 dark:bg-pink-600 dark:hover:bg-pink-700",
    desc: "Short-Form Video & Lead Forms",
  },
  linkedin_ads: {
    dot: "bg-[#0A66C2]",
    border: "border-t-[#0A66C2]",
    btnClass: "bg-[#0A66C2] text-white hover:bg-[#084F96]",
    desc: "B2B Sponsored Content & Forms",
  },
  snapchat_ads: {
    dot: "bg-[#FFFC00] ring-1 ring-black/20",
    border: "border-t-[#F2D600]",
    btnClass: "bg-[#FFFC00] text-slate-950 hover:bg-[#EDE900] border border-black/10",
    desc: "UAE Stories & Instant Leads",
  },
};

type AdsTab = "analyze" | "accounts" | "utm";

export default function AdsPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = React.useState<AdsTab>("analyze");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [platform, setPlatform] = React.useState("meta_ads");
  const [utmCampaign, setUtmCampaign] = React.useState("");
  const [budget, setBudget] = React.useState("");
  const [spend, setSpend] = React.useState("");
  const [impressions, setImpressions] = React.useState("");
  const [clicks, setClicks] = React.useState("");
  const [landingUrl, setLandingUrl] = React.useState("");
  const [connectNotice, setConnectNotice] = React.useState<string | null>(null);

  // UTM builder state
  const [utmBase, setUtmBase] = React.useState("https://yourbrand.ae/offer");
  const [utmSrc, setUtmSrc] = React.useState("meta_ads");
  const [utmTag, setUtmTag] = React.useState("dubai_q1_promo");
  const [copiedUtm, setCopiedUtm] = React.useState(false);

  const builtUtm = React.useMemo(() => {
    try {
      const u = new URL(utmBase.startsWith("http") ? utmBase : `https://${utmBase}`);
      if (utmSrc.trim()) u.searchParams.set("utm_source", utmSrc.trim());
      u.searchParams.set("utm_medium", utmSrc === "seo_organic" ? "organic" : "cpc");
      if (utmTag.trim()) u.searchParams.set("utm_campaign", utmTag.trim());
      return u.toString();
    } catch {
      return utmBase;
    }
  }, [utmBase, utmSrc, utmTag]);

  const accountsQuery = useQuery({
    queryKey: ["ad-accounts"],
    queryFn: listAdAccounts,
  });

  const campaignsQuery = useQuery({
    queryKey: ["ad-campaigns"],
    queryFn: listAdCampaigns,
  });

  const connectAccountMutation = useMutation({
    mutationFn: (provider: string) => connectAdAccount(provider),
    onSuccess: (res) => {
      if (res.redirect_url) {
        window.location.href = res.redirect_url;
        return;
      }
      setConnectNotice(res.message);
      void queryClient.invalidateQueries({ queryKey: ["ad-accounts"] });
    },
    onError: (err: Error) => setConnectNotice(err.message),
  });

  const disconnectAccountMutation = useMutation({
    mutationFn: (provider: string) => disconnectAdAccount(provider),
    onSuccess: (res) => {
      setConnectNotice(res.message);
      void queryClient.invalidateQueries({ queryKey: ["ad-accounts"] });
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createAdCampaign({
        name: name.trim(),
        platform,
        utm_campaign: utmCampaign.trim(),
        budget_amount: budget ? Number(budget) : 0,
        spend_amount: spend ? Number(spend) : 0,
        impressions: impressions ? Number(impressions) : 0,
        clicks: clicks ? Number(clicks) : 0,
        landing_url: landingUrl.trim() || undefined,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName("");
      setUtmCampaign("");
      setBudget("");
      setSpend("");
      setImpressions("");
      setClicks("");
      setLandingUrl("");
      void queryClient.invalidateQueries({ queryKey: ["ad-campaigns"] });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (c: AdCampaignDto) =>
      updateAdCampaign(c.id, { status: c.status === "active" ? "paused" : "active" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["ad-campaigns"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAdCampaign(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["ad-campaigns"] }),
  });

  const accounts = accountsQuery.data ?? [];
  const connectedCount = accounts.filter((a) => a.status === "connected").length;
  const campaigns = campaignsQuery.data ?? [];
  const totalSpend = campaigns.reduce((s, c) => s + c.spend_amount, 0);
  const totalWon = campaigns.reduce((s, c) => s + c.won_revenue, 0);
  const totalLeads = campaigns.reduce((s, c) => s + c.attributed_leads, 0);
  const blendedRoas = totalSpend > 0 ? totalWon / totalSpend : 0;

  const chartData = campaigns.map((c) => ({
    name: c.name.length > 18 ? `${c.name.slice(0, 18)}…` : c.name,
    Spend: Math.round(c.spend_amount),
    Revenue: Math.round(c.won_revenue),
  }));

  return (
    <div className="space-y-5">
      {/* Clean Editorial Header & Metrics */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold tracking-tight">Ads &amp; ROI Attribution</h2>
              <Badge variant="outline" className="gap-1.5 text-[11px] font-medium">
                <CheckCircle2 className="size-3 text-emerald-400" /> {connectedCount}/5 connected
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Connect ad accounts and track campaign ROI from CRM deals.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setActiveTab("accounts")}
            >
              <PlugZap className="size-3.5" /> Manage accounts
            </Button>
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" /> New campaign
            </Button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-border pt-4 sm:grid-cols-4">
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Total ad spend</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">{formatAed(totalSpend)}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Attributed leads</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">{totalLeads}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Won revenue</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums text-emerald-400">{formatAed(totalWon)}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Blended ROAS</div>
            <div className="flex items-center gap-1.5 text-xl font-semibold tracking-tight tabular-nums">
              {blendedRoas.toFixed(2)}x
              {blendedRoas > 0 && <TrendingUp className="size-4 text-emerald-400" />}
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/70 p-1">
        {(
          [
            { key: "analyze", label: "Analyze & Campaigns", icon: BarChart3 },
            { key: "accounts", label: `Ad Accounts (${connectedCount}/5)`, icon: PlugZap },
            { key: "utm", label: "UTM Link Builder", icon: Link2 },
          ] as Array<{ key: AdsTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="size-3.5" /> {tab.label}
            </button>
          );
        })}
      </div>

      {connectNotice && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-800 dark:text-sky-200">
          {connectNotice}
        </div>
      )}

      {/* TAB 1: Connected Ad Accounts (shown only on Ad Accounts tab) */}
      {activeTab === "accounts" && (
        <Card className="overflow-hidden border-primary/20">
          <CardHeader className="pb-2">
            <div>
              <CardTitle className="text-sm font-semibold">
                Authorized Ad Accounts
              </CardTitle>
              <CardDescription className="text-xs">
                Sign in securely via OAuth per workspace with zero manual API keys.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {accounts.map((acct: AdAccountDto) => {
                const style = AD_BRAND_STYLE[acct.provider] ?? {
                  dot: "bg-primary",
                  border: "border-t-primary",
                  btnClass: "bg-primary text-primary-foreground hover:bg-primary/90",
                  desc: "Ad Platform",
                };
                const isConnected = acct.status === "connected";
                return (
                  <div
                    key={acct.provider}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-3.5 transition-colors hover:border-primary/40"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <ProviderLogo
                          provider={acct.provider}
                          className="size-9 rounded-lg p-1.5"
                        />
                        <Badge
                          variant="outline"
                          className={
                            isConnected
                              ? "border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-300"
                              : "text-[11px] text-muted-foreground"
                          }
                        >
                          {isConnected
                            ? acct.connection_mode === "oauth_live"
                              ? "Live OAuth"
                              : "Connected"
                            : "Ready"}
                        </Badge>
                      </div>
                      <div>
                        <div className="text-xs font-semibold leading-tight">
                          {acct.label.replace(" (Facebook & Instagram)", "")}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">{style.desc}</div>
                      </div>
                    </div>
                    {isConnected ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 w-full rounded-lg text-xs"
                        disabled={disconnectAccountMutation.isPending}
                        onClick={() => disconnectAccountMutation.mutate(acct.provider)}
                      >
                        Disconnect
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 w-full rounded-lg text-xs"
                        disabled={connectAccountMutation.isPending}
                        onClick={() => connectAccountMutation.mutate(acct.provider)}
                      >
                        {connectAccountMutation.isPending ? "Connecting…" : "Sign In & Connect"}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* TAB 2: Analyze & Campaigns */}
      {activeTab === "analyze" && (
        <div className="space-y-4">
          {chartData.length > 0 && (
            <Card className="shadow-sm">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                  <BarChart3 className="size-4 text-primary" /> Spend vs Won Revenue (AED)
                </CardTitle>
                <CardDescription className="text-xs">
                  Side-by-side ROI attribution from CRM deals linked to each campaign.
                </CardDescription>
              </CardHeader>
              <CardContent className="h-[260px] pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} barGap={6}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "rgba(15,23,42,0.95)",
                        border: "1px solid rgba(148,163,184,0.25)",
                        borderRadius: "8px",
                        fontSize: "12px",
                        color: "#f8fafc",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Bar dataKey="Spend" fill="#6366f1" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="Revenue" fill="#10b981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {/* Campaigns Table */}
          <Card className="overflow-hidden shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                Active &amp; Historical Campaigns ({campaigns.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {campaignsQuery.isLoading ? (
                <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
                  <Loader2 className="mr-2 size-4 animate-spin" /> Loading campaigns…
                </div>
              ) : campaigns.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 py-12 text-center text-xs text-muted-foreground">
                  <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                    <Megaphone className="size-4 text-muted-foreground" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-foreground">No ad campaigns yet</div>
                    <p>Connect an ad account or create a campaign to track CPL and ROAS.</p>
                  </div>
                  <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
                    <Plus className="size-3.5" /> New campaign
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-y border-border bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Campaign</th>
                        <th className="px-4 py-2.5 font-medium">Platform</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 text-right font-medium">Spend</th>
                        <th className="px-4 py-2.5 text-right font-medium">CTR</th>
                        <th className="px-4 py-2.5 text-right font-medium">Leads</th>
                        <th className="px-4 py-2.5 text-right font-medium">CPL</th>
                        <th className="px-4 py-2.5 text-right font-medium">ROAS</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {campaigns.map((c) => (
                          <tr key={c.id} className="transition-colors hover:bg-accent/40">
                            <td className="px-4 py-3">
                              <div className="font-semibold">{c.name}</div>
                              {c.utm_campaign && (
                                <div className="font-mono text-[10px] text-muted-foreground">
                                  utm: {c.utm_campaign}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span className="inline-flex items-center gap-2">
                                <ProviderLogo provider={c.platform} className="size-5 rounded p-0.5" />
                                {PLATFORM_LABELS[c.platform] ?? c.platform}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <Badge
                                variant="outline"
                                className={
                                  c.status === "active"
                                    ? "border-emerald-500/30 bg-emerald-500/10 text-[11px] capitalize text-emerald-700 dark:text-emerald-300"
                                    : "text-[11px] capitalize"
                                }
                              >
                                {c.status}
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">{formatAed(c.spend_amount)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{c.ctr_pct.toFixed(2)}%</td>
                            <td className="px-4 py-3 text-right font-medium tabular-nums">{c.attributed_leads}</td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {c.attributed_leads > 0 ? formatAed(c.cpl) : "—"}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Badge
                                variant="outline"
                                className={
                                  c.roas >= 2
                                    ? "border-emerald-500/40 bg-emerald-500/15 font-bold tabular-nums text-emerald-700 dark:text-emerald-300"
                                    : "font-semibold tabular-nums"
                                }
                              >
                                {c.roas.toFixed(2)}x
                              </Badge>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="size-7"
                                  onClick={() => toggleMutation.mutate(c)}
                                >
                                  {c.status === "active" ? (
                                    <Pause className="size-3.5" />
                                  ) : (
                                    <Play className="size-3.5" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="size-7 text-muted-foreground hover:text-destructive"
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
          </Card>
        </div>
      )}

      {/* TAB 3: UTM Link Builder */}
      {activeTab === "utm" && (
        <Card className="shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
              <Link2 className="size-4 text-primary" /> UTM Attribution Link Builder
            </CardTitle>
            <CardDescription className="text-xs">
              Tag ad URLs so incoming leads automatically attribute to the right campaign.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input value={utmBase} onChange={(e) => setUtmBase(e.target.value)} placeholder="Landing URL" className="h-9 rounded-lg text-xs" />
              <Select value={utmSrc} onValueChange={(v) => v && setUtmSrc(String(v))}>
                <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="meta_ads" className="text-xs">meta_ads</SelectItem>
                  <SelectItem value="google_ads" className="text-xs">google_ads</SelectItem>
                  <SelectItem value="tiktok_ads" className="text-xs">tiktok_ads</SelectItem>
                  <SelectItem value="linkedin_ads" className="text-xs">linkedin_ads</SelectItem>
                  <SelectItem value="snapchat_ads" className="text-xs">snapchat_ads</SelectItem>
                  <SelectItem value="seo_organic" className="text-xs">seo_organic</SelectItem>
                </SelectContent>
              </Select>
              <Input value={utmTag} onChange={(e) => setUtmTag(e.target.value)} placeholder="utm_campaign slug" className="h-9 rounded-lg text-xs" />
            </div>
            <div className="flex gap-2">
              <Input readOnly value={builtUtm} className="h-9 flex-1 rounded-lg font-mono text-[11px]" />
              <Button
                size="sm"
                className="h-9 gap-1.5 rounded-lg text-xs"
                onClick={() => {
                  void navigator.clipboard.writeText(builtUtm);
                  setCopiedUtm(true);
                  setTimeout(() => setCopiedUtm(false), 2000);
                }}
              >
                {copiedUtm ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copiedUtm ? "Copied" : "Copy URL"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New Ad Campaign</DialogTitle>
            <DialogDescription>
              Track spend and auto-attribute CRM leads via{" "}
              <code className="font-mono text-[11px]">utm_campaign</code> or platform source.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Campaign Name</Label>
              <Input placeholder="Dubai Clinic Q1 Lead Gen" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label>Platform</Label>
                <Select value={platform} onValueChange={(v) => v && setPlatform(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="meta_ads" className="text-xs">Meta Ads</SelectItem>
                    <SelectItem value="google_ads" className="text-xs">Google Ads</SelectItem>
                    <SelectItem value="tiktok_ads" className="text-xs">TikTok Ads</SelectItem>
                    <SelectItem value="linkedin_ads" className="text-xs">LinkedIn Ads</SelectItem>
                    <SelectItem value="snapchat_ads" className="text-xs">Snapchat Ads</SelectItem>
                    <SelectItem value="seo_organic" className="text-xs">SEO Organic</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>UTM Campaign Slug</Label>
                <Input placeholder="dubai_q1_promo" value={utmCampaign} onChange={(e) => setUtmCampaign(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label>Budget (AED)</Label>
                <Input type="number" min={0} placeholder="10000" value={budget} onChange={(e) => setBudget(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Spend (AED)</Label>
                <Input type="number" min={0} placeholder="4200" value={spend} onChange={(e) => setSpend(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label>Impressions</Label>
                <Input type="number" min={0} placeholder="45000" value={impressions} onChange={(e) => setImpressions(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Clicks</Label>
                <Input type="number" min={0} placeholder="1250" value={clicks} onChange={(e) => setClicks(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Landing URL</Label>
              <Input placeholder="https://yourbrand.ae/offer" value={landingUrl} onChange={(e) => setLandingUrl(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button disabled={!name.trim() || createMutation.isPending} onClick={() => createMutation.mutate()}>
              {createMutation.isPending ? "Creating…" : "Create Campaign"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
