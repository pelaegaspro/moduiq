"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Eye,
  FileSpreadsheet,
  Loader2,
  Play,
  ShieldCheck,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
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

export default function MigrateCrmPage() {
  const [provider, setProvider] = React.useState<ProviderId>("zoho");
  const [apiToken, setApiToken] = React.useState("");
  const [targetScope, setTargetScope] = React.useState("");
  const [entityMode, setEntityMode] = React.useState<"contacts" | "deals" | "both">("both");
  const [duplicateMode, setDuplicateMode] = React.useState<"update" | "skip">("update");
  const [maxRecords, setMaxRecords] = React.useState(250);
  const [result, setResult] = React.useState<DirectCrmMigrateResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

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
            Pull contacts, deals, and stages directly into this workspace. Tokens are never stored.
          </p>
        </div>
        <Link
          href="/leads"
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 gap-1.5 text-xs")}
        >
          <FileSpreadsheet className="size-3.5" /> Import CSV / Excel instead
        </Link>
      </div>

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
              <select
                value={entityMode}
                onChange={(e) =>
                  setEntityMode(e.target.value as "contacts" | "deals" | "both")
                }
                className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-xs outline-none"
              >
                <option value="both">Contacts &amp; Deals</option>
                <option value="contacts">Contacts only</option>
                <option value="deals">Deals only</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Duplicates</Label>
                <select
                  value={duplicateMode}
                  onChange={(e) =>
                    setDuplicateMode(e.target.value as "update" | "skip")
                  }
                  className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-xs outline-none"
                >
                  <option value="update">Update existing</option>
                  <option value="skip">Skip existing</option>
                </select>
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
      <Card className="bg-muted/20">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
          <div className="flex items-center gap-3">
            <Database className="size-5 text-muted-foreground" />
            <div>
              <div className="font-semibold">Using a custom admin panel or spreadsheet?</div>
              <div className="text-muted-foreground">
                Export CSV or Excel and upload directly in Leads &amp; Pipeline, or stream live events via <code className="rounded bg-muted px-1 font-mono text-[10px]">POST /webhooks/inbound</code>.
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
