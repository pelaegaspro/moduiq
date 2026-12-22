"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  importLeads,
  type CreateLeadInput,
  type ImportLeadsResponse,
} from "@/lib/api-client";
import type { LeadStage } from "@/lib/crm-constants";
import type { SectorManifest } from "@/lib/sector-blueprints";

interface ImportLeadsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  manifest: SectorManifest;
}

type TargetFieldKey =
  | ""
  | "full_name"
  | "phone"
  | "email"
  | "company_name"
  | "estimated_value_aed"
  | "stage"
  | "source"
  | "notes"
  | `custom:${string}`;

const VALID_STAGES: LeadStage[] = [
  "new",
  "qualified",
  "proposal",
  "negotiation",
  "won",
  "lost",
];
const VALID_SOURCES = ["whatsapp", "meta_ads", "website", "manual", "referral"];

/** Zero-dependency RFC-4180 CSV/TSV parser for browser uploads & pasted rows. */
function parseCsvText(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter =
    firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || (ch === "\r" && next === "\n")) {
      if (ch === "\r") i++;
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\r") {
      row.push(cell.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v !== "")) rows.push(row);
  return rows;
}

function guessMapping(
  header: string,
  manifest: SectorManifest
): TargetFieldKey {
  const h = header.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (["name", "full name", "fullname", "contact", "patient", "student", "client", "lead"].includes(h)) {
    return "full_name";
  }
  if (["phone", "mobile", "whatsapp", "tel", "phone number", "number"].includes(h)) {
    return "phone";
  }
  if (["email", "email address", "work email", "e mail"].includes(h)) {
    return "email";
  }
  if (["company", "company name", "organization", "org", "account", "clinic"].includes(h)) {
    return "company_name";
  }
  if (h.includes("value") || h.includes("amount") || h.includes("aed") || h.includes("budget") || h.includes("price")) {
    return "estimated_value_aed";
  }
  if (h === "stage" || h === "status" || h === "pipeline stage") return "stage";
  if (h === "source" || h === "channel" || h === "origin") return "source";
  if (h === "notes" || h === "note" || h === "comments" || h === "summary") {
    return "notes";
  }

  for (const field of manifest.custom_fields) {
    const fl = field.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const fk = field.key.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (h === fl || h === fk) return `custom:${field.key}`;
  }
  return "";
}

