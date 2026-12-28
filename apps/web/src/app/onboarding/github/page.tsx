"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  Lock,
  Search,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { SetupShell } from "@/components/onboarding/setup-shell";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  analyzeGithubRepo,
  exchangeGithubOAuthCode,
  startGithubOAuth,
  type AnalyzeGithubResponse,
  type GithubRepoItem,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

export default function OnboardingGithubPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading…
        </div>
      }
    >
      <OnboardingGithubContent />
    </React.Suspense>
  );
}

function OnboardingGithubContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const oauthCode = searchParams.get("code");

  const [connecting, setConnecting] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [connectedLogin, setConnectedLogin] = React.useState<string | null>(null);
  const [oauthToken, setOauthToken] = React.useState<string | null>(null);
  const [repos, setRepos] = React.useState<GithubRepoItem[]>([]);
  const [filterText, setFilterText] = React.useState("");
  const [selectedRepo, setSelectedRepo] = React.useState<string | null>(null);

  const [scanning, setScanning] = React.useState(false);
  const [result, setResult] = React.useState<AnalyzeGithubResponse | null>(null);

  React.useEffect(() => {
    if (!oauthCode) return;
    let cancelled = false;
    setConnecting(true);
    setError(null);
    void exchangeGithubOAuthCode(oauthCode)
      .then((res) => {
        if (cancelled) return;
        setConnectedLogin(res.login);
        setOauthToken(res.access_token);
        setRepos(res.repos);
        setNotice(`Connected as @${res.login}. Select a repository to continue.`);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "GitHub sign-in failed.");
        }
      })
      .finally(() => {
        if (!cancelled) setConnecting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [oauthCode]);

  async function handleConnectGithub() {
    setError(null);
    setNotice(null);
    setConnecting(true);
    try {
      const res = await startGithubOAuth();
      if (res.redirect_url) {
        window.location.href = res.redirect_url;
        return;
      }
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start GitHub sign-in.");
    } finally {
      setConnecting(false);
    }
  }

  async function handleAnalyzeSelected() {
    if (!selectedRepo) return;
    setError(null);
    setScanning(true);
    try {
      const res = await analyzeGithubRepo({
        repo_url: selectedRepo,
        github_token: oauthToken ?? undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not scan selected repository.");
    } finally {
      setScanning(false);
    }
  }

  function continueToAppKey() {
    if (result) {
      try {
        window.sessionStorage.setItem(
          "moduiq_ai_onboarding",
          JSON.stringify({
            source: "github",
            title: result.repo,
            subtitle: result.detected_stack.join(" · ") || "GitHub repository",
            sector_slug: result.sector_slug,
            sector_label: result.sector_label,
            summary: result.summary,
            recommended_screens: result.recommended_screens,
            recommended_kpis: result.recommended_kpis,
            omitted_areas: result.omitted_areas,
            entities: result.entities,
          })
        );
      } catch {
        // ignore storage errors
      }
    }
    router.push("/onboarding/app-key");
  }

  const filteredRepos = repos.filter((r) => {
    const q = filterText.trim().toLowerCase();
    if (!q) return true;
    return (
      r.full_name.toLowerCase().includes(q) ||
      (r.description ?? "").toLowerCase().includes(q) ||
      (r.language ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <SetupShell currentStep={2}>
      <Card className="overflow-hidden border-border shadow-sm">
        <CardHeader className="border-b border-border/70 pb-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <ProviderLogo provider="github" className="size-11 rounded-xl p-2 shadow-sm" />
              <div className="space-y-0.5">
                <CardTitle className="text-lg font-semibold tracking-tight">
                  Connect GitHub
                </CardTitle>
                <CardDescription className="text-xs">
                  Authorize your account and pick the repository that powers your app.
                </CardDescription>
              </div>
            </div>
            {connectedLogin && (
              <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                @{connectedLogin}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          {!connectedLogin && (
            <div className="space-y-4 rounded-xl border border-border bg-muted/25 p-5">
              <div className="space-y-1">
                <div className="text-sm font-semibold">Direct account authorization</div>
                <p className="text-xs text-muted-foreground">
                  Read-only access to list repositories. Code is never modified and <code className="font-mono text-[11px]">.env</code> files are ignored.
                </p>
              </div>
              <Button
                size="lg"
                onClick={() => void handleConnectGithub()}
                disabled={connecting}
                className="h-10 w-full gap-2.5 rounded-lg bg-foreground text-sm font-medium text-background shadow-sm hover:bg-foreground/90"
              >
                {connecting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ProviderLogo provider="github" className="size-5 rounded border-0 bg-white p-0.5" />
                )}
                {connecting ? "Connecting…" : "Continue with GitHub"}
              </Button>
            </div>
          )}

          {notice && (
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-800 dark:text-sky-200">
              {notice}
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
              {error}
            </div>
          )}

          {repos.length > 0 && !result && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                  <Input
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    placeholder="Search repositories…"
                    className="h-9 rounded-lg pl-9 text-xs"
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 rounded-lg text-xs"
                  onClick={() => {
                    setConnectedLogin(null);
                    setRepos([]);
                    setSelectedRepo(null);
                  }}
                >
                  Switch account
                </Button>
              </div>

              <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border">
                {filteredRepos.map((repo) => {
                  const isSelected = selectedRepo === repo.full_name;
                  return (
                    <button
                      key={repo.full_name}
                      type="button"
                      onClick={() => setSelectedRepo(repo.full_name)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors",
                        isSelected
                          ? "border-primary/40 bg-primary/10"
                          : "bg-card hover:bg-muted/40"
                      )}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-mono text-xs font-semibold">
                            {repo.full_name}
                          </span>
                          {repo.private && (
                            <Badge variant="outline" className="gap-1 text-[11px]">
                              <Lock className="size-3" /> Private
                            </Badge>
                          )}
                          {repo.language && (
                            <Badge variant="secondary" className="text-[11px]">
                              {repo.language}
                            </Badge>
                          )}
                        </div>
                        {repo.description && (
                          <p className="truncate text-xs text-muted-foreground">
                            {repo.description}
                          </p>
                        )}
                      </div>
                      <div
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center rounded-full border",
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-muted-foreground/40"
                        )}
                      >
                        {isSelected && <Check className="size-3" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {result && (
            <div className="space-y-3 rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <Check className="size-4 text-emerald-500 dark:text-emerald-400" /> {result.repo}
                </div>
                <Badge variant="outline" className="border-emerald-500/30 text-[11px] text-emerald-700 dark:text-emerald-300">
                  {result.sector_label}
                </Badge>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {result.summary}
              </p>
              {result.entities.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {result.entities.slice(0, 12).map((ent) => (
                    <Badge key={ent} variant="secondary" className="font-mono text-[11px]">
                      {ent}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}
        </CardContent>

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-5 py-4 sm:px-6">
          <Link
            href="/onboarding/ai"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-9 gap-1.5 rounded-lg text-xs")}
          >
            <ArrowLeft className="size-3.5" /> Back
          </Link>
          <div className="flex items-center gap-2">
            {!result && (
              <Link
                href="/onboarding/app-key"
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-9 rounded-lg text-xs")}
              >
                Skip this step
              </Link>
            )}
            {result ? (
              <Button size="sm" onClick={continueToAppKey} className="h-9 gap-1.5 rounded-lg px-5 text-xs">
                Next: App API Key <ArrowRight className="size-3.5" />
              </Button>
            ) : repos.length > 0 ? (
              <Button
                size="sm"
                disabled={!selectedRepo || scanning}
                onClick={() => void handleAnalyzeSelected()}
                className="h-9 gap-1.5 rounded-lg px-5 text-xs"
              >
                {scanning ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRight className="size-3.5" />}
                {scanning ? "Analyzing…" : "Continue with selected repo"}
              </Button>
            ) : null}
          </div>
        </div>
      </Card>
    </SetupShell>
  );
}
