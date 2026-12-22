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
  Kanban,
  LayoutDashboard,
  Loader2,
  Mail,
  Puzzle,
  Settings,
} from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import {
  ApiError,
  createCustomRole,
  createLead,
  onboardWorkspace,
  putUserView,
  toggleMarketplaceModule,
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

const SECTOR_PLACEHOLDERS: Record<SectorSlug, { name: string; slug: string }> = {
  healthcare: { name: "Jumeirah Care Clinic", slug: "jumeirah-care-clinic" },
  logistics: { name: "Gulfline Freight LLC", slug: "gulfline-freight" },
  oil_gas: { name: "Al Dhafra Energy Services", slug: "al-dhafra-energy" },
  real_estate: { name: "Marina View Properties", slug: "marina-view-properties" },
  education: { name: "Horizon Training Institute", slug: "horizon-training" },
  ecommerce: { name: "Desert Rose Retail", slug: "desert-rose-retail" },
  saas_agency: { name: "Northstar Digital", slug: "northstar-digital" },
  hospitality: { name: "Creekside Travel & Events", slug: "creekside-travel" },
  auto_field_services: { name: "Al Quoz Technical Services", slug: "al-quoz-technical" },
  finance_legal: { name: "Crescent Advisory Group", slug: "crescent-advisory" },
};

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
    hint: "Moving over from HubSpot, Zoho, or similar",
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

  // Step 3 (HubSpot-style quick setup)
  const [userRole, setUserRole] = React.useState<string>("owner");
  const [customRole, setCustomRole] = React.useState<string>("");
  const [autoCreateRoleScreen, setAutoCreateRoleScreen] = React.useState(true);
  const [teamSize, setTeamSize] = React.useState<string>("2–5");
  const [goals, setGoals] = React.useState<string[]>(["pipeline", "tasks"]);
  const [dataSource, setDataSource] = React.useState<string>("sample");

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
      router.replace("/dashboard");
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
  const placeholder = SECTOR_PLACEHOLDERS[selectedSector.slug];
  const previewName = companyName.trim() || placeholder.name;
  const previewSlug = slug.trim().toLowerCase() || placeholder.slug;

  function buildSalesMailto(plan: PlanCardDef): string {
    return `mailto:sales@moduiq.app?subject=${encodeURIComponent(
      `ModuIQ ${plan.name} plan inquiry (${previewName})`
    )}&body=${encodeURIComponent(
      `Company: ${previewName}\nWorkspace URL: moduiq.app/${previewSlug}\nBusiness model: ${selectedSector.name}\nRequested plan: ${plan.name} (${plan.subheadline})\n`
    )}`;
  }

  function renderStepNav() {
    return (
      <nav aria-label="Setup steps" className="flex items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => setStep(1)}
          disabled={submitting}
          className={cn(
            "transition-colors",
            step === 1
              ? "font-medium text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          1. Workspace
        </button>
        <span className="text-border">/</span>
        <button
          type="button"
          onClick={() => {
            if (step > 2) setStep(2);
          }}
          disabled={submitting || step === 1}
          className={cn(
            "transition-colors",
            step === 2
              ? "font-medium text-foreground"
              : step > 2
              ? "text-muted-foreground hover:text-foreground"
              : "text-muted-foreground"
          )}
        >
          2. Plan
        </button>
        <span className="text-border">/</span>
        <span
          className={cn(
            step === 3 ? "font-medium text-foreground" : "text-muted-foreground"
          )}
        >
          3. Setup
        </span>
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
        /* Step 1: Asymmetric split layout (form left, live workspace preview right) */
        <main className="mx-auto flex w-full max-w-6xl flex-1 items-start px-6 py-10 lg:items-center lg:py-12">
          <div className="grid w-full grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-12">
            <form onSubmit={handleContinueToPlan} className="space-y-8">
              {renderStepNav()}

              <div className="space-y-2">
                <h1 className="text-2xl font-medium tracking-tight text-foreground">
                  Set up your workspace
                </h1>
                <p className="max-w-lg text-sm text-muted-foreground">
                  Pick the business model closest to your team. Stages, fields,
                  and included screens are ready as soon as you enter
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  {error}
                </div>
              )}

              {/* Company details */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="company-name"
                    className="text-xs font-medium"
                  >
                    Company name
                  </Label>
                  <Input
                    id="company-name"
                    placeholder={placeholder.name}
                    value={companyName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    minLength={2}
                    maxLength={120}
                    required
                    className="h-9"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label
                    htmlFor="workspace-slug"
                    className="text-xs font-medium"
                  >
                    Workspace URL
                  </Label>
                  <div className="flex h-9 items-center rounded-md border border-input bg-background focus-within:ring-1 focus-within:ring-ring">
                    <span className="border-r border-border px-2.5 font-mono text-[11px] text-muted-foreground">
                      moduiq.app/
                    </span>
                    <input
                      id="workspace-slug"
                      placeholder={placeholder.slug}
                      value={slug}
                      onChange={(e) => {
                        setSlugEdited(true);
                        setSlug(e.target.value.toLowerCase());
                      }}
                      pattern="[a-z0-9][a-z0-9\-]{1,61}[a-z0-9]"
                      minLength={3}
                      maxLength={63}
                      required
                      className="h-full w-full min-w-0 bg-transparent px-2.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/70"
                    />
                  </div>
                </div>
              </div>

              {/* 10 monochrome business model rows */}
              <div className="space-y-3">
                <div className="flex items-baseline justify-between">
                  <Label className="text-xs font-medium">Business model</Label>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {DUBAI_SECTORS.length} options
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
                          "group flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                          selected
                            ? "border-foreground/50 bg-muted/60"
                            : "border-border/80 bg-transparent hover:border-foreground/25 hover:bg-muted/25"
                        )}
                      >
                        <Icon
                          className={cn(
                            "size-4 shrink-0 stroke-[1.5]",
                            selected
                              ? "text-foreground"
                              : "text-muted-foreground group-hover:text-foreground/80"
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <p
                            className={cn(
                              "truncate text-xs",
                              selected
                                ? "font-medium text-foreground"
                                : "font-normal text-foreground/90"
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
                              ? "border-foreground bg-foreground text-background"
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
                <Button type="submit">
                  Next
                  <ArrowRight className="size-3.5" />
                </Button>
              </div>
            </form>

            {/* Right: miniature live ModuIQ app preview */}
            <aside className="space-y-4 lg:sticky lg:top-10">
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="flex h-9 items-center justify-between border-b border-border/70 bg-muted/30 px-3">
                  <div className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-border" />
                    <span className="size-2 rounded-full bg-border" />
                    <span className="size-2 rounded-full bg-border" />
                  </div>
                  <span className="max-w-[210px] truncate font-mono text-[10px] text-muted-foreground">
                    moduiq.app/{previewSlug}
                  </span>
                  <span className="w-8" />
                </div>

                <div className="grid min-h-[268px] grid-cols-[136px_minmax(0,1fr)]">
                  <div className="flex flex-col border-r border-border/60 bg-muted/15 p-2.5">
                    <div className="mb-3 flex items-center gap-1.5 px-1.5">
                      <span className="flex size-5 shrink-0 items-center justify-center rounded bg-foreground text-[9px] font-medium text-background">
                        {previewName.charAt(0).toUpperCase()}
                      </span>
                      <span className="truncate text-[11px] font-medium text-foreground">
                        {previewName}
                      </span>
                    </div>

                    <div className="space-y-0.5 text-[10px] text-muted-foreground">
                      <div className="flex items-center gap-1.5 rounded px-1.5 py-1">
                        <LayoutDashboard className="size-3 shrink-0" />
                        <span className="truncate">Dashboard</span>
                      </div>
                      <div className="flex items-center gap-1.5 rounded bg-muted px-1.5 py-1 font-medium text-foreground">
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
                      <p className="px-1.5 pb-1 text-[9px] text-muted-foreground/70">
                        Included screens
                      </p>
                      {selectedSector.includedScreens.map((screen) => (
                        <div
                          key={screen}
                          className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-foreground/90"
                        >
                          <span className="size-1.5 shrink-0 rounded-full bg-foreground/60" />
                          <span className="truncate">{screen}</span>
                        </div>
                      ))}
                    </div>

                    <div className="mt-auto pt-3">
                      <div className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-muted-foreground">
                        <Settings className="size-3 shrink-0" />
                        <span>Settings</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col p-3">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <p className="truncate text-[11px] font-medium text-foreground">
                        {selectedSector.manifest.pipeline_label}
                      </p>
                      <span className="shrink-0 font-mono text-[9px] text-muted-foreground tabular-nums">
                        {selectedSector.manifest.stages.length} stages
                      </span>
                    </div>

                    <div className="grid flex-1 grid-cols-3 gap-2">
                      {selectedSector.manifest.stages
                        .slice(0, 3)
                        .map((st, idx) => (
                          <div
                            key={st.key}
                            className="flex flex-col gap-1.5 rounded-md bg-muted/25 p-1.5"
                          >
                            <div className="flex items-center gap-1">
                              <span
                                className={cn(
                                  "size-1.5 shrink-0 rounded-full",
                                  st.dot
                                )}
                              />
                              <span className="truncate text-[9px] font-medium text-foreground/85">
                                {st.label}
                              </span>
                            </div>
                            <div className="h-9 rounded border border-border/60 bg-background p-1.5">
                              <div className="h-1.5 w-3/4 rounded-sm bg-foreground/15" />
                              <div className="mt-1.5 h-1.5 w-1/2 rounded-sm bg-muted-foreground/20" />
                            </div>
                            {idx < 2 && (
                              <div className="h-9 rounded border border-border/60 bg-background p-1.5">
                                <div className="h-1.5 w-2/3 rounded-sm bg-foreground/15" />
                                <div className="mt-1.5 h-1.5 w-2/5 rounded-sm bg-muted-foreground/20" />
                              </div>
                            )}
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              </div>

              <dl className="divide-y divide-border/60 border-t border-b border-border/60 text-xs">
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="shrink-0 text-muted-foreground">
                    Pipeline stages
                  </dt>
                  <dd className="text-right text-[11px] text-foreground/90">
                    {selectedSector.manifest.stages
                      .map((s) => s.label)
                      .join(" · ")}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="shrink-0 text-muted-foreground">
                    Custom fields
                  </dt>
                  <dd className="text-right text-[11px] text-foreground/90">
                    {selectedSector.manifest.custom_fields
                      .map((f) => f.label)
                      .join(", ")}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="shrink-0 text-muted-foreground">
                    Built-in screens
                  </dt>
                  <dd className="text-right text-[11px] font-medium text-foreground">
                    {selectedSector.includedScreens.join(", ")}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="shrink-0 text-muted-foreground">Standards</dt>
                  <dd className="text-right text-[11px] text-muted-foreground">
                    {selectedSector.manifest.compliance_tags.join(" · ")}
                  </dd>
                </div>
              </dl>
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
                >
                  {submitting && <Loader2 className="size-3.5 animate-spin" />}
                  Enter workspace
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
