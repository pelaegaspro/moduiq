"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  FileSpreadsheet,
  ImagePlus,
  Loader2,
  Trash2,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { putUserView } from "@/lib/api-client";

export interface QuoteTemplateConfig {
  company_display_name: string;
  company_address: string;
  tax_reg_no: string;
  bank_details: string;
  footer_terms: string;
  logo_data_url: string;
  letterhead_data_url: string;
  default_currency: "AED" | "INR" | "USD" | "SAR";
  default_tax_id: string;
  saved_items: Array<{
    description: string;
    quantity: number;
    unit_price: number;
  }>;
  source_file_name: string;
}

export const EMPTY_QUOTE_TEMPLATE: QuoteTemplateConfig = {
  company_display_name: "",
  company_address: "",
  tax_reg_no: "",
  bank_details: "",
  footer_terms: "Thank you for your business. Valid for 14 days from issue date.",
  logo_data_url: "",
  letterhead_data_url: "",
  default_currency: "AED",
  default_tax_id: "vat5",
  saved_items: [],
  source_file_name: "",
};

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_IMAGE_BYTES = 250_000;

interface QuoteTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: QuoteTemplateConfig;
}

export function QuoteTemplateDialog({
  open,
  onOpenChange,
  initial,
}: QuoteTemplateDialogProps) {
  const queryClient = useQueryClient();
  const logoInputRef = React.useRef<HTMLInputElement | null>(null);
  const letterheadInputRef = React.useRef<HTMLInputElement | null>(null);
  const sheetInputRef = React.useRef<HTMLInputElement | null>(null);

  const [draft, setDraft] = React.useState<QuoteTemplateConfig>(initial);
  const [error, setError] = React.useState<string | null>(null);

  function readSafeImage(
    file: File | undefined,
    onLoaded: (dataUrl: string) => void
  ) {
    if (!file) return;
    setError(null);
    // Explicitly reject SVG to eliminate XSS risk inside rendered quote views.
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError("Upload a PNG, JPG, or WebP image (SVG is not allowed).");
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError("Image must be under 250 KB for fast PDF generation.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onLoaded(reader.result);
    };
    reader.onerror = () => setError("Unable to read image file.");
    reader.readAsDataURL(file);
  }

  async function handleSheetTemplateUpload(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      let rows: string[][] = [];
      if (file.name.toLowerCase().endsWith(".xlsx")) {
        const { readSheet } = await import("read-excel-file/browser");
        const parsed = await readSheet(file);
        rows = parsed.map((r) =>
          r.map((cell) => (cell == null ? "" : String(cell).trim()))
        );
      } else {
        const text = await file.text();
        rows = text
          .split(/\r?\n/)
          .map((line) =>
            line
              .split(",")
              .map((cell) => cell.trim().replace(/^"|"$/g, "").replace(/""/g, '"'))
          )
          .filter((r) => r.some(Boolean));
      }

      if (rows.length < 2) {
        setError("Spreadsheet must contain a header row and at least 1 line item.");
        return;
      }
      const headers = rows[0].map((h) => h.toLowerCase());
      const descIdx = Math.max(
        0,
        headers.findIndex((h) => h.includes("desc") || h.includes("item") || h.includes("service") || h.includes("name"))
      );
      const qtyIdx = headers.findIndex((h) => h.includes("qty") || h.includes("quant"));
      const priceIdx = headers.findIndex(
        (h) => h.includes("price") || h.includes("rate") || h.includes("unit") || h.includes("amount")
      );

      const extracted = rows
        .slice(1, 31)
        .map((r) => ({
          description: (r[descIdx] ?? "").trim(),
          quantity: Math.max(0.01, Number(qtyIdx >= 0 ? r[qtyIdx] : 1) || 1),
          unit_price: Math.max(
            0,
            Number((priceIdx >= 0 ? r[priceIdx] : "0").replace(/[^0-9.\-]/g, "")) || 0
          ),
        }))
        .filter((it) => it.description.length > 0);

      if (extracted.length === 0) {
        setError("No valid line items found in the uploaded sheet.");
        return;
      }
      setDraft((d) => ({
        ...d,
        saved_items: extracted,
        source_file_name: file.name,
      }));
    } catch {
      setError("Could not read spreadsheet. Upload a .csv or .xlsx quote file.");
    } finally {
      if (event.target) event.target.value = "";
    }
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      putUserView("quotation_template", draft as unknown as Record<string, unknown>),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["user-view", "quotation_template"],
      });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      setError(err.message);
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setDraft(initial);
          setError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Quotation template &amp; branding</DialogTitle>
          <DialogDescription>
            Upload your existing logo, letterhead banner, or quote line-item
            sheet so every PDF and download matches your business format.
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

        <div className="space-y-4">
          {/* Logo & Letterhead Uploads */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium">Company logo</Label>
                {draft.logo_data_url && (
                  <button
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, logo_data_url: "" }))}
                    className="text-[11px] text-muted-foreground hover:text-destructive"
                  >
                    Remove
                  </button>
                )}
              </div>
              {draft.logo_data_url ? (
                <div className="flex h-14 items-center justify-center rounded border border-border bg-background p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={draft.logo_data_url}
                    alt="Uploaded logo"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="flex h-14 w-full items-center justify-center gap-2 rounded border border-dashed border-border bg-background text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                >
                  <ImagePlus className="size-3.5" />
                  Upload PNG / JPG
                </button>
              )}
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  readSafeImage(e.target.files?.[0], (url) =>
                    setDraft((d) => ({ ...d, logo_data_url: url }))
                  );
                  if (e.target) e.target.value = "";
                }}
                className="hidden"
              />
            </div>

            <div className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium">
                  Letterhead header image
                </Label>
                {draft.letterhead_data_url && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({ ...d, letterhead_data_url: "" }))
                    }
                    className="text-[11px] text-muted-foreground hover:text-destructive"
                  >
                    Remove
                  </button>
                )}
              </div>
              {draft.letterhead_data_url ? (
                <div className="flex h-14 items-center justify-center overflow-hidden rounded border border-border bg-background p-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={draft.letterhead_data_url}
                    alt="Uploaded letterhead"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => letterheadInputRef.current?.click()}
                  className="flex h-14 w-full items-center justify-center gap-2 rounded border border-dashed border-border bg-background text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                >
                  <Upload className="size-3.5" />
                  Upload banner (optional)
                </button>
              )}
              <input
                ref={letterheadInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  readSafeImage(e.target.files?.[0], (url) =>
                    setDraft((d) => ({ ...d, letterhead_data_url: url }))
                  );
                  if (e.target) e.target.value = "";
                }}
                className="hidden"
              />
            </div>
          </div>

          {/* Existing Quotation Sheet Upload */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3.5 py-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="font-medium text-foreground">
                  Upload existing quote line items (.csv / .xlsx)
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {draft.saved_items.length > 0
                    ? `${draft.saved_items.length} default items loaded${draft.source_file_name ? ` from ${draft.source_file_name}` : ""}`
                    : "Save reusable items & prices from your current quotation format"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {draft.saved_items.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Clear saved items"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      saved_items: [],
                      source_file_name: "",
                    }))
                  }
                >
                  <Trash2 className="size-3.5 text-muted-foreground" />
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => sheetInputRef.current?.click()}
              >
                <Upload className="size-3" />
                Upload sheet
              </Button>
              <input
                ref={sheetInputRef}
                type="file"
                accept=".csv,.xlsx"
                onChange={handleSheetTemplateUpload}
                className="hidden"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="qt-company" className="text-xs">
                Legal business name
              </Label>
              <Input
                id="qt-company"
                value={draft.company_display_name}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    company_display_name: e.target.value,
                  }))
                }
                placeholder="Jumeirah Care Clinic LLC"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="qt-trn" className="text-xs">
                TRN / GSTIN number
              </Label>
              <Input
                id="qt-trn"
                value={draft.tax_reg_no}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, tax_reg_no: e.target.value }))
                }
                placeholder="100XXXXXXXXX003"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="qt-addr" className="text-xs">
              Business address &amp; contact
            </Label>
            <Input
              id="qt-addr"
              value={draft.company_address}
              onChange={(e) =>
                setDraft((d) => ({ ...d, company_address: e.target.value }))
              }
              placeholder="Al Wasl Road, Dubai, UAE · +971 4 000 0000"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="qt-bank" className="text-xs">
              Bank / IBAN / UPI payment details
            </Label>
            <Textarea
              id="qt-bank"
              rows={2}
              value={draft.bank_details}
              onChange={(e) =>
                setDraft((d) => ({ ...d, bank_details: e.target.value }))
              }
              placeholder="Emirates NBD · IBAN: AE00 0260 0000 0000 0000 000"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="qt-footer" className="text-xs">
              Default terms &amp; footer note
            </Label>
            <Textarea
              id="qt-footer"
              rows={2}
              value={draft.footer_terms}
              onChange={(e) =>
                setDraft((d) => ({ ...d, footer_terms: e.target.value }))
              }
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending && (
              <Loader2 className="size-3.5 animate-spin" />
            )}
            Save template
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
