"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Loader2,
  Play,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  createLead,
  fetchAndMigrateFromCrm,
  type DirectCrmMigrateResponse,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";
import { cn } from "@/lib/utils";

type ProviderId = "hubspot" | "pipedrive" | "zoho" | "salesforce" | "airtable";

const PROVIDERS: Array<{
  id: ProviderId;
  label: string;
  scopeLabel?: string;
  scopePlaceholder?: string;
  tokenHint: string;
}> = [
  {
    id: "hubspot",
    label: "HubSpot",
    tokenHint: "Private App access token (crm.objects.contacts.read, deals.read)",
  },
  {
    id: "pipedrive",
    label: "Pipedrive",
    tokenHint: "Personal API token from Settings → Personal preferences → API",
  },
  {
    id: "zoho",
    label: "Zoho CRM",
    scopeLabel: "Region",
    scopePlaceholder: "in, ae, com, or eu",
    tokenHint: "OAuth access token with ZohoCRM.modules.READ",
  },
  {
    id: "salesforce",
    label: "Salesforce",
    scopeLabel: "Instance domain",
    scopePlaceholder: "yourorg.my.salesforce.com",
    tokenHint: "OAuth access token with API read scope",
  },
  {
    id: "airtable",
    label: "Airtable",
    scopeLabel: "Base / Table",
    scopePlaceholder: "appXXXX/Leads",
    tokenHint: "Personal access token with data.records:read",
  },
];

interface ParsedCsvRow {
  full_name: string;
  email?: string;
  phone?: string;
  company_name?: string;
  estimated_value_aed?: number;
}

function parseSimpleCsv(text: string): ParsedCsvRow[] {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i] ?? "";
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitRow(lines[0] ?? "").map((h) => h.toLowerCase().trim());
  const findIdx = (patterns: string[]) =>
    headers.findIndex((h) => patterns.some((p) => h.includes(p)));
  const nameIdx = findIdx(["full_name", "full name", "name", "contact"]);
  const firstIdx = findIdx(["first_name", "first name"]);
  const lastIdx = findIdx(["last_name", "last name"]);
  const emailIdx = findIdx(["email", "e-mail"]);
  const phoneIdx = findIdx(["phone", "mobile", "whatsapp", "tel"]);
  const companyIdx = findIdx(["company", "organization", "org", "account"]);
  const valueIdx = findIdx(["value", "amount", "deal", "revenue", "price"]);

  const rows: ParsedCsvRow[] = [];
  for (let i = 1; i < lines.length && rows.length < 500; i += 1) {
    const cols = splitRow(lines[i] ?? "");
    const rawName =
      nameIdx >= 0
        ? (cols[nameIdx] ?? "").trim()
        : `${firstIdx >= 0 ? (cols[firstIdx] ?? "").trim() : ""} ${lastIdx >= 0 ? (cols[lastIdx] ?? "").trim() : ""}`.trim();
    const email = emailIdx >= 0 ? (cols[emailIdx] ?? "").trim() : "";
    const phone = phoneIdx >= 0 ? (cols[phoneIdx] ?? "").trim() : "";
    const company = companyIdx >= 0 ? (cols[companyIdx] ?? "").trim() : "";
    const rawVal = valueIdx >= 0 ? (cols[valueIdx] ?? "").replace(/[^0-9.]/g, "") : "";
    const val = rawVal ? Number(rawVal) : 0;
    const fullName = rawName || email || phone;
    if (!fullName) continue;
    rows.push({
      full_name: fullName,
      email: email || undefined,
      phone: phone || undefined,
      company_name: company || undefined,
      estimated_value_aed: Number.isFinite(val) && val > 0 ? val : undefined,
    });
  }
  return rows;
}

const VALID_PROVIDER_IDS: ProviderId[] = [
  "hubspot",
  "pipedrive",
  "zoho",
  "salesforce",
  "airtable",
];

