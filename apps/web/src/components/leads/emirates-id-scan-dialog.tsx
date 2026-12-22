"use client";

import * as React from "react";
import {
  CheckCircle2,
  FileSearch,
  Loader2,
  Plus,
  ScanLine,
  ShieldCheck,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  analyzeDocumentText,
  DOCUMENT_TYPE_OPTIONS,
  type DetectedDocumentType,
  type DocumentAnalysisResult,
} from "@/lib/document-analyzer";

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_FILE_BYTES = 10 * 1024 * 1024;

interface DocumentScanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (result: DocumentAnalysisResult) => void;
}

export function EmiratesIdScanDialog({
  open,
  onOpenChange,
  onApply,
}: DocumentScanDialogProps) {
  const [page1File, setPage1File] = React.useState<File | null>(null);
  const [page2File, setPage2File] = React.useState<File | null>(null);
  const [pastedText, setPastedText] = React.useState("");
  const [scanning, setScanning] = React.useState(false);
  const [progress, setProgress] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<DocumentAnalysisResult | null>(null);
  const [newFieldLabel, setNewFieldLabel] = React.useState("");
  const [newFieldValue, setNewFieldValue] = React.useState("");

  function resetAll() {
    setPage1File(null);
    setPage2File(null);
    setPastedText("");
    setScanning(false);
    setProgress("");
    setError(null);
    setDraft(null);
    setNewFieldLabel("");
    setNewFieldValue("");
  }

  function validateFile(file: File | undefined): File | null {
    if (!file) return null;
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError("Upload a PNG, JPG, or WebP photo (SVG is blocked). For PDFs, upload a screenshot or paste the text.");
      return null;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError("File must be 10 MB or smaller.");
      return null;
    }
    setError(null);
    return file;
  }

  async function runScan() {
    setError(null);
    if (!page1File && !page2File && !pastedText.trim()) {
      setError("Upload a document photo or paste its text / MRZ lines.");
      return;
    }

    if (!page1File && !page2File && pastedText.trim()) {
      setDraft(analyzeDocumentText(pastedText));
      return;
    }

    setScanning(true);
    let worker: Awaited<
      ReturnType<typeof import("tesseract.js")["createWorker"]>
    > | null = null;
    let url1: string | null = null;
    let url2: string | null = null;

    try {
      setProgress("Loading scanner…");
      const { createWorker } = await import("tesseract.js");
      worker = await createWorker("eng", undefined, {
        logger: (m) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            setProgress(`Analyzing… ${Math.round(m.progress * 100)}%`);
          }
        },
      });

      let text1 = "";
      let text2 = pastedText;

      if (page1File) {
        setProgress("Reading page 1…");
        url1 = URL.createObjectURL(page1File);
        const res = await worker.recognize(url1);
        text1 = res.data.text ?? "";
      }
      if (page2File) {
        setProgress("Reading page 2 / back…");
        url2 = URL.createObjectURL(page2File);
        const res = await worker.recognize(url2);
        text2 = res.data.text ?? "";
      }

      setDraft(analyzeDocumentText(text1, text2));
    } catch (err) {
      setError(
        err instanceof Error
          ? `Could not analyze file: ${err.message}`
          : "Could not read the image. Try a clearer photo or paste the text."
      );
    } finally {
      if (url1) URL.revokeObjectURL(url1);
      if (url2) URL.revokeObjectURL(url2);
      if (worker) {
        try {
          await worker.terminate();
        } catch {
          // Ignore cleanup errors.
        }
      }
      setScanning(false);
      setProgress("");
    }
  }

  function updateField(index: number, value: string) {
    if (!draft) return;
    setDraft({
      ...draft,
      fields: draft.fields.map((f, i) => (i === index ? { ...f, value } : f)),
    });
  }

  function addCustomField() {
    if (!draft || !newFieldLabel.trim() || !newFieldValue.trim()) return;
    const key = newFieldLabel
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 32);
    setDraft({
      ...draft,
      fields: [
        ...draft.fields,
        { key: key || `field_${draft.fields.length + 1}`, label: newFieldLabel.trim(), value: newFieldValue.trim() },
      ],
    });
    setNewFieldLabel("");
    setNewFieldValue("");
  }

  function handleApply() {
    if (!draft) return;
    onApply({
      ...draft,
      fields: draft.fields.filter((f) => f.value.trim().length > 0),
    });
    resetAll();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetAll();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileSearch className="size-4" />
            Smart Document Scanner
          </DialogTitle>
          <DialogDescription className="text-xs">
            Upload any ID, Passport, Trade License, VAT/TRN certificate, Visa,
            Insurance card, Invoice, or Contract. The document type is detected
            automatically.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        {!draft ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/20 px-3 py-5 text-center transition-colors hover:bg-muted/40">
                <Upload className="size-4 text-muted-foreground" />
                <span className="text-xs font-medium">Document / Front</span>
                <span className="text-[11px] text-muted-foreground">
                  {page1File ? page1File.name : "PNG, JPG, or WebP"}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => {
                    const f = validateFile(e.target.files?.[0]);
                    if (f) setPage1File(f);
                  }}
                />
              </label>

              <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/20 px-3 py-5 text-center transition-colors hover:bg-muted/40">
                <ScanLine className="size-4 text-muted-foreground" />
                <span className="text-xs font-medium">Back / Page 2 (optional)</span>
                <span className="text-[11px] text-muted-foreground">
                  {page2File ? page2File.name : "MRZ or extra page"}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(e) => {
                    const f = validateFile(e.target.files?.[0]);
                    if (f) setPage2File(f);
                  }}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="doc-paste" className="text-[11px] text-muted-foreground">
                Or paste document text / MRZ lines
              </Label>
              <Textarea
                id="doc-paste"
                rows={4}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste any Trade License, VAT/TRN certificate, Passport MRZ, Emirates ID, Visa, Invoice, or Contract text…"
                className="font-mono text-[11px]"
              />
            </div>

            <div className="flex items-center gap-2 rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
              <ShieldCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              Analyzed privately in your browser — raw document images are
              discarded right after extraction.
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">Detected</span>
                <select
                  aria-label="Document type"
                  value={draft.documentType}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      documentType: e.target.value as DetectedDocumentType,
                    })
                  }
                  className="h-7 rounded-md border border-input bg-background px-2 text-xs font-medium outline-none"
                >
                  {DOCUMENT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              {draft.verified ? (
                <Badge className="gap-1 bg-emerald-600 text-[10px] text-white hover:bg-emerald-600">
                  <CheckCircle2 className="size-3" />
                  Verified
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="gap-1 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                >
                  <TriangleAlert className="size-3" />
                  {draft.confidence} confidence — review
                </Badge>
              )}
            </div>

            {draft.fields.length === 0 ? (
              <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                No structured fields matched automatically. Add any details below before applying.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {draft.fields.map((field, idx) => (
                  <div
                    key={`${field.key}-${idx}`}
                    className={field.value.length > 28 ? "space-y-1 sm:col-span-2" : "space-y-1"}
                  >
                    <Label className="text-[11px] text-muted-foreground">
                      {field.label}
                    </Label>
                    <Input
                      value={field.value}
                      onChange={(e) => updateField(idx, e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2 border-t border-border pt-3">
              <div className="flex-1 space-y-1">
                <Label className="text-[10px] text-muted-foreground">
                  Add field
                </Label>
                <Input
                  placeholder="Label (e.g. Sponsor)"
                  value={newFieldLabel}
                  onChange={(e) => setNewFieldLabel(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <div className="flex-1 space-y-1">
                <Label className="text-[10px] text-muted-foreground">
                  Value
                </Label>
                <Input
                  placeholder="Extracted value"
                  value={newFieldValue}
                  onChange={(e) => setNewFieldValue(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="Add extracted field"
                disabled={!newFieldLabel.trim() || !newFieldValue.trim()}
                onClick={addCustomField}
              >
                <Plus className="size-3.5" />
              </Button>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          {draft ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDraft(null)}
              >
                Scan again
              </Button>
              <Button type="button" size="sm" onClick={handleApply}>
                Apply to record
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  resetAll();
                  onOpenChange(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={scanning}
                onClick={runScan}
              >
                {scanning ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    {progress || "Analyzing…"}
                  </>
                ) : (
                  <>
                    <FileSearch className="size-3.5" />
                    Analyze document
                  </>
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
