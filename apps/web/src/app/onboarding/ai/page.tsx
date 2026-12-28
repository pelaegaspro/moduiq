"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bot,
  Check,
  GitBranch,
  Globe,
  KeyRound,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { SetupShell } from "@/components/onboarding/setup-shell";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  analyzeBusinessWebsite,
  analyzeExistingAppApi,
  analyzeGithubRepo,
  sendAiOnboardingChat,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

type SourceTab = "website" | "github" | "api";

interface UnifiedProfile {
  source: SourceTab;
  title: string;
  subtitle: string;
  sector_slug: string;
  sector_label: string;
  summary: string;
  recommended_screens: string[];
  recommended_kpis: string[];
  omitted_areas: string[];
  entities?: string[];
  detected_stack?: string[];
  scanned_files?: string[];
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  refused?: boolean;
  screens?: string[];
  kpis?: string[];
}

export default function AiOnboardingPage() {
  const router = useRouter();
  const [step, setStep] = React.useState<"source" | "chat">("source");
  const [sourceTab, setSourceTab] = React.useState<SourceTab>("website");
  const [websiteUrl, setWebsiteUrl] = React.useState("");
  const [repoUrl, setRepoUrl] = React.useState("");
  const [githubToken, setGithubToken] = React.useState("");
  const [apiUrl, setApiUrl] = React.useState("");
  const [anonKey, setAnonKey] = React.useState("");

  const [analyzing, setAnalyzing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [profile, setProfile] = React.useState<UnifiedProfile | null>(null);

  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const bottomRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  function openChatWithProfile(p: UnifiedProfile) {
    setProfile(p);
    setStep("chat");
    setMessages([
      {
        id: "intro",
        role: "assistant",
        content: `I reviewed ${p.title} (${p.sector_label}). ${p.summary}\n\nRecommended workspace setup below — unrelated modules (${p.omitted_areas.join(", ")}) are excluded automatically. Reply in English or Tamil to adjust any screen or KPI.`,
        screens: p.recommended_screens,
        kpis: p.recommended_kpis,
      },
    ]);
  }

  async function handleAnalyzeWebsite(e: React.FormEvent) {
    e.preventDefault();
    if (!websiteUrl.trim()) return;
    setError(null);
    setAnalyzing(true);
    try {
      const res = await analyzeBusinessWebsite(websiteUrl.trim());
      openChatWithProfile({
        source: "website",
        title: res.business_name,
        subtitle: res.url,
        sector_slug: res.sector_slug,
        sector_label: res.sector_label,
        summary: res.summary,
        recommended_screens: res.recommended_screens,
        recommended_kpis: res.recommended_kpis,
        omitted_areas: res.omitted_areas,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not analyze website.");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleAnalyzeGithub(e: React.FormEvent) {
    e.preventDefault();
    if (!repoUrl.trim()) return;
    setError(null);
    setAnalyzing(true);
    try {
      const res = await analyzeGithubRepo({
        repo_url: repoUrl.trim(),
        github_token: githubToken.trim() || undefined,
      });
      setGithubToken("");
      openChatWithProfile({
        source: "github",
        title: res.repo,
        subtitle: res.detected_stack.join(" · ") || "GitHub repository",
        sector_slug: res.sector_slug,
        sector_label: res.sector_label,
        summary: res.summary,
        recommended_screens: res.recommended_screens,
        recommended_kpis: res.recommended_kpis,
        omitted_areas: res.omitted_areas,
        entities: res.entities,
        detected_stack: res.detected_stack,
        scanned_files: res.scanned_files,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not scan GitHub repo.");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleAnalyzeAppApi(e: React.FormEvent) {
    e.preventDefault();
    if (!apiUrl.trim()) return;
    setError(null);
    setAnalyzing(true);
    try {
      const res = await analyzeExistingAppApi({
        api_url: apiUrl.trim(),
        anon_key: anonKey.trim() || undefined,
      });
      setAnonKey("");
      openChatWithProfile({
        source: "api",
        title: res.api_url,
        subtitle: res.api_type === "supabase_rest" ? "Supabase REST API" : "OpenAPI / REST",
        sector_slug: res.sector_slug,
        sector_label: res.sector_label,
        summary: res.summary,
        recommended_screens: res.recommended_screens,
        recommended_kpis: res.recommended_kpis,
        omitted_areas: res.omitted_areas,
        entities: res.entities,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect to app API.");
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleSendChat(e?: React.FormEvent) {
    e?.preventDefault();
    const text = chatInput.trim();
    if (!text || sending) return;
    setChatInput("");
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", content: text },
    ]);
    setSending(true);
    try {
      const res = await sendAiOnboardingChat({
        message: text,
        sector_slug: profile?.sector_slug,
        business_summary: profile?.summary,
        website_url: profile?.subtitle,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          refused: res.refused,
          screens: res.refused ? undefined : res.suggested_screens,
          kpis: res.refused ? undefined : res.suggested_kpis,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: err instanceof Error ? err.message : "Request failed.",
          refused: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function applyAndContinue() {
    if (profile) {
      try {
        window.sessionStorage.setItem(
          "moduiq_ai_onboarding",
          JSON.stringify(profile)
        );
      } catch {
        // ignore storage errors
      }
      router.push(`/onboarding?sector=${encodeURIComponent(profile.sector_slug)}`);
    } else {
      router.push("/onboarding");
    }
  }

  return (
    <SetupShell currentStep={1}>
      {step === "source" ? (
        <Card className="overflow-hidden border-border shadow-sm">
          <CardHeader className="border-b border-border/70 pb-5">
            <CardTitle className="text-lg font-semibold tracking-tight">
              Connect your existing business or app
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              Let ModuIQ discover the screens and metrics you need. Tokens are used once for scanning and never saved.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5 p-5 sm:p-6">
            {/* Source Switcher */}
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/60 p-1">
              {(
                [
                  { id: "website", label: "Website URL", icon: Globe },
                  { id: "github", label: "GitHub Repo", icon: GitBranch },
                  { id: "api", label: "App API / Key", icon: KeyRound },
                ] as Array<{ id: SourceTab; label: string; icon: React.ComponentType<{ className?: string }> }>
              ).map((t) => {
                const Icon = t.icon;
                const active = sourceTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSourceTab(t.id);
                      setError(null);
                    }}
                    className={cn(
                      "flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-all",
                      active
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Icon className="size-3.5" /> {t.label}
                  </button>
                );
              })}
            </div>

            {sourceTab === "website" && (
              <form onSubmit={(e) => void handleAnalyzeWebsite(e)} className="space-y-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Business website URL</Label>
                  <div className="flex gap-2">
                    <Input
                      value={websiteUrl}
                      onChange={(e) => setWebsiteUrl(e.target.value)}
                      placeholder="https://yourcompany.com"
                      className="h-9 flex-1 rounded-lg text-sm"
                    />
                    <Button type="submit" disabled={!websiteUrl.trim() || analyzing} className="h-9 gap-1.5 rounded-lg px-4 text-xs">
                      {analyzing ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRight className="size-3.5" />}
                      {analyzing ? "Scanning…" : "Analyze"}
                    </Button>
                  </div>
                </div>
              </form>
            )}

            {sourceTab === "github" && (
              <form onSubmit={(e) => void handleAnalyzeGithub(e)} className="space-y-3.5">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">GitHub repository URL or owner/repo</Label>
                  <Input
                    value={repoUrl}
                    onChange={(e) => setRepoUrl(e.target.value)}
                    placeholder="https://github.com/your-org/your-app"
                    className="h-9 rounded-lg text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Read-only GitHub token (optional, private repos)</Label>
                  <Input
                    type="password"
                    value={githubToken}
                    onChange={(e) => setGithubToken(e.target.value)}
                    placeholder="ghp_... (read-only contents scope)"
                    className="h-9 rounded-lg font-mono text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-500 dark:text-emerald-400" /> Scans schema &amp; models only — skips .env files.
                  </span>
                  <Button type="submit" disabled={!repoUrl.trim() || analyzing} className="h-9 gap-1.5 rounded-lg px-4 text-xs">
                    {analyzing ? <Loader2 className="size-3.5 animate-spin" /> : <GitBranch className="size-3.5" />}
                    {analyzing ? "Scanning…" : "Scan Repo"}
                  </Button>
                </div>
              </form>
            )}

            {sourceTab === "api" && (
              <form onSubmit={(e) => void handleAnalyzeAppApi(e)} className="space-y-3.5">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">App API or Supabase project URL</Label>
                  <Input
                    value={apiUrl}
                    onChange={(e) => setApiUrl(e.target.value)}
                    placeholder="https://xxxx.supabase.co or https://api.yourapp.com"
                    className="h-9 rounded-lg text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Publishable / Anon key (read-only only)</Label>
                  <Input
                    type="password"
                    value={anonKey}
                    onChange={(e) => setAnonKey(e.target.value)}
                    placeholder="Never paste a secret service_role key"
                    className="h-9 rounded-lg font-mono text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ShieldCheck className="size-3.5 text-emerald-500 dark:text-emerald-400" /> Used once to read schema and never stored.
                  </span>
                  <Button type="submit" disabled={!apiUrl.trim() || analyzing} className="h-9 gap-1.5 rounded-lg px-4 text-xs">
                    {analyzing ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
                    {analyzing ? "Inspecting…" : "Inspect API"}
                  </Button>
                </div>
              </form>
            )}

            {error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
              <span>No link ready? Describe your business directly.</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-lg text-xs"
                  onClick={() => {
                    setStep("chat");
                    setMessages([
                      {
                        id: "no-site",
                        role: "assistant",
                        content:
                          "Tell me what your business or existing app does (English or Tamil). I will suggest only the relevant CRM screens and KPIs.",
                      },
                    ]);
                  }}
                >
                  Chat with Shiba
                </Button>
                <Link
                  href="/onboarding/github"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 rounded-lg text-xs")}
                >
                  Next: GitHub
                </Link>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left: Chat Workspace */}
          <Card className="flex h-[540px] flex-col overflow-hidden border-border shadow-sm xl:col-span-8">
            <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <Bot className="size-4" />
                </div>
                <div>
                  <CardTitle className="text-sm font-semibold">Shiba</CardTitle>
                  <CardDescription className="text-xs whitespace-nowrap">
                    Business only · EN / தமிழ்
                  </CardDescription>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setStep("source")} className="h-8 rounded-lg text-xs">
                  Change source
                </Button>
                <Button
                  size="sm"
                  variant={profile ? "default" : "outline"}
                  onClick={applyAndContinue}
                  className="h-8 gap-1.5 rounded-lg text-xs"
                >
                  Apply &amp; continue <ArrowRight className="size-3.5" />
                </Button>
              </div>
            </CardHeader>

            <CardContent className="flex-1 space-y-3 overflow-y-auto p-5">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    "max-w-[88%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap",
                    m.role === "user"
                      ? "ml-auto bg-primary text-primary-foreground"
                      : m.refused
                        ? "border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                        : "border border-border bg-muted/60 text-foreground"
                  )}
                >
                  {m.refused && (
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                      <ShieldAlert className="size-3.5" /> Business scope only
                    </div>
                  )}
                  <div>{m.content}</div>
                  {m.screens && m.screens.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {m.screens.map((s) => (
                        <Badge key={s} variant="secondary" className="text-[11px]">
                          <Check className="mr-1 size-3 text-emerald-500 dark:text-emerald-400" /> {s}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {sending && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-muted/60 px-3.5 py-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" /> Thinking…
                </div>
              )}
              <div ref={bottomRef} />
            </CardContent>

            <form onSubmit={(e) => void handleSendChat(e)} className="flex items-center gap-2 border-t border-border bg-muted/20 p-3.5">
              <Input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Describe screens or KPIs (English / தமிழ்)…"
                className="h-9 flex-1 rounded-lg text-xs"
              />
              <Button type="submit" size="sm" disabled={!chatInput.trim() || sending} className="h-9 gap-1.5 rounded-lg px-4 text-xs">
                <Send className="size-3.5" /> Send
              </Button>
            </form>
          </Card>

          {/* Right: Detected Profile Summary */}
          <aside className="space-y-4 xl:col-span-4">
            <Card className="border-border shadow-sm">
              <CardHeader className="border-b border-border/70 pb-3">
                <CardTitle className="text-sm font-semibold">Detected Profile</CardTitle>
                <CardDescription className="text-xs">
                  {profile ? profile.sector_label : "Awaiting business input"}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 p-4 text-xs">
                {profile ? (
                  <>
                    {profile.entities && profile.entities.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-medium text-muted-foreground">
                          Discovered tables &amp; entities ({profile.entities.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {profile.entities.slice(0, 10).map((ent) => (
                            <Badge key={ent} variant="secondary" className="font-mono text-[11px]">
                              {ent}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">
                        Included screens
                      </div>
                      <ul className="space-y-1.5">
                        {profile.recommended_screens.map((s) => (
                          <li key={s} className="flex items-center gap-2">
                            <Check className="size-3.5 text-emerald-500 dark:text-emerald-400" /> {s}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="space-y-1.5 border-t border-border pt-3">
                      <div className="text-xs font-medium text-muted-foreground">
                        Key metrics (KPIs)
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {profile.recommended_kpis.map((k) => (
                          <Badge key={k} variant="outline" className="text-[11px]">
                            {k}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1 border-t border-border pt-3">
                      <div className="text-xs font-medium text-muted-foreground">
                        Omitted (not relevant)
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {profile.omitted_areas.join(" · ")}
                      </p>
                    </div>
                  </>
                ) : (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Share your business type in the chat to populate screens and KPIs automatically.
                  </p>
                )}
              </CardContent>
            </Card>
          </aside>
        </div>
      )}
    </SetupShell>
  );
}
