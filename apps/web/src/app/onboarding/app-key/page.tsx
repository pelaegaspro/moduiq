"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Loader2,
} from "lucide-react";
import { SetupShell } from "@/components/onboarding/setup-shell";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  analyzeExistingAppApi,
  type AnalyzeAppApiResponse,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

export default function OnboardingAppKeyPage() {
  const router = useRouter();
  const [apiUrl, setApiUrl] = React.useState("");
  const [anonKey, setAnonKey] = React.useState("");
  const [checking, setChecking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<AnalyzeAppApiResponse | null>(null);

  async function handleInspect(e: React.FormEvent) {
    e.preventDefault();
    if (!apiUrl.trim()) return;
    setError(null);
    setChecking(true);
    try {
      const res = await analyzeExistingAppApi({
        api_url: apiUrl.trim(),
        anon_key: anonKey.trim() || undefined,
      });
      setAnonKey("");
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not inspect app API.");
    } finally {
      setChecking(false);
    }
  }

  function finishSetup() {
    const sector = result?.sector_slug;
    if (result) {
      try {
        window.sessionStorage.setItem(
          "moduiq_ai_onboarding",
          JSON.stringify({
            source: "api",
            title: result.api_url,
            subtitle: result.api_type === "supabase_rest" ? "Supabase REST API" : "OpenAPI / REST",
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
    router.push(sector ? `/onboarding?sector=${encodeURIComponent(sector)}` : "/onboarding");
  }

  return (
    <SetupShell currentStep={3}>
      <Card className="overflow-hidden border-border shadow-sm">
        <CardHeader className="border-b border-border/70 pb-5">
          <div className="flex items-center gap-3.5">
            <div className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <KeyRound className="size-5" />
            </div>
            <div className="space-y-0.5">
              <CardTitle className="text-lg font-semibold tracking-tight">
                Connect your app API
              </CardTitle>
              <CardDescription className="text-xs">
                Inspect your live Supabase or OpenAPI endpoint using a read-only publishable / anon key.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 p-5 sm:p-6">
          <form onSubmit={(e) => void handleInspect(e)} className="space-y-4">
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
            {error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                {error}
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={!apiUrl.trim() || checking} className="h-9 gap-1.5 rounded-lg px-5 text-xs">
                {checking ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
                {checking ? "Inspecting…" : "Inspect API schema"}
              </Button>
            </div>
          </form>

          {result && (
            <div className="space-y-3 rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <Check className="size-4 text-emerald-500 dark:text-emerald-400" />
                  {result.api_type === "supabase_rest" ? "Supabase REST" : "OpenAPI / REST"}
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

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-5 py-4 sm:px-6">
          <Link
            href="/onboarding/github"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-9 gap-1.5 rounded-lg text-xs")}
          >
            <ArrowLeft className="size-3.5" /> Back
          </Link>
          <Button size="sm" onClick={finishSetup} className="h-9 gap-1.5 rounded-lg px-5 text-xs">
            {result ? "Next: Launch Workspace" : "Skip & Finish Setup"} <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </Card>
    </SetupShell>
  );
}
