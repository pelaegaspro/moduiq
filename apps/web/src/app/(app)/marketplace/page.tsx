"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  ExternalLink,
  FileSignature,
  FolderLock,
  Gift,
  GraduationCap,
  Library,
  LifeBuoy,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  PhoneCall,
  PhoneMissed,
  Plus,
  Puzzle,
  Receipt,
  ScanLine,
  Search,
  Send,
  ShieldCheck,
  ShoppingBag,
  Star,
  TrendingUp,
  Truck,
  Workflow,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { ModuleIcon } from "@/components/dynamic/widget-registry";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { ME_QUERY_KEY, useMe } from "@/hooks/use-me";
import {
  fetchActiveManifests,
  listMarketplace,
  publishManifest,
  toggleMarketplaceModule,
  type MarketplaceModuleDto,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";
import { resolveSectorManifest } from "@/lib/sector-blueprints";
import {
  TEMPLATE_CATALOG,
  TEMPLATE_CATEGORIES,
  buildTenantTemplateSlug,
  toDynamicManifest,
  type CatalogTemplate,
  type TemplateCategory,
} from "@/lib/template-catalog";

/** Built-in sector screens are auto-installed on onboarding and never shown as Marketplace clutter. */
const PREDEFINED_BUILTIN_SLUGS = new Set([
  "cod_ndr_tracker",
  "retainer_renewals",
  "guest_bookings",
  "amc_job_cards",
  "kyc_compliance",
]);

/** Sectors each optional add-on is recommended for (unknown/private add-ons always show). */
const ALL_SECTORS = [
  "healthcare",
  "oil_gas",
  "logistics",
  "fleet",
  "real_estate",
  "education",
  "ecommerce",
  "saas_agency",
  "hospitality",
  "auto_field_services",
  "finance_legal",
];

const ADDON_RECOMMENDED_SECTORS: Record<string, string[]> = {
  whatsapp_ai: [
    "logistics",
    "fleet",
    "real_estate",
    "education",
    "ecommerce",
    "saas_agency",
    "hospitality",
    "auto_field_services",
  ],
  vat_invoicing: ALL_SECTORS,
  n8n_automations: ALL_SECTORS,
  risk_register: ALL_SECTORS,
  google_reviews: [
    "healthcare",
    "ecommerce",
    "hospitality",
    "auto_field_services",
    "real_estate",
    "education",
  ],
  booking_calendar: [
    "healthcare",
    "real_estate",
    "hospitality",
    "auto_field_services",
    "education",
    "finance_legal",
  ],
  referral_rewards: [
    "healthcare",
    "ecommerce",
    "real_estate",
    "education",
    "hospitality",
    "saas_agency",
  ],
  sales_commissions: ALL_SECTORS,
  sla_helpdesk: ALL_SECTORS,
  sop_approvals: ALL_SECTORS,
  document_vault: [
    "healthcare",
    "real_estate",
    "finance_legal",
    "oil_gas",
    "logistics",
    "fleet",
    "education",
  ],
  payment_links: ALL_SECTORS,
  accounting_sync: ALL_SECTORS,
  uae_einvoicing: ALL_SECTORS,
  portal_lead_sync: ["real_estate", "auto_field_services", "finance_legal"],
  ecommerce_sync: ["ecommerce", "logistics"],
  esign_contracts: [
    "real_estate",
    "saas_agency",
    "finance_legal",
    "oil_gas",
    "logistics",
    "auto_field_services",
  ],
  waba_campaigns: ALL_SECTORS,
  missed_call_textback: [
    "healthcare",
    "real_estate",
    "auto_field_services",
    "hospitality",
    "education",
  ],
  cloud_telephony: ALL_SECTORS,
  email_campaigns: ALL_SECTORS,
  ai_knowledge_base: ALL_SECTORS,
  data_sync_hub: ALL_SECTORS,
  emirates_id_ocr: ALL_SECTORS,
};

/** Add-ons with a clear single brand get the real brand logo. */
const ADDON_BRAND_LOGOS: Record<string, string> = {
  google_reviews: "google",
  whatsapp_ai: "whatsapp",
  waba_campaigns: "whatsapp",
  n8n_automations: "n8n",
  payment_links: "stripe",
  accounting_sync: "quickbooks",
  ecommerce_sync: "shopify",
  esign_contracts: "docusign",
  email_campaigns: "resend",
};

function getModuleIcon(slug: string) {
  switch (slug) {
    case "fleet":
      return Truck;
    case "education":
      return GraduationCap;
    case "whatsapp_ai":
      return MessageSquare;
    case "vat_invoicing":
      return Receipt;
    case "n8n_automations":
      return Workflow;
    case "google_reviews":
      return Star;
    case "booking_calendar":
      return CalendarCheck;
    case "referral_rewards":
      return Gift;
    case "sales_commissions":
      return TrendingUp;
    case "sla_helpdesk":
      return LifeBuoy;
    case "sop_approvals":
      return ClipboardCheck;
    case "document_vault":
      return FolderLock;
    case "payment_links":
      return CreditCard;
    case "accounting_sync":
      return BookOpen;
    case "uae_einvoicing":
      return ShieldCheck;
    case "portal_lead_sync":
      return Building2;
    case "ecommerce_sync":
      return ShoppingBag;
    case "esign_contracts":
      return FileSignature;
    case "waba_campaigns":
      return Send;
    case "missed_call_textback":
      return PhoneMissed;
    case "cloud_telephony":
      return PhoneCall;
    case "email_campaigns":
      return Mail;
    case "ai_knowledge_base":
      return Library;
    case "data_sync_hub":
      return BarChart3;
    case "emirates_id_ocr":
      return ScanLine;
    default:
      return Puzzle;
  }
}

export default function MarketplacePage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const manifest = resolveSectorManifest(me);
  const sectorSlug = (me?.blueprint?.slug ?? "logistics").toLowerCase();

  const [tab, setTab] = React.useState<"addons" | "templates">("addons");
  const [scope, setScope] = React.useState<"recommended" | "all">("recommended");
  const [priceFilter, setPriceFilter] = React.useState<"all" | "free" | "paid">("all");
  const [addonSearch, setAddonSearch] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [categoryFilter, setCategoryFilter] = React.useState<
    "recommended" | "all" | TemplateCategory
  >("all");
  const [notice, setNotice] = React.useState<{
    tone: "error" | "ok";
    text: string;
    openHref?: string;
    openLabel?: string;
  } | null>(null);

  const canManage = Boolean(me?.permissions.includes("modules:manage"));

  const marketplaceQuery = useQuery({
    queryKey: ["marketplace"],
    queryFn: listMarketplace,
  });

  const activeManifestsQuery = useQuery({
    queryKey: ["active-manifests"],
    queryFn: fetchActiveManifests,
  });
  const activeV2Slugs = React.useMemo(
    () => new Set((activeManifestsQuery.data ?? []).map((m) => m.slug)),
    [activeManifestsQuery.data]
  );

  const toggleMutation = useMutation({
    mutationFn: ({ slug, enable }: { slug: string; enable: boolean }) =>
      toggleMarketplaceModule(slug, enable),
    onSuccess: (res) => {
      setNotice({
        tone: "ok",
        text: `Module "${res.slug}" is now ${res.status}.`,
        openHref: res.status === "active" ? `/modules/${res.slug}` : undefined,
        openLabel: res.status === "active" ? "Open module" : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ["marketplace"] });
      void queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const installTemplateMutation = useMutation({
    mutationFn: async (template: CatalogTemplate) => {
      const slug = buildTenantTemplateSlug(me?.tenant.id, template.slug);
      const doc = toDynamicManifest(template, slug);
      const res = await publishManifest({
        module_slug: slug,
        display_name: template.title,
        description: template.description,
        version: "1.0.0",
        manifest: doc,
      });
      return { res, template };
    },
    onSuccess: ({ res, template }) => {
      setNotice({
        tone: "ok",
        text: `"${template.title}" is now installed in your sidebar.`,
        openHref: `/modules/${res.slug}`,
        openLabel: `Open ${template.title}`,
      });
      void queryClient.invalidateQueries({ queryKey: ["active-manifests"] });
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const visibleModules = React.useMemo(() => {
    const all = marketplaceQuery.data?.modules ?? [];
    const q = addonSearch.trim().toLowerCase();
    return all.filter((mod) => {
      if (mod.module_type === "blueprint" && !mod.is_primary_blueprint) {
        return false;
      }
      if (PREDEFINED_BUILTIN_SLUGS.has(mod.slug.toLowerCase())) {
        return false;
      }
      if (priceFilter === "free" && mod.is_paid) return false;
      if (priceFilter === "paid" && !mod.is_paid) return false;
      if (
        scope !== "all" &&
        !mod.is_primary_blueprint &&
        mod.install_status !== "active"
      ) {
        const allowed = ADDON_RECOMMENDED_SECTORS[mod.slug.toLowerCase()];
        if (allowed && !allowed.includes(sectorSlug)) return false;
      }
      if (!q) return true;
      return (
        mod.display_name.toLowerCase().includes(q) ||
        mod.description.toLowerCase().includes(q) ||
        mod.slug.toLowerCase().includes(q)
      );
    });
  }, [marketplaceQuery.data?.modules, scope, priceFilter, addonSearch, sectorSlug]);

  const filteredTemplates = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return TEMPLATE_CATALOG.filter((item) => {
      if (categoryFilter === "recommended") {
        if (!item.sectors.includes(sectorSlug)) return false;
      } else if (categoryFilter !== "all" && item.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, search, sectorSlug]);

  function renderBadge(mod: MarketplaceModuleDto) {
    if (mod.install_status === "active") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-3.5" />
          Installed
        </span>
      );
    }
    if (!mod.can_enable_on_plan) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <Lock className="size-3" />
          Upgrade required
        </span>
      );
    }
    return (
      <span className="text-xs font-normal text-muted-foreground">
        Available
      </span>
    );
  }

  const allModules = marketplaceQuery.data?.modules ?? [];
  const enabledCount = allModules.filter((m) => m.install_status === "active").length;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-card">
        <div className="flex flex-col justify-between gap-4 p-5 lg:flex-row lg:items-center">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Marketplace</h2>
            <p className="text-xs text-muted-foreground">
              Apps, add-ons, and {TEMPLATE_CATALOG.length} screen templates tailored for {manifest.sector_label}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-background p-1 text-xs">
              <button
                type="button"
                onClick={() => setTab("addons")}
                className={`rounded-md px-3 py-1 font-medium transition-colors ${
                  tab === "addons"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Add-ons
              </button>
              <button
                type="button"
                onClick={() => setTab("templates")}
                className={`rounded-md px-3 py-1 font-medium tabular-nums transition-colors ${
                  tab === "templates"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Templates ({TEMPLATE_CATALOG.length})
              </button>
            </div>
            {canManage && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 rounded-lg text-xs"
                nativeButton={false}
                render={<Link href="/studio" />}
              >
                <Plus className="size-3.5" />
                New custom screen
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 divide-y divide-border/70 border-t border-border/70 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Installed add-ons</p>
            <p className="mt-1 text-xl font-semibold tracking-tight text-emerald-600 tabular-nums dark:text-emerald-400">
              {enabledCount}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Available add-ons</p>
            <p className="mt-1 text-xl font-semibold tracking-tight tabular-nums">
              {visibleModules.length}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Templates</p>
            <p className="mt-1 text-xl font-semibold tracking-tight tabular-nums">
              {TEMPLATE_CATALOG.length}
            </p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Plan tier</p>
            <p className="mt-1 text-xl font-semibold tracking-tight capitalize">
              {marketplaceQuery.data?.plan_code ?? "—"}
            </p>
          </div>
        </div>
      </section>

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              : "flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          <span>{notice.text}</span>
          {notice.tone === "ok" && notice.openHref && (
            <Link
              href={notice.openHref}
              className="font-medium underline underline-offset-4 hover:opacity-80"
            >
              {notice.openLabel ?? "Open"}
            </Link>
          )}
        </div>
      )}

      {tab === "addons" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setScope("recommended")}
                  className={`rounded-md px-3 py-1 font-medium transition-colors ${
                    scope === "recommended"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  For {manifest.sector_label}
                </button>
                <button
                  type="button"
                  onClick={() => setScope("all")}
                  className={`rounded-md px-3 py-1 font-medium transition-colors ${
                    scope === "all"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All add-ons
                </button>
              </div>
              <div className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1 text-xs">
                {(
                  [
                    ["all", "All"],
                    ["free", "Included"],
                    ["paid", "Paid"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPriceFilter(val)}
                    className={`rounded-md px-3 py-1 font-medium transition-colors ${
                      priceFilter === val
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                placeholder="Search add-ons…"
                value={addonSearch}
                onChange={(e) => setAddonSearch(e.target.value)}
                className="h-9 w-56 rounded-lg pl-8 text-xs sm:w-64"
              />
            </div>
          </div>

          {marketplaceQuery.isLoading ? (
            <div className="flex items-center justify-center rounded-xl border border-border bg-card py-16 text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              Loading marketplace catalog…
            </div>
          ) : marketplaceQuery.isError ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
              Failed to load marketplace: {marketplaceQuery.error.message}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visibleModules.map((mod) => {
                const Icon = getModuleIcon(mod.slug);
                const isActive = mod.install_status === "active";
                const busy =
                  toggleMutation.isPending &&
                  toggleMutation.variables?.slug === mod.slug;

                return (
                  <Card key={mod.id} className="flex flex-col rounded-xl border-border">
                    <CardHeader className="space-y-3 pb-3">
                      <div className="flex items-start justify-between gap-2">
                        {ADDON_BRAND_LOGOS[mod.slug] ? (
                          <BrandLogo
                            name={ADDON_BRAND_LOGOS[mod.slug]}
                            className="size-10"
                          />
                        ) : (
                          <span className="inline-flex size-10 items-center justify-center rounded-lg border border-border bg-muted/50">
                            <Icon className="size-4.5 text-foreground" />
                          </span>
                        )}
                        {renderBadge(mod)}
                      </div>
                      <div className="space-y-1">
                        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                          {mod.display_name}
                        </CardTitle>
                        <CardDescription className="text-xs leading-relaxed">
                          {mod.description}
                        </CardDescription>
                      </div>
                    </CardHeader>

                    <CardContent className="mt-auto flex items-center justify-between pt-0 pb-3 text-[11px] text-muted-foreground tabular-nums">
                      <span className="text-muted-foreground">
                        v{mod.latest_version ?? "1.0.0"}
                      </span>
                      <span className="font-medium text-foreground">
                        {mod.is_paid
                          ? `${formatAed(mod.monthly_price_amount)}/mo`
                          : "Included"}
                      </span>
                    </CardContent>

                    <Separator />
                    <CardFooter className="flex items-center justify-between py-3">
                      <span className="text-[11px] capitalize text-muted-foreground">
                        {mod.is_primary_blueprint
                          ? "Primary blueprint"
                          : mod.module_type}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {isActive && activeV2Slugs.has(mod.slug) && (
                          <Button
                            variant="ghost"
                            size="xs"
                            nativeButton={false}
                            render={<Link href={`/modules/${mod.slug}`} />}
                          >
                            Open
                            <ExternalLink className="size-3" />
                          </Button>
                        )}
                        {isActive && mod.is_primary_blueprint ? (
                          <Button variant="outline" size="xs" disabled>
                            Active (Locked)
                          </Button>
                        ) : !isActive && !mod.can_enable_on_plan ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={busy || !canManage}
                            onClick={() =>
                              toggleMutation.mutate({
                                slug: mod.slug,
                                enable: true,
                              })
                            }
                          >
                            Upgrade Plan
                          </Button>
                        ) : (
                          <Button
                            variant={isActive ? "outline" : "default"}
                            size="xs"
                            disabled={busy || !canManage}
                            onClick={() =>
                              toggleMutation.mutate({
                                slug: mod.slug,
                                enable: !isActive,
                              })
                            }
                          >
                            {busy && <Loader2 className="size-3 animate-spin" />}
                            {isActive ? "Disable" : "Install"}
                          </Button>
                        )}
                      </div>
                    </CardFooter>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Searchable 109-Template Library */
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${TEMPLATE_CATALOG.length} templates…`}
                className="h-8 pl-8 text-xs"
              />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">
              Showing {filteredTemplates.length} of {TEMPLATE_CATALOG.length}{" "}
              templates
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "recommended", label: `For ${manifest.sector_label}` },
                ...TEMPLATE_CATEGORIES.map((c) => ({ id: c, label: c })),
              ] as Array<{
                id: "recommended" | "all" | TemplateCategory;
                label: string;
              }>
            ).map((pill) => {
              const active = categoryFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCategoryFilter(pill.id)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] transition-colors ${
                    active
                      ? "border-foreground bg-foreground font-medium text-background"
                      : "border-border bg-transparent text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          {filteredTemplates.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-14 text-center text-xs text-muted-foreground">
              No templates match &ldquo;{search}&rdquo;. Try another keyword or
              switch category.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredTemplates.map((tpl) => {
                const scopedSlug = buildTenantTemplateSlug(
                  me?.tenant.id,
                  tpl.slug
                );
                const installed = activeV2Slugs.has(scopedSlug);
                const busy =
                  installTemplateMutation.isPending &&
                  installTemplateMutation.variables?.slug === tpl.slug;

                return (
                  <Card key={tpl.slug} className="flex flex-col">
                    <CardHeader className="space-y-3 pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="inline-flex size-9 items-center justify-center rounded-md border border-border bg-muted/40">
                          <ModuleIcon
                            name={tpl.icon}
                            className="size-4 text-foreground"
                          />
                        </span>
                        {installed ? (
                          <Badge className="gap-1 bg-emerald-600 text-[10px] font-medium text-white hover:bg-emerald-600">
                            <CheckCircle2 className="size-3" />
                            Installed
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[10px] font-normal"
                          >
                            {tpl.category}
                          </Badge>
                        )}
                      </div>
                      <div className="space-y-1">
                        <CardTitle className="text-sm font-medium">
                          {tpl.title}
                        </CardTitle>
                        <CardDescription className="text-xs leading-relaxed">
                          {tpl.description}
                        </CardDescription>
                      </div>
                    </CardHeader>

                    <CardContent className="mt-auto flex items-center justify-between pt-0 pb-3 text-[11px] text-muted-foreground tabular-nums">
                      <span>{tpl.statuses.length} stages</span>
                      <span>{tpl.fields.length} fields</span>
                    </CardContent>

                    <Separator />
                    <CardFooter className="flex items-center justify-between py-3">
                      <span className="text-[11px] text-muted-foreground">
                        Included
                      </span>
                      {installed ? (
                        <Button
                          variant="outline"
                          size="xs"
                          nativeButton={false}
                          render={<Link href={`/modules/${scopedSlug}`} />}
                        >
                          Open
                          <ExternalLink className="size-3" />
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          disabled={busy || !canManage}
                          onClick={() => installTemplateMutation.mutate(tpl)}
                        >
                          {busy && <Loader2 className="size-3 animate-spin" />}
                          Install
                        </Button>
                      )}
                    </CardFooter>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
