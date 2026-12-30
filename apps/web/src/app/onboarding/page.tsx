"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckSquare,
  Globe,
  Kanban,
  LayoutDashboard,
  Loader2,
  Mail,
  Puzzle,
  Settings,
  Sparkles,
} from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import {
  ApiError,
  analyzeBusinessWebsite,
  createCustomRole,
  createLead,
  onboardWorkspace,
  putUserView,
  toggleMarketplaceModule,
  type AnalyzeWebsiteResponse,
} from "@/lib/api-client";
import {
  getHasSessionServerSnapshot,
  getHasSessionSnapshot,
  subscribeSession,
  updateSessionAccessToken,
} from "@/lib/auth-session";
import { DUBAI_SECTORS, type SectorSlug } from "@/lib/sector-blueprints";
import { SECTOR_SAMPLE_RECORDS } from "@/lib/sector-samples";
import { cn } from "@/lib/utils";

const SECTOR_SUBTITLES: Record<SectorSlug, string> = {
  healthcare: "Patients, consultations & recalls",
  logistics: "RFQs, customs & fleet renewals",
  oil_gas: "Tenders, ICV scores & HSE certs",
  real_estate: "Viewings, permits & Form F",
  education: "Admissions, batches & fee plans",
  ecommerce: "Orders, COD checks & returns",
  saas_agency: "Deals, retainers & SOW renewals",
  hospitality: "Bookings, deposits & visas",
  auto_field_services: "Job cards, AMC & dispatch",
  finance_legal: "Client intake, KYC & renewals",
};

type PlanId = "starter" | "growth" | "enterprise";

interface PlanCardDef {
  id: PlanId;
  name: string;
  headline: string;
  subheadline: string;
  description: string;
  features: (sectorName: string, includedScreens: string[]) => string[];
  salesOnly: boolean;
}

const PLAN_CARDS: PlanCardDef[] = [
  {
    id: "starter",
    name: "Starter",
    headline: "Included",
    subheadline: "5 seats",
    description: "Launch right away with your workspace",
    features: (sectorName, includedScreens) => [
      "5 team seats included",
      `Full ${sectorName} pipeline`,
      `Built-in: ${includedScreens.join(", ")}`,
      "Audit trail & role controls",
    ],
    salesOnly: false,
  },
  {
    id: "growth",
    name: "Growth",
    headline: "Custom",
    subheadline: "Up to 15 seats",
    description: "More seats and higher monthly workflow limits",
    features: () => [
      "Everything in Starter",
      "Up to 15 team seats",
      "Higher monthly workflow quotas",
      "Guided team onboarding",
    ],
    salesOnly: true,
  },
  {
    id: "enterprise",
    name: "Enterprise",
    headline: "Custom",
    subheadline: "Unlimited seats",
    description: "Dedicated support, SLAs, and custom limits",
    features: () => [
      "Everything in Growth",
      "Unlimited team seats",
      "Custom SLA & security review",
      "Dedicated deployment support",
    ],
    salesOnly: true,
  },
];

const ROLE_OPTIONS = [
  { id: "owner", label: "Founder / Owner" },
  { id: "sales", label: "Sales Lead" },
  { id: "operations", label: "Operations" },
  { id: "admin", label: "Admin" },
  { id: "other", label: "Other" },
] as const;

const TEAM_SIZE_OPTIONS = ["Just me", "2–5", "6–15", "15+"] as const;

const GOAL_OPTIONS = [
  { id: "pipeline", label: "Track pipeline & deals" },
  { id: "whatsapp_leads", label: "Capture WhatsApp & ad leads" },
  { id: "tasks", label: "Manage follow-ups & tasks" },
  { id: "invoicing", label: "Invoicing & VAT" },
] as const;

