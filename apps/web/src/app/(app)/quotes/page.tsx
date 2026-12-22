"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CheckCircle2,
  Download,
  FileUp,
  Loader2,
  Plus,
  Printer,
  Send,
  Settings2,
  Trash2,
} from "lucide-react";
import {
  EMPTY_QUOTE_TEMPLATE,
  QuoteTemplateDialog,
  type QuoteTemplateConfig,
} from "@/components/quotes/quote-template-dialog";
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
import { useMe } from "@/hooks/use-me";
import {
  createQuotation,
  deleteQuotation,
  getUserView,
  listLeads,
  listQuotations,
  updateQuotation,
  type QuotationDto,
} from "@/lib/api-client";

const TAX_PRESETS = [
  { id: "vat5", label: "UAE VAT 5%", rate: 5 },
  { id: "exempt", label: "0% Exempt / Export", rate: 0 },
  { id: "gst18", label: "India GST 18%", rate: 18 },
  { id: "gst12", label: "India GST 12%", rate: 12 },
] as const;

function money(currency: string, val: number): string {
  return `${currency} ${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function QuotesPage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();

  const [createOpen, setCreateOpen] = React.useState(false);
  const [templateOpen, setTemplateOpen] = React.useState(false);
  const [printQuote, setPrintQuote] = React.useState<QuotationDto | null>(null);
  const [payQuote, setPayQuote] = React.useState<QuotationDto | null>(null);
  const [payRef, setPayRef] = React.useState("");
  const inlineSheetRef = React.useRef<HTMLInputElement | null>(null);

  const [customerName, setCustomerName] = React.useState("");
  const [leadId, setLeadId] = React.useState("");
  const [currency, setCurrency] = React.useState<"AED" | "INR" | "USD" | "SAR">("AED");
  const [taxPresetId, setTaxPresetId] = React.useState<string>("vat5");
  const [validUntil, setValidUntil] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [items, setItems] = React.useState<
    Array<{ description: string; quantity: string; unit_price: string }>
  >([{ description: "", quantity: "1", unit_price: "" }]);
  const [notice, setNotice] = React.useState<{
    tone: "error" | "ok";
    text: string;
  } | null>(null);

  const canWrite = Boolean(me?.permissions.includes("leads:write"));
  const canDelete = Boolean(me?.permissions.includes("leads:delete"));

  const quotesQuery = useQuery({
    queryKey: ["quotations"],
    queryFn: () => listQuotations(),
  });
  const leadsQuery = useQuery({
    queryKey: ["leads"],
    queryFn: () => listLeads(),
  });
  const templateQuery = useQuery({
    queryKey: ["user-view", "quotation_template"],
    queryFn: () => getUserView("quotation_template"),
  });

  const savedTemplate: QuoteTemplateConfig = React.useMemo(() => {
    const raw = templateQuery.data?.layout_json as
      | Partial<QuoteTemplateConfig>
      | undefined;
    if (!raw) return EMPTY_QUOTE_TEMPLATE;
    return {
      ...EMPTY_QUOTE_TEMPLATE,
      ...raw,
      saved_items: Array.isArray(raw.saved_items) ? raw.saved_items : [],
    };
  }, [templateQuery.data]);

  function openNewQuoteDialog() {
    if (savedTemplate.saved_items.length > 0) {
      setItems(
        savedTemplate.saved_items.map((it) => ({
          description: it.description,
          quantity: String(it.quantity),
          unit_price: String(it.unit_price),
        }))
      );
    }
    if (savedTemplate.footer_terms && !notes.trim()) {
      setNotes(savedTemplate.footer_terms);
    }
    setCreateOpen(true);
  }

  async function importQuoteItemsFromFile(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];
    if (!file) return;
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
              .map((cell) =>
                cell.trim().replace(/^"|"$/g, "").replace(/""/g, '"')
              )
          )
          .filter((r) => r.some(Boolean));
      }
      if (rows.length >= 2) {
        const hdr = rows[0].map((h) => h.toLowerCase());
        const dIdx = Math.max(
          0,
          hdr.findIndex((h) => h.includes("desc") || h.includes("item") || h.includes("service"))
        );
        const qIdx = hdr.findIndex((h) => h.includes("qty") || h.includes("quant"));
        const pIdx = hdr.findIndex(
          (h) => h.includes("price") || h.includes("rate") || h.includes("unit") || h.includes("amount")
        );
        const loaded = rows
          .slice(1, 51)
          .map((r) => ({
            description: (r[dIdx] ?? "").trim(),
            quantity: String(Math.max(0.01, Number(qIdx >= 0 ? r[qIdx] : 1) || 1)),
            unit_price: String(
              Math.max(
                0,
                Number((pIdx >= 0 ? r[pIdx] : "0").replace(/[^0-9.\-]/g, "")) || 0
              )
            ),
          }))
          .filter((it) => it.description.length > 0);
        if (loaded.length > 0) setItems(loaded);
      }
    } catch {
      setNotice({
        tone: "error",
        text: "Could not read file. Upload a valid .csv or .xlsx quote sheet.",
      });
    } finally {
      if (event.target) event.target.value = "";
    }
  }

  function downloadQuoteCsv(q: QuotationDto) {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      [
        esc("Quote Number"),
        esc(q.quote_number),
        esc("Customer"),
        esc(q.customer_name),
      ].join(","),
      [
        esc("Currency"),
        esc(q.currency),
        esc("Tax"),
        esc(q.tax_label),
      ].join(","),
      "",
      [esc("Description"), esc("Qty"), esc("Unit Price"), esc("Amount")].join(","),
      ...(q.line_items ?? []).map((it) =>
        [
          esc(it.description),
          it.quantity,
          it.unit_price.toFixed(2),
          (it.line_total ?? it.quantity * it.unit_price).toFixed(2),
        ].join(",")
      ),
      "",
      [esc(""), esc(""), esc("Subtotal"), q.subtotal.toFixed(2)].join(","),
      [esc(""), esc(""), esc(q.tax_label), q.tax_amount.toFixed(2)].join(","),
      [esc(""), esc(""), esc("Total"), q.total_amount.toFixed(2)].join(","),
    ];
    if (q.payment_reference) {
      lines.push(
        [esc(""), esc(""), esc("Payment Reference"), esc(q.payment_reference)].join(",")
      );
    }
    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${q.quote_number}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const taxPreset =
    TAX_PRESETS.find((t) => t.id === taxPresetId) ?? TAX_PRESETS[0];

  const draftSubtotal = items.reduce((sum, row) => {
    const q = Number(row.quantity) || 0;
    const p = Number(row.unit_price) || 0;
    return sum + Math.max(0, q) * Math.max(0, p);
  }, 0);
  const draftTax = draftSubtotal * (taxPreset.rate / 100);
  const draftTotal = draftSubtotal + draftTax;

  const createMutation = useMutation({
    mutationFn: () =>
      createQuotation({
        lead_id: leadId || null,
        customer_name: customerName.trim(),
        currency,
        tax_label: taxPreset.label,
        tax_rate_pct: taxPreset.rate,
        valid_until: validUntil || null,
        notes,
        line_items: items.map((r) => ({
          description: r.description.trim(),
          quantity: Number(r.quantity) || 0,
          unit_price: Number(r.unit_price) || 0,
        })),
      }),
    onSuccess: (created) => {
      setCreateOpen(false);
      setCustomerName("");
      setLeadId("");
      setValidUntil("");
      setNotes("");
      setItems([{ description: "", quantity: "1", unit_price: "" }]);
      setNotice({
        tone: "ok",
        text: `Quotation ${created.quote_number} created.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      status,
      payment_reference,
    }: {
      id: string;
      status: "draft" | "sent" | "paid" | "cancelled";
      payment_reference?: string;
    }) => updateQuotation(id, { status, payment_reference }),
    onSuccess: () => {
      setPayQuote(null);
      setPayRef("");
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => deleteQuotation(id),
    onSuccess: () => {
      setNotice({ tone: "ok", text: "Quotation archived." });
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const quotes = quotesQuery.data ?? [];
  const totalPaid = quotes
    .filter((q) => q.status === "paid" && q.currency === "AED")
    .reduce((s, q) => s + q.total_amount, 0);
  const totalOpen = quotes
    .filter((q) => (q.status === "draft" || q.status === "sent") && q.currency === "AED")
    .reduce((s, q) => s + q.total_amount, 0);

  function statusBadge(status: QuotationDto["status"]) {
    if (status === "paid") {
      return (
        <Badge className="bg-emerald-600 text-[10px] font-medium text-white hover:bg-emerald-600">
          Paid
        </Badge>
      );
    }
    if (status === "sent") {
      return (
        <Badge variant="secondary" className="text-[10px] font-normal">
          Sent
        </Badge>
      );
    }
    if (status === "cancelled") {
      return (
        <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
          Cancelled
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="text-[10px] font-normal">
        Draft
      </Badge>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">Quotations</h2>
          <p className="text-xs text-muted-foreground">
            Create VAT/GST-ready quotes, print PDFs, and track payment proofs.
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setTemplateOpen(true)}
            >
              <Settings2 className="size-3.5" />
              Template
            </Button>
            <Button size="sm" onClick={openNewQuoteDialog}>
              <Plus className="size-3.5" />
              New quote
            </Button>
          </div>
        )}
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

      {/* Summary strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-card px-4 py-3">
          <p className="text-[11px] text-muted-foreground">Total Quotes</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{quotes.length}</p>
        </div>
        <div className="rounded-lg border border-border bg-card px-4 py-3">
          <p className="text-[11px] text-muted-foreground">Awaiting Payment (AED)</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{money("AED", totalOpen)}</p>
        </div>
        <div className="rounded-lg border border-border bg-card px-4 py-3">
          <p className="text-[11px] text-muted-foreground">Paid (AED)</p>
          <p className="mt-1 text-lg font-semibold tabular-nums">{money("AED", totalPaid)}</p>
        </div>
      </div>

      {/* Quotes table */}
      {quotesQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-lg border border-border py-14 text-sm text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading quotations…
        </div>
      ) : quotes.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-14 text-center text-xs text-muted-foreground">
          No quotations yet. Create your first VAT or GST quote to share as PDF.
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {quotes.map((q) => (
            <div
              key={q.id}
              className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-medium text-foreground">
                    {q.quote_number}
                  </span>
                  {statusBadge(q.status)}
                  <span className="text-[11px] text-muted-foreground">
                    {q.tax_label}
                  </span>
                </div>
                <p className="truncate text-xs text-foreground/90">
                  {q.customer_name}
                  {q.payment_reference && (
                    <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                      Ref: {q.payment_reference}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-2 font-mono text-xs font-semibold tabular-nums text-foreground">
                  {money(q.currency, q.total_amount)}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => downloadQuoteCsv(q)}
                >
                  <Download className="size-3" />
                  CSV
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setPrintQuote(q)}
                >
                  <Printer className="size-3" />
                  PDF
                </Button>
                {canWrite && q.status === "draft" && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      updateMutation.mutate({ id: q.id, status: "sent" })
                    }
                  >
                    <Send className="size-3" />
                    Mark sent
                  </Button>
                )}
                {canWrite && (q.status === "draft" || q.status === "sent") && (
                  <Button
                    size="xs"
                    onClick={() => {
                      setPayQuote(q);
                      setPayRef("");
                    }}
                  >
                    <CheckCircle2 className="size-3" />
                    Mark paid
                  </Button>
                )}
                {canDelete && (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Archive ${q.quote_number}`}
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => archiveMutation.mutate(q.id)}
                  >
                    <Archive className="size-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* New Quotation Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create quotation</DialogTitle>
            <DialogDescription>
              Totals and taxes are recalculated accurately on the server.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setNotice(null);
              createMutation.mutate();
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="q-customer" className="text-xs">
                  Customer name
                </Label>
                <Input
                  id="q-customer"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Gulf Horizon Trading LLC"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-lead" className="text-xs">
                  Link to record (optional)
                </Label>
                <select
                  id="q-lead"
                  value={leadId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setLeadId(id);
                    const found = leadsQuery.data?.find((l) => l.id === id);
                    if (found && !customerName.trim()) {
                      setCustomerName(found.full_name);
                    }
                  }}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                >
                  <option value="">None</option>
                  {(leadsQuery.data ?? []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.full_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-currency" className="text-xs">
                  Currency
                </Label>
                <select
                  id="q-currency"
                  value={currency}
                  onChange={(e) =>
                    setCurrency(e.target.value as "AED" | "INR" | "USD" | "SAR")
                  }
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                >
                  <option value="AED">AED</option>
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                  <option value="SAR">SAR</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-tax" className="text-xs">
                  Tax rule
                </Label>
                <select
                  id="q-tax"
                  value={taxPresetId}
                  onChange={(e) => setTaxPresetId(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                >
                  {TAX_PRESETS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Line items</Label>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => inlineSheetRef.current?.click()}
                  >
                    <FileUp className="size-3" />
                    Import sheet
                  </Button>
                  <input
                    ref={inlineSheetRef}
                    type="file"
                    accept=".csv,.xlsx"
                    onChange={importQuoteItemsFromFile}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      setItems((prev) => [
                        ...prev,
                        { description: "", quantity: "1", unit_price: "" },
                      ])
                    }
                  >
                    <Plus className="size-3" />
                    Add item
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                {items.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-[1fr_72px_110px_32px] gap-2"
                  >
                    <Input
                      placeholder="Service or product"
                      value={row.description}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? { ...it, description: e.target.value }
                              : it
                          )
                        )
                      }
                      required
                    />
                    <Input
                      type="number"
                      min="0.01"
                      step="any"
                      placeholder="Qty"
                      value={row.quantity}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, quantity: e.target.value } : it
                          )
                        )
                      }
                      required
                    />
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Price"
                      value={row.unit_price}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? { ...it, unit_price: e.target.value }
                              : it
                          )
                        )
                      }
                      required
                    />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={items.length <= 1}
                      onClick={() =>
                        setItems((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="size-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col items-end gap-1 rounded-md border border-border bg-muted/25 px-4 py-3 text-xs tabular-nums">
              <div className="flex w-48 justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span>{money(currency, draftSubtotal)}</span>
              </div>
              <div className="flex w-48 justify-between text-muted-foreground">
                <span>{taxPreset.label}</span>
                <span>{money(currency, draftTax)}</span>
              </div>
              <div className="mt-1 flex w-48 justify-between border-t border-border pt-1.5 font-semibold text-foreground">
                <span>Total</span>
                <span>{money(currency, draftTotal)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="q-valid" className="text-xs">
                  Valid until
                </Label>
                <Input
                  id="q-valid"
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-notes" className="text-xs">
                  Payment terms / notes
                </Label>
                <Textarea
                  id="q-notes"
                  rows={1}
                  placeholder="Bank transfer or payment link within 7 days"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={createMutation.isPending}>
                {createMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Create quote
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Mark Paid Proof Dialog */}
      <Dialog
        open={Boolean(payQuote)}
        onOpenChange={(v) => {
          if (!v) setPayQuote(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record payment proof</DialogTitle>
            <DialogDescription>
              Mark {payQuote?.quote_number} as paid and log a reference number.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="pay-ref" className="text-xs">
              Transfer / UPI / cheque reference
            </Label>
            <Input
              id="pay-ref"
              placeholder="e.g., ENBD-TRX-88412 or UPI ref"
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPayQuote(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!payQuote || updateMutation.isPending}
              onClick={() =>
                payQuote &&
                updateMutation.mutate({
                  id: payQuote.id,
                  status: "paid",
                  payment_reference: payRef,
                })
              }
            >
              Confirm paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Printable PDF Preview Dialog */}
      <Dialog
        open={Boolean(printQuote)}
        onOpenChange={(v) => {
          if (!v) setPrintQuote(null);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          {printQuote && (
            <div className="space-y-5">
              {savedTemplate.letterhead_data_url && (
                <div className="overflow-hidden rounded-md border border-border bg-white p-1">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={savedTemplate.letterhead_data_url}
                    alt="Company letterhead"
                    className="max-h-24 w-full object-contain"
                  />
                </div>
              )}

              <div className="flex items-start justify-between gap-4 border-b border-border pr-8 pb-4">
                <div className="flex items-start gap-3">
                  {savedTemplate.logo_data_url && (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={savedTemplate.logo_data_url}
                      alt="Company logo"
                      className="size-10 rounded object-contain"
                    />
                  )}
                  <div>
                    <h3 className="text-lg font-semibold text-foreground">
                      {savedTemplate.company_display_name ||
                        me?.tenant.name ||
                        "ModuIQ Workspace"}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Quotation · {printQuote.quote_number}
                    </p>
                    {savedTemplate.tax_reg_no && (
                      <p className="font-mono text-[10px] text-muted-foreground">
                        TRN / GSTIN: {savedTemplate.tax_reg_no}
                      </p>
                    )}
                    {savedTemplate.company_address && (
                      <p className="text-[11px] text-muted-foreground">
                        {savedTemplate.company_address}
                      </p>
                    )}
                  </div>
                </div>
                <div className="text-right text-xs">
                  <p className="font-medium text-foreground">
                    {printQuote.customer_name}
                  </p>
                  <p className="text-muted-foreground capitalize">
                    Status: {printQuote.status}
                  </p>
                  {printQuote.valid_until && (
                    <p className="text-muted-foreground">
                      Valid until: {printQuote.valid_until}
                    </p>
                  )}
                </div>
              </div>

              <div className="divide-y divide-border border-b border-border text-xs">
                <div className="grid grid-cols-[1fr_70px_100px_100px] py-2 font-medium text-muted-foreground">
                  <span>Description</span>
                  <span className="text-right">Qty</span>
                  <span className="text-right">Unit price</span>
                  <span className="text-right">Amount</span>
                </div>
                {(printQuote.line_items ?? []).map((item, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-[1fr_70px_100px_100px] py-2.5 tabular-nums"
                  >
                    <span>{item.description}</span>
                    <span className="text-right">{item.quantity}</span>
                    <span className="text-right">
                      {item.unit_price.toFixed(2)}
                    </span>
                    <span className="text-right font-medium">
                      {(item.line_total ?? item.quantity * item.unit_price).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-col items-end gap-1 text-xs tabular-nums">
                <div className="flex w-52 justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span>{money(printQuote.currency, printQuote.subtotal)}</span>
                </div>
                <div className="flex w-52 justify-between text-muted-foreground">
                  <span>{printQuote.tax_label}</span>
                  <span>{money(printQuote.currency, printQuote.tax_amount)}</span>
                </div>
                <div className="mt-1 flex w-52 justify-between border-t border-border pt-1.5 text-sm font-semibold text-foreground">
                  <span>Total</span>
                  <span>{money(printQuote.currency, printQuote.total_amount)}</span>
                </div>
              </div>

              {printQuote.payment_reference && (
                <p className="rounded-md bg-muted/40 px-3 py-2 font-mono text-[11px] text-foreground">
                  Payment reference: {printQuote.payment_reference}
                </p>
              )}

              {savedTemplate.bank_details && (
                <p className="rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-[11px] text-foreground/90">
                  {savedTemplate.bank_details}
                </p>
              )}

              {(printQuote.notes || savedTemplate.footer_terms) && (
                <p className="text-xs text-muted-foreground">
                  {printQuote.notes || savedTemplate.footer_terms}
                </p>
              )}

              <DialogFooter className="print:hidden">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => downloadQuoteCsv(printQuote)}
                >
                  <Download className="size-3.5" />
                  Download CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPrintQuote(null)}
                >
                  Close
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => window.print()}
                >
                  <Printer className="size-3.5" />
                  Print / Save PDF
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <QuoteTemplateDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        initial={savedTemplate}
      />
    </div>
  );
}