function MigrateCrmContent() {
  const searchParams = useSearchParams();
  const sourceParam = (searchParams.get("source") ?? "").trim().toLowerCase();
  const initialMode: "api" | "csv" = sourceParam === "csv" ? "csv" : "api";
  const initialProvider: ProviderId = VALID_PROVIDER_IDS.includes(
    sourceParam as ProviderId
  )
    ? (sourceParam as ProviderId)
    : "zoho";

  const [mode, setMode] = React.useState<"api" | "csv">(initialMode);
  const [provider, setProvider] = React.useState<ProviderId>(initialProvider);
  const [apiToken, setApiToken] = React.useState("");
  const [targetScope, setTargetScope] = React.useState("");
  const [entityMode, setEntityMode] = React.useState<"contacts" | "deals" | "both">("both");
  const [duplicateMode, setDuplicateMode] = React.useState<"update" | "skip">("update");
  const [maxRecords, setMaxRecords] = React.useState(250);
  const [result, setResult] = React.useState<DirectCrmMigrateResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // CSV direct import state
  const [csvFileName, setCsvFileName] = React.useState<string | null>(null);
  const [csvRows, setCsvRows] = React.useState<ParsedCsvRow[]>([]);
  const [csvImporting, setCsvImporting] = React.useState(false);
  const [csvDone, setCsvDone] = React.useState<{ created: number; failed: number } | null>(null);

  React.useEffect(() => {
    if (sourceParam === "csv") {
      setMode("csv");
    } else if (VALID_PROVIDER_IDS.includes(sourceParam as ProviderId)) {
      setMode("api");
      setProvider(sourceParam as ProviderId);
    }
  }, [sourceParam]);

  async function handleCsvFile(file: File | null) {
    setError(null);
    setCsvDone(null);
    if (!file) {
      setCsvFileName(null);
      setCsvRows([]);
      return;
    }
    const text = await file.text();
    const parsed = parseSimpleCsv(text);
    setCsvFileName(file.name);
    setCsvRows(parsed);
    if (parsed.length === 0) {
      setError("Could not find any contact rows in this CSV. Make sure the first row has column headers (e.g. Name, Email, Phone, Company).");
    }
  }

  async function handleImportCsvRows() {
    if (csvRows.length === 0) return;
    setCsvImporting(true);
    setError(null);
    setCsvDone(null);
    let created = 0;
    let failed = 0;
    for (const row of csvRows) {
      try {
        await createLead({
          full_name: row.full_name,
          email: row.email,
          phone: row.phone,
          company_name: row.company_name,
          estimated_value_aed: row.estimated_value_aed ?? 0,
          source: "manual",
          notes: `Imported from CSV (${csvFileName ?? "upload"})`,
        });
        created += 1;
      } catch {
        failed += 1;
      }
    }
    setCsvDone({ created, failed });
    setCsvImporting(false);
  }

  const selectedSpec = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0]!;

  const migrateMutation = useMutation({
    mutationFn: (dryRun: boolean) =>
      fetchAndMigrateFromCrm({
        provider,
        api_token: apiToken.trim(),
        target_scope: targetScope.trim() || undefined,
        entity_mode: entityMode,
        duplicate_mode: duplicateMode,
        max_records: Math.max(1, Math.min(2000, Number(maxRecords) || 250)),
        dry_run: dryRun,
      }),
    onSuccess: (res) => {
      setError(null);
      setResult(res);
    },
    onError: (err: Error) => {
      setError(err.message);
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">
            Migrate from an existing CRM
          </h2>
          <p className="text-xs text-muted-foreground">
            Pull contacts, deals, and stages via a one-time read-only API token, or upload a CSV spreadsheet directly.
          </p>
        </div>
        <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode("api");
              setError(null);
            }}
            className={cn(
              "rounded-md px-3 py-1.5 font-medium transition-colors",
              mode === "api"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            API Token Fetch
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("csv");
              setError(null);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors",
              mode === "csv"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <FileSpreadsheet className="size-3.5" /> CSV Upload
          </button>
        </div>
      </div>

      {mode === "csv" ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold">Upload CSV spreadsheet</CardTitle>
            <CardDescription className="text-xs">
              Export contacts or deals from any CRM as <code>.csv</code> (columns: Name, Email, Phone, Company, Value) and import straight into Leads.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-6 py-10 text-center transition-colors hover:border-primary/50 hover:bg-muted/35">
              <Upload className="size-6 text-primary" />
              <span className="text-xs font-medium text-foreground">
                {csvFileName ? csvFileName : "Click to choose a .csv file"}
              </span>
              <span className="text-[11px] text-muted-foreground">
                Up to 500 rows per upload · Parsed locally before import
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleCsvFile(e.target.files?.[0] ?? null)}
              />
            </label>

            {error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}

            {csvDone && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="size-4" />
                  Imported {csvDone.created} record{csvDone.created === 1 ? "" : "s"}
                  {csvDone.failed > 0 ? ` (${csvDone.failed} failed)` : ""}.
                </span>
                <Link href="/leads" className="underline underline-offset-4">
                  View in Leads →
                </Link>
              </div>
            )}

            {csvRows.length > 0 && (
              <>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Company</th>
                        <th className="px-3 py-2 font-medium">Email</th>
                        <th className="px-3 py-2 font-medium">Phone</th>
                        <th className="px-3 py-2 text-right font-medium">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {csvRows.slice(0, 8).map((r, idx) => (
                        <tr key={`${r.full_name}-${idx}`}>
                          <td className="px-3 py-2 font-medium">{r.full_name}</td>
                          <td className="px-3 py-2 text-muted-foreground">{r.company_name ?? "—"}</td>
                          <td className="px-3 py-2 text-muted-foreground">{r.email ?? "—"}</td>
                          <td className="px-3 py-2 text-muted-foreground">{r.phone ?? "—"}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatAed(r.estimated_value_aed ?? 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    Showing first {Math.min(8, csvRows.length)} of {csvRows.length} rows
                  </span>
                  <Button
                    size="sm"
                    disabled={csvImporting}
                    onClick={() => void handleImportCsvRows()}
                    className="h-9 gap-1.5 bg-primary text-xs font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    {csvImporting ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                    Import {csvRows.length} record{csvRows.length === 1 ? "" : "s"}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      ) : (
      <>

      {/* Step 1: Select Old CRM */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">1. Select source CRM</CardTitle>
          <CardDescription className="text-xs">
            Choose the platform you are migrating records from.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {PROVIDERS.map((p) => {
            const active = provider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setProvider(p.id);
                  setTargetScope("");
                  setResult(null);
                  setError(null);
                }}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl border p-3 text-left transition-colors",
                  active
                    ? "border-primary bg-primary/10"
                    : "border-border bg-card hover:bg-muted/50"
                )}
              >
                <ProviderLogo provider={p.id} className="size-7 rounded-lg p-1" />
                <span className="truncate text-xs font-semibold">{p.label}</span>
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Step 2: Connection & Import Options */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-semibold">2. Authorize &amp; configure</CardTitle>
              <CardDescription className="text-xs">
                {selectedSpec.tokenHint}
              </CardDescription>
            </div>
            <Badge variant="outline" className="gap-1 text-[11px] font-normal">
              <ShieldCheck className="size-3 text-emerald-400" /> One-time read-only fetch
            </Badge>
          </div>
          <div className="pt-1">
            <Link
              href={`/settings/connectors/${provider}`}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline underline-offset-4"
            >
              Need help creating a {selectedSpec.label} token? Open setup guide
              <ExternalLink className="size-3" />
            </Link>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Read-only API token</Label>
              <Input
                type="password"
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder={`Paste your ${selectedSpec.label} access token`}
                className="h-9 font-mono text-xs"
              />
            </div>

            {selectedSpec.scopeLabel && (
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs">{selectedSpec.scopeLabel}</Label>
                <Input
                  value={targetScope}
                  onChange={(e) => setTargetScope(e.target.value)}
                  placeholder={selectedSpec.scopePlaceholder}
                  className="h-9 text-xs"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs">Records to import</Label>
              <Select
                value={entityMode}
                onValueChange={(v) =>
                  v && setEntityMode(v as "contacts" | "deals" | "both")
                }
              >
                <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="both" className="text-xs">Contacts &amp; Deals</SelectItem>
                  <SelectItem value="contacts" className="text-xs">Contacts only</SelectItem>
                  <SelectItem value="deals" className="text-xs">Deals only</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Duplicates</Label>
                <Select
                  value={duplicateMode}
                  onValueChange={(v) =>
                    v && setDuplicateMode(v as "update" | "skip")
                  }
                >
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="update" className="text-xs">Update existing</SelectItem>
                    <SelectItem value="skip" className="text-xs">Skip existing</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Max records</Label>
                <Input
                  type="number"
                  min={1}
                  max={2000}
                  value={maxRecords}
                  onChange={(e) => setMaxRecords(Number(e.target.value))}
                  className="h-9 text-xs"
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 gap-1.5 text-xs"
              disabled={!apiToken.trim() || migrateMutation.isPending}
              onClick={() => migrateMutation.mutate(true)}
            >
              {migrateMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Eye className="size-3.5" />
              )}
              Preview (Dry Run)
            </Button>
            <Button
              size="sm"
              className="h-9 gap-1.5 text-xs"
              disabled={!apiToken.trim() || migrateMutation.isPending}
              onClick={() => migrateMutation.mutate(false)}
            >
              {migrateMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Play className="size-3.5" />
              )}
              Import into ModuIQ
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Step 3: Preview / Import Results */}
      {result && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-400" />
                <CardTitle className="text-sm font-semibold">
                  {result.dry_run ? "Dry-run preview ready" : "Migration complete"}
                </CardTitle>
              </div>
              <Badge variant="outline" className="text-[11px]">
                {result.pages_fetched} page{result.pages_fetched === 1 ? "" : "s"} fetched
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <div className="text-[11px] text-muted-foreground">Fetched</div>
                <div className="mt-0.5 text-xl font-bold tabular-nums">{result.fetched_count}</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <div className="text-[11px] text-muted-foreground">Created</div>
                <div className="mt-0.5 text-xl font-bold tabular-nums text-emerald-400">{result.created_count}</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <div className="text-[11px] text-muted-foreground">Updated</div>
                <div className="mt-0.5 text-xl font-bold tabular-nums text-sky-400">{result.updated_count}</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <div className="text-[11px] text-muted-foreground">Skipped</div>
                <div className="mt-0.5 text-xl font-bold tabular-nums text-amber-400">{result.skipped_count}</div>
              </div>
            </div>

            {result.preview.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Name</th>
                      <th className="px-3 py-2 font-medium">Company</th>
                      <th className="px-3 py-2 font-medium">Contact</th>
                      <th className="px-3 py-2 font-medium">Stage</th>
                      <th className="px-3 py-2 text-right font-medium">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {result.preview.slice(0, 10).map((r) => (
                      <tr key={r.external_id}>
                        <td className="px-3 py-2 font-medium">{r.full_name}</td>
                        <td className="px-3 py-2 text-muted-foreground">{r.company_name ?? "—"}</td>
                        <td className="px-3 py-2 text-muted-foreground">{r.email ?? r.phone ?? "—"}</td>
                        <td className="px-3 py-2">
                          <Badge variant="secondary" className="text-[11px] capitalize">
                            {r.stage}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatAed(r.estimated_value_aed)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!result.dry_run && (
              <div className="flex justify-end">
                <Link href="/leads" className={cn(buttonVariants({ size: "sm" }), "h-8 gap-1.5 text-xs")}>
                  View imported records <ArrowRight className="size-3.5" />
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Zero-API Fallback */}
      </>
      )}
      <Card className="bg-muted/20">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
          <div className="flex items-center gap-3">
            <Database className="size-5 text-muted-foreground" />
            <div>
              <div className="font-semibold">Using a custom admin panel or spreadsheet?</div>
              <div className="text-muted-foreground">
                Switch to the <strong className="font-medium text-foreground">CSV Upload</strong> tab above, or stream live events via <code className="rounded bg-muted px-1 font-mono text-[10px]">POST /webhooks/inbound</code>.
              </div>
            </div>
          </div>
          <Link
            href="/settings/connectors"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 text-xs")}
          >
            Open Connected Apps
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

export default function MigrateCrmPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading migration tool…
        </div>
      }
    >
      <MigrateCrmContent />
    </React.Suspense>
  );
}