const DATA_SOURCE_OPTIONS = [
  {
    id: "clean",
    label: "Start clean",
    hint: "Open an empty workspace ready for live records",
  },
  {
    id: "sample",
    label: "Load 3 sample records",
    hint: "Explore the board with realistic example data",
  },
  {
    id: "spreadsheet",
    label: "Spreadsheets / Excel",
    hint: "I have existing sheets to bring in after setup",
  },
  {
    id: "crm",
    label: "Another CRM",
    hint: "Moving over from Zoho, Salesforce, or similar",
  },
] as const;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export default function OnboardingPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const hasSession = React.useSyncExternalStore(
    subscribeSession,
    getHasSessionSnapshot,
    getHasSessionServerSnapshot
  );
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [companyName, setCompanyName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [blueprintSlug, setBlueprintSlug] =
    React.useState<SectorSlug>("healthcare");
  const [websiteUrl, setWebsiteUrl] = React.useState("");
  const [fetchingWebsite, setFetchingWebsite] = React.useState(false);
  const [websiteError, setWebsiteError] = React.useState<string | null>(null);
  const [websiteResult, setWebsiteResult] =
    React.useState<AnalyzeWebsiteResponse | null>(null);

  // Step 3 (quick setup)
  const [userRole, setUserRole] = React.useState<string>("owner");
  const [customRole, setCustomRole] = React.useState<string>("");
  const [autoCreateRoleScreen, setAutoCreateRoleScreen] = React.useState(true);
  const [teamSize, setTeamSize] = React.useState<string>("2–5");
  const [goals, setGoals] = React.useState<string[]>(["pipeline", "tasks"]);
  const [dataSource, setDataSource] = React.useState<string>("clean");
  const [sourceCrm, setSourceCrm] = React.useState<string>("zoho");

  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (hasSession === false) {
      router.replace("/login?next=/onboarding");
    }
  }, [hasSession, router]);

  function handleNameChange(value: string) {
    setCompanyName(value);
    if (!slugEdited) {
      setSlug(slugify(value));
    }
  }

  async function handleFetchWebsite() {
    const raw = websiteUrl.trim();
    if (!raw) return;
    setWebsiteError(null);
    setWebsiteResult(null);
    setFetchingWebsite(true);
    try {
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const res = await analyzeBusinessWebsite(normalized);
      setWebsiteResult(res);
      setWebsiteUrl(res.url || normalized);
      if (res.business_name && !companyName.trim()) {
        setCompanyName(res.business_name);
        if (!slugEdited) {
          setSlug(slugify(res.business_name));
        }
      }
      if (DUBAI_SECTORS.some((s) => s.slug === res.sector_slug)) {
        setBlueprintSlug(res.sector_slug as SectorSlug);
      }
    } catch (err) {
      setWebsiteError(
        err instanceof ApiError
          ? err.message
          : "Could not fetch website details right now. You can enter them manually below."
      );
    } finally {
      setFetchingWebsite(false);
    }
  }

  function handleContinueToPlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStep(2);
  }

  function toggleGoal(goalId: string) {
    setGoals((prev) =>
      prev.includes(goalId)
        ? prev.filter((g) => g !== goalId)
        : [...prev, goalId]
    );
  }

  async function finishOnboarding(options: { skipped: boolean }) {
    setError(null);
    setSubmitting(true);
    try {
      const result = await onboardWorkspace({
        name: companyName.trim(),
        slug: slug.trim().toLowerCase(),
        blueprint_slug: blueprintSlug,
      });

      updateSessionAccessToken(result.access_token, result.tenant_id);

      // Persist HubSpot-style onboarding preferences in user_views (never fails workspace creation).
      const resolvedRole =
        userRole === "other" && customRole.trim()
          ? customRole.trim()
          : userRole;
      try {
        await putUserView("onboarding_profile", {
          role: resolvedRole,
          team_size: teamSize,
          website_url: websiteUrl.trim() || null,
          source_crm: dataSource === "crm" ? sourceCrm : null,
          goals: options.skipped ? [] : goals,
          data_source: options.skipped ? "clean" : dataSource,
          checklist_dismissed: false,
          completed_at: new Date().toISOString(),
        });
      } catch {
        // Non-blocking preference save
      }

      if (!options.skipped) {
        // Best-effort enable free invoicing add-on if requested (paid/locked plans safely ignore).
        if (goals.includes("invoicing")) {
          try {
            await toggleMarketplaceModule("vat_invoicing", true);
          } catch {
            // Plan may not include paid add-ons on Starter
          }
        }

        // If the user defined a custom "Other" role, create the role + its tailored screen automatically.
        if (
          userRole === "other" &&
          customRole.trim().length >= 2 &&
          !customRole.trim().toLowerCase().includes("owner")
        ) {
          try {
            await createCustomRole({
              name: customRole.trim(),
              permission_codes: [
                "tenant:read",
                "members:read",
                "leads:read",
                "leads:write",
                "tasks:read",
                "tasks:write",
              ],
              auto_create_screen: autoCreateRoleScreen,
            });
          } catch {
            // Non-blocking custom role provisioning
          }
        }

        // Seed 3 realistic sector-matched sample records only when explicitly selected.
        if (dataSource === "sample") {
          const samples = SECTOR_SAMPLE_RECORDS[blueprintSlug] ?? [];
          await Promise.allSettled(samples.map((lead) => createLead(lead)));
        }
      }

      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      await queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
      await queryClient.invalidateQueries({ queryKey: ["leads"] });
      await queryClient.invalidateQueries({ queryKey: ["user-view"] });
      if (!options.skipped && dataSource === "crm") {
        router.replace(`/migrate?source=${encodeURIComponent(sourceCrm)}`);
      } else if (!options.skipped && dataSource === "spreadsheet") {
        router.replace("/migrate?source=csv");
      } else {
        router.replace("/dashboard");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/login?next=/onboarding");
        return;
      }
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to create workspace. Please verify your inputs."
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (hasSession !== true) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Checking session
      </div>
    );
  }

  const selectedSector =
    DUBAI_SECTORS.find((s) => s.slug === blueprintSlug) ?? DUBAI_SECTORS[0];
  const previewName = companyName.trim() || "Your workspace";
  const previewSlug = slug.trim().toLowerCase() || "your-company";

  function buildSalesMailto(plan: PlanCardDef): string {
    return `mailto:sales@moduiq.app?subject=${encodeURIComponent(
      `ModuIQ ${plan.name} plan inquiry (${previewName})`
    )}&body=${encodeURIComponent(
      `Company: ${previewName}\nWorkspace URL: moduiq.app/${previewSlug}\nBusiness model: ${selectedSector.name}\nRequested plan: ${plan.name} (${plan.subheadline})\n`
    )}`;
  }

  function renderStepNav() {
    const steps: { id: 1 | 2 | 3; label: string }[] = [
      { id: 1, label: "Workspace" },
      { id: 2, label: "Plan" },
      { id: 3, label: "Setup" },
    ];
    return (
      <nav aria-label="Setup steps" className="flex items-center gap-2 text-xs">
        {steps.map((item, idx) => {
          const isCurrent = step === item.id;
          const isDone = step > item.id;
          const canClick = !submitting && (isDone || item.id === 1);
          return (
            <React.Fragment key={item.id}>
              {idx > 0 && <span className="h-px w-5 bg-border" />}
              <button
                type="button"
                onClick={() => {
                  if (canClick) setStep(item.id);
                }}
                disabled={!canClick}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full px-2.5 py-1 transition-colors",
                  isCurrent
                    ? "bg-primary font-semibold text-primary-foreground"
                    : isDone
                      ? "bg-muted text-foreground hover:bg-muted/80"
                      : "text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "flex size-4 items-center justify-center rounded-full text-[10px] tabular-nums",
                    isCurrent
                      ? "bg-primary-foreground/15 text-primary-foreground"
                      : isDone
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground"
                  )}
                >
                  {isDone ? <Check className="size-2.5 stroke-[2.5]" /> : item.id}
                </span>
                <span>{item.label}</span>
              </button>
            </React.Fragment>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Minimal top header */}
      <header className="flex h-14 items-center justify-between border-b border-border/60 px-6">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <span className="text-sm font-medium tracking-tight">ModuIQ</span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/invite/accept"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Accept invite
          </Link>
          <ThemeToggle />
        </div>
      </header>

      {step === 1 && (
        /* Step 1: Split layout (clean form left, dark architectural workspace preview right) */
        <main className="mx-auto flex w-full max-w-6xl flex-1 items-start px-6 py-8 lg:items-center lg:py-10">
          <div className="grid w-full grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-12">
            <form onSubmit={handleContinueToPlan} className="space-y-7">
              {renderStepNav()}

              <div className="space-y-1.5">
                <h1 className="text-[28px] font-semibold tracking-tight text-foreground">
                  Set up your workspace
                </h1>
                <p className="max-w-lg text-sm text-muted-foreground">
                  Enter your company details and choose a business model. Stages,
                  fields, and screens are pre-configured automatically.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              {/* Optional website auto-fill bar */}
              <div className="space-y-2 rounded-xl border border-border/80 bg-muted/25 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <Label
                    htmlFor="website-url"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground/90"
                  >
                    <Globe className="size-3.5 text-primary" />
                    Fetch from your website
                    <span className="font-normal text-muted-foreground">
                      (optional)
                    </span>
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    id="website-url"
                    type="text"
                    placeholder="https://yourcompany.com"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleFetchWebsite();
                      }
                    }}
                    className="h-9 flex-1 rounded-lg bg-background text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={fetchingWebsite || !websiteUrl.trim()}
                    onClick={() => void handleFetchWebsite()}
                    className="h-9 shrink-0 rounded-lg px-3 text-xs"
                  >
                    {fetchingWebsite ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="size-3.5 text-primary" />
                    )}
                    {fetchingWebsite ? "Fetching…" : "Fetch"}
                  </Button>
                </div>
                {websiteError && (
                  <p className="text-[11px] text-destructive">{websiteError}</p>
                )}
                {websiteResult && (
                  <p className="text-[11px] text-muted-foreground">
                    Detected{" "}
                    <strong className="font-medium text-foreground">
                      {websiteResult.sector_label}
                    </strong>
                    {websiteResult.summary ? ` — ${websiteResult.summary}` : ""}
                  </p>
                )}
              </div>

              {/* Company details — neutral static placeholders (never swap sample names on click) */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="company-name"
                    className="text-xs font-medium text-foreground/90"
                  >
                    Company name
                  </Label>
                  <Input
                    id="company-name"
                    placeholder="Enter your company name"
                    value={companyName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    minLength={2}
                    maxLength={120}
                    required
                    className="h-10 rounded-lg bg-muted/30 text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label
                    htmlFor="workspace-slug"
                    className="text-xs font-medium text-foreground/90"
                  >
                    Workspace URL
                  </Label>
                  <div className="flex h-10 items-center rounded-lg border border-input bg-muted/30 focus-within:ring-1 focus-within:ring-ring">
                    <span className="border-r border-border px-3 font-mono text-[11px] text-muted-foreground">
                      moduiq.app/
                    </span>
                    <input
                      id="workspace-slug"
                      placeholder="your-company"
                      value={slug}
                      onChange={(e) => {
                        setSlugEdited(true);
                        setSlug(e.target.value.toLowerCase());
                      }}
                      pattern="[a-z0-9][a-z0-9\-]{1,61}[a-z0-9]"
                      minLength={3}
                      maxLength={63}
                      required
                      className="h-full w-full min-w-0 bg-transparent px-3 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/70"
                    />
                  </div>
                </div>
              </div>

              {/* Business model selector grid */}
              <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <Label className="text-xs font-medium text-foreground/90">
                    Business model
                  </Label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {DUBAI_SECTORS.length} templates
                  </span>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Business model"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  {DUBAI_SECTORS.map((sector) => {
                    const Icon = sector.icon;
                    const selected = blueprintSlug === sector.slug;
                    return (
                      <button
                        key={sector.slug}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setBlueprintSlug(sector.slug)}
                        className={cn(
                          "group flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                          selected
                            ? "border-primary/70 bg-accent/60 shadow-sm"
                            : "border-border/80 bg-transparent hover:border-primary/40 hover:bg-muted/30"
                        )}
                      >
                        <span
                          className={cn(
                            "flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border/70 bg-muted/40 text-muted-foreground group-hover:text-foreground"
                          )}
                        >
                          <Icon className="size-4 stroke-[1.7]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p
                            className={cn(
                              "truncate text-xs",
                              selected
                                ? "font-semibold text-foreground"
                                : "font-medium text-foreground/90"
                            )}
                          >
                            {sector.name}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {SECTOR_SUBTITLES[sector.slug]}
                          </p>
                        </div>
                        <span
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                            selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border"
                          )}
                        >
                          {selected && (
                            <Check className="size-2.5 stroke-[2.5]" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
                <Link
                  href="/login"
                  className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  Switch account
                </Link>
                <Button
                  type="submit"
                  className="h-10 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  Continue
                  <ArrowRight className="size-4" />
                </Button>
              </div>
            </form>

            {/* Right: dark architectural workspace preview */}
            <aside className="space-y-4 lg:sticky lg:top-10">
              <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#090c12] p-4 text-slate-100 shadow-2xl shadow-black/40">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.03)_1px,transparent_1px)] bg-[size:36px_36px]"
                />

                <div className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0f131b]">
                  <div className="flex h-9 items-center justify-between border-b border-white/[0.06] bg-[#0b0e14] px-3">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-white/15" />
                      <span className="size-2 rounded-full bg-white/15" />
                      <span className="size-2 rounded-full bg-white/15" />
                    </div>
                    <span className="max-w-[220px] truncate font-mono text-[10px] text-slate-400">
                      moduiq.app/{previewSlug}
                    </span>
                    <span className="w-8" />
                  </div>

                  <div className="grid min-h-[272px] grid-cols-[136px_minmax(0,1fr)]">
                    <div className="flex flex-col border-r border-white/[0.06] bg-[#0c1017] p-2.5">
                      <div className="mb-3 flex items-center gap-1.5 px-1.5">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded bg-amber-400 text-[9px] font-bold text-zinc-950">
                          {companyName.trim()
                            ? companyName.trim().charAt(0).toUpperCase()
                            : "M"}
                        </span>
                        <span className="truncate text-[11px] font-medium text-white">
                          {previewName}
                        </span>
                      </div>

                      <div className="space-y-0.5 text-[10px] text-slate-400">
                        <div className="flex items-center gap-1.5 rounded px-1.5 py-1">
                          <LayoutDashboard className="size-3 shrink-0" />
                          <span className="truncate">Dashboard</span>
                        </div>
                        <div className="flex items-center gap-1.5 rounded bg-white/[0.08] px-1.5 py-1 font-medium text-white">
                          <Kanban className="size-3 shrink-0" />
                          <span className="truncate">
                            {selectedSector.manifest.record_label_plural}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 rounded px-1.5 py-1">
                          <CheckSquare className="size-3 shrink-0" />
                          <span className="truncate">
                            {selectedSector.manifest.tasks_label}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 rounded px-1.5 py-1">
                          <Puzzle className="size-3 shrink-0" />
                          <span className="truncate">Marketplace</span>
                        </div>
                      </div>

                      <div className="mt-4 space-y-0.5">
                        <p className="px-1.5 pb-1 text-[9px] uppercase tracking-wider text-slate-500">
                          Included
                        </p>
                        {selectedSector.includedScreens.map((screen) => (
                          <div
                            key={screen}
                            className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-slate-200"
                          >
                            <span className="size-1.5 shrink-0 rounded-full bg-amber-400" />
                            <span className="truncate">{screen}</span>
                          </div>
                        ))}
                      </div>

                      <div className="mt-auto pt-3">
                        <div className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-slate-500">
                          <Settings className="size-3 shrink-0" />
                          <span>Settings</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col p-3">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <p className="truncate text-[11px] font-medium text-white">
                          {selectedSector.manifest.pipeline_label}
                        </p>
                        <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[9px] text-slate-300 tabular-nums">
                          {selectedSector.manifest.stages.length} stages
                        </span>
                      </div>

                      <div className="grid flex-1 grid-cols-3 gap-2">
                        {selectedSector.manifest.stages
                          .slice(0, 3)
                          .map((st, idx) => (
                            <div
                              key={st.key}
                              className="flex flex-col gap-1.5 rounded-lg border border-white/[0.05] bg-white/[0.02] p-1.5"
                            >
                              <div className="flex items-center gap-1">
                                <span
                                  className={cn(
                                    "size-1.5 shrink-0 rounded-full",
                                    st.dot
                                  )}
                                />
                                <span className="truncate text-[9px] font-medium text-slate-300">
                                  {st.label}
                                </span>
                              </div>
                              <div className="h-9 rounded-md border border-white/[0.06] bg-white/[0.04] p-1.5">
                                <div className="h-1.5 w-3/4 rounded-sm bg-white/25" />
                                <div className="mt-1.5 h-1.5 w-1/2 rounded-sm bg-white/10" />
                              </div>
                              {idx < 2 && (
                                <div className="h-9 rounded-md border border-white/[0.06] bg-white/[0.04] p-1.5">
                                  <div className="h-1.5 w-2/3 rounded-sm bg-white/25" />
                                  <div className="mt-1.5 h-1.5 w-2/5 rounded-sm bg-white/10" />
                                </div>
                              )}
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Compact template metadata */}
                <dl className="relative mt-4 divide-y divide-white/[0.07] rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 text-[11px]">
                  <div className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="shrink-0 text-slate-400">Stages</dt>
                    <dd className="text-right text-slate-200">
                      {selectedSector.manifest.stages
                        .map((s) => s.label)
                        .join(" · ")}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="shrink-0 text-slate-400">Fields</dt>
                    <dd className="text-right text-slate-200">
                      {selectedSector.manifest.custom_fields
                        .map((f) => f.label)
                        .join(", ")}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="shrink-0 text-slate-400">Standards</dt>
                    <dd className="text-right text-slate-400">
                      {selectedSector.manifest.compliance_tags.join(" · ")}
                    </dd>
                  </div>
                </dl>
              </div>
            </aside>
          </div>
        </main>
      )}

      {step === 2 && (
        /* Step 2: 3-column plan purchase cards */
        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-10 lg:py-14">
          <div className="space-y-8">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="space-y-3">
                {renderStepNav()}

                <div className="space-y-1.5">
                  <h1 className="text-2xl font-medium tracking-tight text-foreground">
                    Choose a plan for {previewName}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {selectedSector.name}
                  </p>
                </div>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStep(1)}
                className="self-start sm:self-auto"
              >
                <ArrowLeft className="size-3.5" />
                Edit workspace
              </Button>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {PLAN_CARDS.map((plan) => {
                const isStarter = !plan.salesOnly;
                const features = plan.features(
                  selectedSector.name,
                  selectedSector.includedScreens
                );

                return (
                  <div
                    key={plan.id}
                    className={cn(
                      "flex flex-col rounded-xl border p-6 transition-colors",
                      isStarter
                        ? "border-foreground/45 bg-card"
                        : "border-border bg-card/60"
                    )}
                  >
                    <div className="space-y-1">
                      <h2 className="text-sm font-medium text-foreground">
                        {plan.name}
                      </h2>
                      <p className="min-h-8 text-xs leading-relaxed text-muted-foreground">
                        {plan.description}
                      </p>
                    </div>

                    <div className="mt-6 flex items-baseline gap-2">
                      <span className="text-3xl font-medium tracking-tight text-foreground tabular-nums">
                        {plan.headline}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {plan.subheadline}
                      </span>
                    </div>

                    <div className="mt-6">
                      {isStarter ? (
                        <Button
                          type="button"
                          className="w-full"
                          onClick={() => setStep(3)}
                        >
                          Get Starter
                          <ArrowRight className="size-3.5" />
                        </Button>
                      ) : (
                        <a
                          href={buildSalesMailto(plan)}
                          className={cn(
                            buttonVariants({ variant: "outline" }),
                            "w-full"
                          )}
                        >
                          <Mail className="size-3.5" />
                          Talk to sales
                        </a>
                      )}
                    </div>

                    <div className="my-6 h-px bg-border/70" />

                    <ul className="flex-1 space-y-3 text-xs text-foreground/90">
                      {features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5">
                          <Check className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                          <span className="leading-snug">{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>

            <p className="text-center text-xs text-muted-foreground">
              Need more than 5 seats later? You can upgrade anytime from Billing
              in workspace settings
            </p>
          </div>
        </main>
      )}

      {step === 3 && (
        /* Step 3: HubSpot-style quick requirements questionnaire */
        <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-6 py-10 lg:py-14">
          <div className="space-y-8">
            <div className="space-y-3">
              {renderStepNav()}
              <div className="space-y-1.5">
                <h1 className="text-2xl font-medium tracking-tight text-foreground">
                  Tell us about your setup
                </h1>
                <p className="text-sm text-muted-foreground">
                  A few quick questions to tailor {previewName} before you open
                  the workspace
                </p>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <div className="space-y-7">
              {/* Role */}
              <div className="space-y-2.5">
                <Label className="text-xs font-medium">What is your role?</Label>
                <div className="flex flex-wrap gap-2">
                  {ROLE_OPTIONS.map((role) => {
                    const selected = userRole === role.id;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => setUserRole(role.id)}
                        className={cn(
                          "rounded-md border px-3 py-1.5 text-xs transition-colors",
                          selected
                            ? "border-foreground bg-foreground font-medium text-background"
                            : "border-border bg-transparent text-foreground hover:border-foreground/30 hover:bg-muted/30"
                        )}
                      >
                        {role.label}
                      </button>
                    );
                  })}
                </div>
                {userRole === "other" && (
                  <div className="mt-1 space-y-2">
                    <Input
                      placeholder="Enter your role (e.g., Clinic Coordinator)"
                      value={customRole}
                      onChange={(e) => setCustomRole(e.target.value)}
                      maxLength={48}
                      className="h-9 max-w-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setAutoCreateRoleScreen((v) => !v)}
                      className={cn(
                        "flex max-w-md items-center gap-2.5 rounded-md border px-3 py-2 text-left text-xs transition-colors",
                        autoCreateRoleScreen
                          ? "border-foreground/50 bg-muted/50 text-foreground"
                          : "border-border/80 bg-transparent text-muted-foreground hover:border-foreground/25"
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-3.5 shrink-0 items-center justify-center rounded border",
                          autoCreateRoleScreen
                            ? "border-foreground bg-foreground text-background"
                            : "border-border"
                        )}
                      >
                        {autoCreateRoleScreen && (
                          <Check className="size-2.5 stroke-[2.5]" />
                        )}
                      </span>
                      <span>
                        Also create a tailored screen for this role
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Team size */}
              <div className="space-y-2.5">
                <Label className="text-xs font-medium">
                  How many people are on your team?
                </Label>
                <div className="flex flex-wrap gap-2">
                  {TEAM_SIZE_OPTIONS.map((size) => {
                    const selected = teamSize === size;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setTeamSize(size)}
                        className={cn(
                          "rounded-md border px-3 py-1.5 text-xs tabular-nums transition-colors",
                          selected
                            ? "border-foreground bg-foreground font-medium text-background"
                            : "border-border bg-transparent text-foreground hover:border-foreground/30 hover:bg-muted/30"
                        )}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
                {(teamSize === "6–15" || teamSize === "15+") && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    <span>
                      Starter includes <strong className="font-medium text-foreground">5 seats</strong>. You can start now and add more seats later, or talk to sales for {teamSize === "6–15" ? "Growth (up to 15 seats)" : "Enterprise (unlimited seats)"}.
                    </span>
                    <a
                      href={buildSalesMailto(
                        teamSize === "6–15" ? PLAN_CARDS[1] : PLAN_CARDS[2]
                      )}
                      className="font-medium text-foreground underline underline-offset-4 hover:opacity-80"
                    >
                      Talk to sales
                    </a>
                  </div>
                )}
              </div>

              {/* Primary goals */}
              <div className="space-y-2.5">
                <Label className="text-xs font-medium">
                  What do you want to set up first?
                </Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {GOAL_OPTIONS.map((goal) => {
                    const checked = goals.includes(goal.id);
                    return (
                      <button
                        key={goal.id}
                        type="button"
                        onClick={() => toggleGoal(goal.id)}
                        className={cn(
                          "flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-xs transition-colors",
                          checked
                            ? "border-foreground/50 bg-muted/60 font-medium text-foreground"
                            : "border-border/80 bg-transparent text-foreground/90 hover:border-foreground/25 hover:bg-muted/25"
                        )}
                      >
                        <span
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                            checked
                              ? "border-foreground bg-foreground text-background"
                              : "border-border"
                          )}
                        >
                          {checked && (
                            <Check className="size-2.5 stroke-[2.5]" />
                          )}
                        </span>
                        <span>{goal.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Existing data source */}
              <div className="space-y-2.5">
                <Label className="text-xs font-medium">
                  Where are your current records?
                </Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {DATA_SOURCE_OPTIONS.map((opt) => {
                    const selected = dataSource === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDataSource(opt.id)}
                        className={cn(
                          "flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                          selected
                            ? "border-foreground/50 bg-muted/60"
                            : "border-border/80 bg-transparent hover:border-foreground/25 hover:bg-muted/25"
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                            selected
                              ? "border-foreground bg-foreground text-background"
                              : "border-border"
                          )}
                        >
                          {selected && (
                            <Check className="size-2.5 stroke-[2.5]" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p
                            className={cn(
                              "text-xs",
                              selected
                                ? "font-medium text-foreground"
                                : "text-foreground/90"
                            )}
                          >
                            {opt.label}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {opt.hint}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {dataSource === "crm" && (
                  <div className="space-y-2.5 rounded-xl border border-primary/35 bg-accent/40 p-3.5">
                    <Label className="text-xs font-medium text-foreground">
                      Which CRM are you moving from?
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { id: "zoho", label: "Zoho CRM" },
                        { id: "salesforce", label: "Salesforce" },
                        { id: "pipedrive", label: "Pipedrive" },
                        { id: "airtable", label: "Airtable" },
                        { id: "csv", label: "Other CRM (CSV)" },
                      ].map((crm) => {
                        const active = sourceCrm === crm.id;
                        return (
                          <button
                            key={crm.id}
                            type="button"
                            onClick={() => setSourceCrm(crm.id)}
                            className={cn(
                              "rounded-md border px-3 py-1.5 text-xs transition-colors",
                              active
                                ? "border-primary bg-primary font-semibold text-primary-foreground"
                                : "border-border bg-background/60 text-foreground hover:border-primary/50"
                            )}
                          >
                            {crm.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Clicking{" "}
                      <strong className="font-medium text-foreground">
                        Continue to migration
                      </strong>{" "}
                      will open the importer directly so you can connect or upload your records.
                    </p>
                  </div>
                )}
                {dataSource === "spreadsheet" && (
                  <div className="rounded-xl border border-primary/35 bg-accent/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                    Clicking{" "}
                    <strong className="font-medium text-foreground">
                      Continue to import
                    </strong>{" "}
                    will open the CSV / Excel importer right after your workspace is created.
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setStep(2)}
                disabled={submitting}
              >
                <ArrowLeft className="size-3.5" />
                Back
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={submitting}
                  onClick={() => finishOnboarding({ skipped: true })}
                >
                  Skip for now
                </Button>
                <Button
                  type="button"
                  disabled={submitting}
                  onClick={() => finishOnboarding({ skipped: false })}
                  className="bg-primary font-semibold text-primary-foreground hover:bg-primary/90"
                >
                  {submitting && <Loader2 className="size-3.5 animate-spin" />}
                  {dataSource === "crm"
                    ? "Continue to migration"
                    : dataSource === "spreadsheet"
                      ? "Continue to import"
                      : "Enter workspace"}
                  <ArrowRight className="size-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