function parseValueAed(raw: string): number {
  const cleaned = raw.replace(/[^0-9.\-]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function resolveStage(raw: string, manifest: SectorManifest): LeadStage {
  const norm = raw.trim().toLowerCase();
  if ((VALID_STAGES as string[]).includes(norm)) return norm as LeadStage;
  const byLabel = manifest.stages.find(
    (s) => s.label.toLowerCase() === norm || s.key === norm
  );
  return byLabel?.key ?? "new";
}

function resolveSource(raw: string): string {
  const norm = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (VALID_SOURCES.includes(norm)) return norm;
  if (norm.includes("whats")) return "whatsapp";
  if (norm.includes("meta") || norm.includes("ig") || norm.includes("fb") || norm.includes("ad")) {
    return "meta_ads";
  }
  if (norm.includes("web")) return "website";
  if (norm.includes("ref")) return "referral";
  return "manual";
}

export function ImportLeadsDialog({
  open,
  onOpenChange,
  manifest,
}: ImportLeadsDialogProps) {
  const queryClient = useQueryClient();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [step, setStep] = React.useState<"upload" | "map" | "done">("upload");
  const [fileName, setFileName] = React.useState<string>("");
  const [headers, setHeaders] = React.useState<string[]>([]);
  const [dataRows, setDataRows] = React.useState<string[][]>([]);
  const [mapping, setMapping] = React.useState<TargetFieldKey[]>([]);
  const [duplicateMode, setDuplicateMode] = React.useState<
    "skip" | "update" | "create"
  >("skip");
  const [parseError, setParseError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ImportLeadsResponse | null>(null);

  function resetAll() {
    setStep("upload");
    setFileName("");
    setHeaders([]);
    setDataRows([]);
    setMapping([]);
    setDuplicateMode("skip");
    setParseError(null);
    setResult(null);
  }

  function handleClose(nextOpen: boolean) {
    if (!nextOpen) resetAll();
    onOpenChange(nextOpen);
  }

  function applyParsedMatrix(name: string, matrix: string[][]) {
    if (matrix.length < 2) {
      setParseError("Please include a header row and at least one data row.");
      return;
    }
    const hdrs = matrix[0].map((h, i) => (h.trim() ? h.trim() : `Column ${i + 1}`));
    const body = matrix
      .slice(1, 501)
      .filter((r) => r.some((cell) => cell.trim() !== ""));
    if (body.length === 0) {
      setParseError("No data rows found beneath the header row.");
      return;
    }
    setFileName(name);
    setHeaders(hdrs);
    setDataRows(body);
    setMapping(hdrs.map((h) => guessMapping(h, manifest)));
    setParseError(null);
    setStep("map");
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setParseError(null);

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".xlsx")) {
        const { readSheet } = await import("read-excel-file/browser");
        const sheetRows = await readSheet(file);
        const matrix = sheetRows.map((r) =>
          r.map((cell) => (cell === null || cell === undefined ? "" : String(cell).trim()))
        );
        applyParsedMatrix(file.name, matrix);
      } else {
        const text = await file.text();
        applyParsedMatrix(file.name, parseCsvText(text));
      }
    } catch {
      setParseError(
        "Unable to read this file. Upload a valid .csv, .tsv, or .xlsx spreadsheet."
      );
    } finally {
      if (event.target) event.target.value = "";
    }
  }

  function downloadTemplate() {
    const cols = [
      "Full Name",
      "Phone",
      "Email",
      "Company",
      "Value (AED)",
      "Stage",
      "Source",
      "Notes",
      ...manifest.custom_fields.map((f) => f.label),
    ];
    const sample = [
      "Layla Al Mansoori",
      "+971 50 412 8891",
      "layla@example.ae",
      "Direct",
      "4500",
      manifest.stages[0]?.label ?? "New",
      "whatsapp",
      "Imported sample",
      ...manifest.custom_fields.map((f) => f.placeholder ?? ""),
    ];
    const csvLine = (arr: string[]) =>
      arr.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    const blob = new Blob([`${csvLine(cols)}\n${csvLine(sample)}\n`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `moduiq-${manifest.sector_key}-template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const importMutation = useMutation({
    mutationFn: () => {
      const payloadRows: CreateLeadInput[] = dataRows.map((row) => {
        const out: CreateLeadInput = {
          full_name: "",
          source: "manual",
          stage: "new",
          estimated_value_aed: 0,
          notes: "",
          custom_data: {},
        };
        const custom: Record<string, string> = {};

        mapping.forEach((target, idx) => {
          const val = (row[idx] ?? "").trim();
          if (!target || !val) return;
          if (target === "full_name") out.full_name = val;
          else if (target === "phone") out.phone = val;
          else if (target === "email") out.email = val;
          else if (target === "company_name") out.company_name = val;
          else if (target === "estimated_value_aed") {
            out.estimated_value_aed = parseValueAed(val);
          } else if (target === "stage") out.stage = resolveStage(val, manifest);
          else if (target === "source") out.source = resolveSource(val);
          else if (target === "notes") out.notes = val;
          else if (target.startsWith("custom:")) {
            custom[target.slice("custom:".length)] = val;
          }
        });
        out.custom_data = custom;
        return out;
      });

      return importLeads({ rows: payloadRows, duplicate_mode: duplicateMode });
    },
    onSuccess: (res) => {
      setResult(res);
      setStep("done");
      void queryClient.invalidateQueries({ queryKey: ["leads"] });
    },
    onError: (err: Error) => {
      setParseError(err.message);
    },
  });

  const hasNameMapping = mapping.includes("full_name");

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-4 text-muted-foreground" />
            Import {manifest.record_label_plural}
          </DialogTitle>
          <DialogDescription>
            Upload a CSV or Excel (.xlsx) file to map columns and import up to
            500 rows at once.
          </DialogDescription>
        </DialogHeader>

        {parseError && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {parseError}
          </div>
        )}

        {step === "upload" && (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/20 px-6 py-10 text-center transition-colors hover:border-foreground/30 hover:bg-muted/40"
            >
              <Upload className="size-6 text-muted-foreground" />
              <p className="text-xs font-medium text-foreground">
                Choose a CSV or Excel (.xlsx) file
              </p>
              <p className="text-[11px] text-muted-foreground">
                First row must contain column headers · max 500 rows per batch
              </p>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.xlsx"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/20 px-3.5 py-2.5 text-xs">
              <span className="text-muted-foreground">
                Need a starter sheet for {manifest.sector_label}?
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={downloadTemplate}
              >
                <Download className="size-3" />
                Download template
              </Button>
            </div>
          </div>
        )}

        {step === "map" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                {fileName}{" "}
                <span className="font-normal text-muted-foreground tabular-nums">
                  ({dataRows.length} rows detected)
                </span>
              </span>
              <button
                type="button"
                onClick={resetAll}
                className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                Change file
              </button>
            </div>

            <div className="max-h-60 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
              {headers.map((header, idx) => (
                <div
                  key={`${header}-${idx}`}
                  className="grid grid-cols-1 items-center gap-2 px-3 py-2 text-xs sm:grid-cols-[1fr_1fr_180px]"
                >
                  <span className="truncate font-medium text-foreground">
                    {header}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {dataRows[0]?.[idx] || "—"}
                  </span>
                  <select
                    aria-label={`Map column ${header}`}
                    value={mapping[idx] ?? ""}
                    onChange={(e) => {
                      const next = [...mapping];
                      next[idx] = e.target.value as TargetFieldKey;
                      setMapping(next);
                    }}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none"
                  >
                    <option value="">Ignore column</option>
                    <option value="full_name">Full Name (Required)</option>
                    <option value="phone">Phone / WhatsApp</option>
                    <option value="email">Email</option>
                    <option value="company_name">Company / Account</option>
                    <option value="estimated_value_aed">Value (AED)</option>
                    <option value="stage">Stage</option>
                    <option value="source">Source</option>
                    <option value="notes">Notes</option>
                    {manifest.custom_fields.length > 0 && (
                      <optgroup label={`${manifest.sector_label} fields`}>
                        {manifest.custom_fields.map((cf) => (
                          <option key={cf.key} value={`custom:${cf.key}`}>
                            {cf.label}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-medium">
                Duplicate handling (matches email or phone)
              </Label>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: "skip", label: "Skip duplicates" },
                    { id: "update", label: "Update existing" },
                    { id: "create", label: "Create anyway" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDuplicateMode(opt.id)}
                    className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${
                      duplicateMode === opt.id
                        ? "border-foreground bg-foreground font-medium text-background"
                        : "border-border bg-transparent text-foreground hover:border-foreground/30"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleClose(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!hasNameMapping || importMutation.isPending}
                onClick={() => {
                  setParseError(null);
                  importMutation.mutate();
                }}
              >
                {importMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Import {dataRows.length} rows
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === "done" && result && (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-medium">Import complete</p>
                <p className="tabular-nums">
                  Created {result.created} · Updated {result.updated} · Skipped{" "}
                  {result.skipped}
                  {result.errors.length > 0
                    ? ` · ${result.errors.length} row errors`
                    : ""}
                </p>
              </div>
            </div>

            {result.errors.length > 0 && (
              <div className="max-h-36 overflow-y-auto rounded-md border border-border bg-muted/20 p-3 text-[11px] text-muted-foreground">
                {result.errors.map((e) => (
                  <p key={`${e.row}-${e.reason}`}>
                    Row {e.row}: {e.reason}
                  </p>
                ))}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                size="sm"
                onClick={() => handleClose(false)}
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
