"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createDocumentUploadUrl,
  deleteDocument,
  getDocumentDownloadUrl,
  listDocuments,
  listLeads,
  type DocumentDto,
} from "@/lib/api-client";
import {
  analyzeDocumentText,
  DOCUMENT_TYPE_OPTIONS,
  type DocumentAnalysisResult,
} from "@/lib/document-analyzer";

const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function getExpiryState(expiryDate: string | null): "none" | "ok" | "soon" | "expired" {
  if (!expiryDate) return "none";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exp = new Date(`${expiryDate}T00:00:00`);
  if (Number.isNaN(exp.getTime())) return "none";
  const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return "expired";
  if (diffDays <= 30) return "soon";
  return "ok";
}

export default function DocumentsVaultPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<string>("all");
  const [expiryFilter, setExpiryFilter] = React.useState<"all" | "soon" | "expired">("all");
  const [uploading, setUploading] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const docsQuery = useQuery({
    queryKey: ["documents"],
    queryFn: () => listDocuments(),
  });

  const leadsQuery = useQuery({
    queryKey: ["leads"],
    queryFn: () => listLeads(),
  });

  const leadNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const l of leadsQuery.data ?? []) {
      map.set(l.id, l.full_name);
    }
    return map;
  }, [leadsQuery.data]);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteDocument(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["documents"] });
      setNotice({ tone: "ok", text: "Document moved to archive." });
    },
    onError: (err: Error) => setNotice({ tone: "error", text: err.message }),
  });

  async function handleUpload(file: File | undefined) {
    if (!file) return;
    setNotice(null);
    if (!ALLOWED_TYPES.has(file.type)) {
      setNotice({
        tone: "error",
        text: "Unsupported file type. Upload PDF, PNG, JPG, WebP, TXT, CSV, XLSX, or DOCX.",
      });
      return;
    }
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      setNotice({ tone: "error", text: "File must be 10 MB or smaller." });
      return;
    }

    setUploading(true);
    try {
      let analysis: DocumentAnalysisResult = {
        documentType: "General Document",
        confidence: "Low",
        verified: false,
        fields: [],
      };
      if (file.type === "text/plain" || file.type === "text/csv") {
        analysis = analyzeDocumentText(await file.text());
      } else if (file.type.startsWith("image/")) {
        const { createWorker } = await import("tesseract.js");
        const url = URL.createObjectURL(file);
        const worker = await createWorker("eng");
        try {
          const res = await worker.recognize(url);
          analysis = analyzeDocumentText(res.data.text ?? "");
        } finally {
          URL.revokeObjectURL(url);
          await worker.terminate();
        }
      }

      const extracted: Record<string, string> = {};
      for (const f of analysis.fields) {
        if (f.value.trim()) extracted[f.label] = f.value.trim();
      }
      const expiryField = analysis.fields.find((f) => f.key === "expiry_date");

      const { upload_url } = await createDocumentUploadUrl({
        file_name: file.name,
        content_type: file.type,
        size_bytes: file.size,
        doc_type: analysis.documentType,
        is_verified: analysis.verified,
        expiry_date: expiryField?.value || null,
        extracted_json: extracted,
      });

      const putRes = await fetch(upload_url, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`Storage upload failed (${putRes.status}).`);
      }

      void queryClient.invalidateQueries({ queryKey: ["documents"] });
      setNotice({
        tone: "ok",
        text: `Uploaded "${file.name}" — detected as ${analysis.documentType}.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not upload document.",
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(doc: DocumentDto) {
    try {
      setNotice(null);
      const res = await getDocumentDownloadUrl(doc.id);
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not fetch download link.",
      });
    }
  }

  const allDocs = React.useMemo(() => docsQuery.data ?? [], [docsQuery.data]);
  const expiringSoonCount = allDocs.filter((d) => getExpiryState(d.expiry_date) === "soon").length;
  const expiredCount = allDocs.filter((d) => getExpiryState(d.expiry_date) === "expired").length;
  const totalBytes = allDocs.reduce((acc, d) => acc + d.size_bytes, 0);

  const filteredDocs = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return allDocs.filter((d) => {
      if (typeFilter !== "all" && d.doc_type !== typeFilter) return false;
      if (expiryFilter !== "all" && getExpiryState(d.expiry_date) !== expiryFilter) {
        return false;
      }
      if (!q) return true;
      const meta = JSON.stringify(d.extracted_json ?? {}).toLowerCase();
      const leadName = d.lead_id ? (leadNameMap.get(d.lead_id) ?? "").toLowerCase() : "";
      return (
        d.file_name.toLowerCase().includes(q) ||
        d.doc_type.toLowerCase().includes(q) ||
        meta.includes(q) ||
        leadName.includes(q)
      );
    });
  }, [allDocs, search, typeFilter, expiryFilter, leadNameMap]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">Documents Vault</h2>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {allDocs.length}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Private workspace file storage with automatic document classification and expiry tracking.
          </p>
        </div>

        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90">
          {uploading ? (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              Analyzing &amp; uploading…
            </>
          ) : (
            <>
              <Upload className="size-3.5" />
              Upload &amp; analyze
            </>
          )}
          <input
            type="file"
            disabled={uploading}
            accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.xlsx,.docx"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              void handleUpload(f);
            }}
          />
        </label>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Total documents</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {allDocs.length}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Expiring (≤ 30 days)</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums text-amber-600 dark:text-amber-400">
              {expiringSoonCount}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Expired</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums text-destructive">
              {expiredCount}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Storage used</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {formatBytes(totalBytes)}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              : "rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          {notice.text}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              placeholder="Search filename, type, or ID…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-56 pl-8 text-xs sm:w-64"
            />
          </div>
          <Select
            value={typeFilter}
            onValueChange={(v) => {
              if (v) setTypeFilter(v);
            }}
          >
            <SelectTrigger aria-label="Filter by document type" className="h-8 w-40 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {DOCUMENT_TYPE_OPTIONS.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="inline-flex h-8 items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs">
          {(
            [
              ["all", "All"],
              ["soon", "Expiring soon"],
              ["expired", "Expired"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setExpiryFilter(val)}
              className={`h-7 rounded px-2.5 font-medium transition-colors ${
                expiryFilter === val
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Document List */}
      {docsQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-lg border border-border py-16 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading documents…
        </div>
      ) : docsQuery.isError ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-destructive">
          Failed to load documents: {docsQuery.error.message}
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-16 text-center">
          <FolderOpen className="size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">No matching documents</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Upload IDs, passports, trade licenses, VAT certificates, invoices,
            or contracts to classify and store them privately.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] font-medium text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">File</th>
                <th className="px-4 py-2.5">Detected type</th>
                <th className="px-4 py-2.5">Extracted details</th>
                <th className="px-4 py-2.5">Expiry</th>
                <th className="px-4 py-2.5 text-right">Size</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredDocs.map((doc) => {
                const expState = getExpiryState(doc.expiry_date);
                const metaEntries = Object.entries(doc.extracted_json ?? {})
                  .filter(([k]) => k.toLowerCase() !== "expiry date")
                  .slice(0, 3);
                const linkedLead = doc.lead_id ? leadNameMap.get(doc.lead_id) : null;
                return (
                  <tr key={doc.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2">
                        <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <p className="max-w-52 truncate font-medium text-foreground">
                            {doc.file_name}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {linkedLead ? (
                              <Link
                                href="/leads"
                                className="underline underline-offset-2 hover:text-foreground"
                              >
                                {linkedLead}
                              </Link>
                            ) : (
                              "Workspace file"
                            )}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="rounded-md text-[11px] font-normal">
                          {doc.doc_type}
                        </Badge>
                        {doc.is_verified && (
                          <CheckCircle2
                            className="size-3.5 text-emerald-500"
                            aria-label="Verified"
                          />
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {metaEntries.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {metaEntries.map(([k, v]) => (
                            <span
                              key={k}
                              className="rounded-md border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]"
                            >
                              {k}: {String(v)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap font-mono text-[11px]">
                      {doc.expiry_date ? (
                        <span
                          className={
                            expState === "expired"
                              ? "inline-flex items-center gap-1 text-destructive"
                              : expState === "soon"
                                ? "inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"
                                : "text-foreground"
                          }
                        >
                          {(expState === "expired" || expState === "soon") && (
                            <AlertTriangle className="size-3" />
                          )}
                          {doc.expiry_date}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                      {formatBytes(doc.size_bytes)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Download ${doc.file_name}`}
                          onClick={() => void handleDownload(doc)}
                        >
                          <Download className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Remove ${doc.file_name}`}
                          disabled={deleteMutation.isPending}
                          onClick={() => deleteMutation.mutate(doc.id)}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
