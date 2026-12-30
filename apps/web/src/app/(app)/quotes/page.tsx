"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  CheckCircle2,
  Download,
  FileText,
  FileUp,
  Loader2,
  Plus,
  Printer,
  Search,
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
import { DatePicker } from "@/components/ui/date-picker";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  const [statusFilter, setStatusFilter] = React.useState<"all" | QuotationDto["status"]>("all");
  const [currencyFilter, setCurrencyFilter] = React.useState<string>("ALL");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedQuoteId, setSelectedQuoteId] = React.useState<string | null>(null);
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
  const paidCount = quotes.filter((q) => q.status === "paid").length;
  const conversionRate =
    quotes.length > 0 ? ((paidCount / quotes.length) * 100).toFixed(1) : "0.0";

  const filteredQuotes = React.useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    return quotes.filter((q) => {
      if (statusFilter !== "all" && q.status !== statusFilter) return false;
      if (currencyFilter !== "ALL" && q.currency !== currencyFilter) return false;
      if (
        qLower &&
        !q.quote_number.toLowerCase().includes(qLower) &&
        !q.customer_name.toLowerCase().includes(qLower) &&
        !(q.payment_reference ?? "").toLowerCase().includes(qLower)
      ) {
        return false;
      }
      return true;
    });
  }, [quotes, statusFilter, currencyFilter, searchQuery]);

  const selectedQuote = React.useMemo(() => {
    if (!selectedQuoteId) return filteredQuotes[0] ?? null;
    return filteredQuotes.find((q) => q.id === selectedQuoteId) ?? filteredQuotes[0] ?? null;
  }, [filteredQuotes, selectedQuoteId]);

  function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase();
    return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
  }

  function statusBadge(status: QuotationDto["status"]) {
    if (status === "paid") {
      return (
        <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          Paid
        </span>
      );
    }
    if (status === "sent") {
      return (
        <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-400">
          Sent
        </span>
      );
    }
    if (status === "cancelled") {
      return (
        <span className="inline-flex items-center rounded-md border border-border bg-muted/30 px-2 py-0.5 text-xs font-normal text-muted-foreground">
          Cancelled
        </span>
      );
    }
    return (
      <span className="inline-flex items-center rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-foreground">
        Draft
      </span>
    );
  }

  const STATUS_TABS: Array<{ key: "all" | QuotationDto["status"]; label: string }> = [
    { key: "all", label: "All" },
    { key: "draft", label: "Draft" },
    { key: "sent", label: "Sent" },
    { key: "paid", label: "Paid" },
    { key: "cancelled", label: "Cancelled" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex flex-wrap items-center gap-4">
          <Tabs
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "all" | QuotationDto["status"])}
          >
            <TabsList variant="line">
              {STATUS_TABS.map((t) => (
                <TabsTrigger key={t.key} value={t.key} className="text-xs">
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="hidden items-center gap-3 text-xs text-muted-foreground tabular-nums lg:flex">
            <span>{quotes.length} quotes</span>
            <span>Open {money("AED", totalOpen)}</span>
            <span>Paid {money("AED", totalPaid)}</span>
            {quotes.length > 0 && <span>{conversionRate}% paid</span>}
          </div>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setTemplateOpen(true)}
            >
              <Settings2 className="size-3.5" />
              Template
            </Button>
            <Button
              size="sm"
              className="h-8 gap-1.5 rounded-lg text-xs"
              onClick={openNewQuoteDialog}
            >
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
              ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              : "rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          {notice.text}
        </div>
      )}

      {/* Filter Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search quote number or customer…"
              className="h-9 w-64 rounded-lg pl-8 text-xs"
            />
          </div>
          <Select
            value={currencyFilter}
            onValueChange={(v) => v && setCurrencyFilter(String(v))}
          >
            <SelectTrigger aria-label="Currency filter" className="h-9 w-[140px] rounded-lg bg-card text-xs">
              <SelectValue>
                {currencyFilter === "ALL" ? "All currencies" : currencyFilter}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL" className="text-xs">All currencies</SelectItem>
              <SelectItem value="AED" className="text-xs">AED</SelectItem>
              <SelectItem value="INR" className="text-xs">INR</SelectItem>
              <SelectItem value="USD" className="text-xs">USD</SelectItem>
              <SelectItem value="SAR" className="text-xs">SAR</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </section>

      {/* Production Data Table */}
      {quotesQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-xl border border-border bg-card py-14 text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading quotations…
        </div>
      ) : quotes.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card py-14 text-center">
          <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
            <FileText className="size-5 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">No quotations yet</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Create your first VAT or GST quote to share as PDF and track payment status.
            </p>
          </div>
          {canWrite && (
            <Button
              variant="outline"
              size="sm"
              className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
              onClick={openNewQuoteDialog}
            >
              <Plus className="size-3.5" />
              Create first quote
            </Button>
          )}
        </div>
      ) : filteredQuotes.length === 0 ? (
        <div className="rounded-xl border border-border bg-card py-12 text-center text-xs text-muted-foreground">
          No quotes match your current filters.
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                  <th className="px-4 py-3">Quote #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Tax preset</th>
                  <th className="px-4 py-3">Valid until</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredQuotes.map((q) => {
                  const isSelected = selectedQuote?.id === q.id;
                  return (
                    <tr
                      key={q.id}
                      onClick={() => setSelectedQuoteId(q.id)}
                      className={
                        isSelected
                          ? "cursor-pointer bg-muted/40 transition-colors"
                          : "cursor-pointer transition-colors hover:bg-muted/25"
                      }
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-medium text-foreground tabular-nums">
                        {q.quote_number}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-muted/60 text-[11px] font-semibold text-foreground">
                            {initials(q.customer_name)}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-foreground">
                              {q.customer_name}
                            </p>
                            {q.payment_reference && (
                              <p className="truncate font-mono text-[11px] text-muted-foreground">
                                Ref: {q.payment_reference}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">{statusBadge(q.status)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                        {q.tax_label}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {q.valid_until ? q.valid_until.slice(0, 10) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs font-semibold text-foreground tabular-nums">
                        {money(q.currency, q.total_amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div
                          className="inline-flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="Export CSV"
                            aria-label={`Export ${q.quote_number} CSV`}
                            className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
                            onClick={() => downloadQuoteCsv(q)}
                          >
                            <Download className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="View / Print PDF"
                            aria-label={`Print ${q.quote_number} PDF`}
                            className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
                            onClick={() => setPrintQuote(q)}
                          >
                            <Printer className="size-3.5" />
                          </Button>
                          {canWrite && q.status === "draft" && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="Mark sent"
                              aria-label={`Mark ${q.quote_number} sent`}
                              disabled={updateMutation.isPending}
                              className="size-7 rounded-lg text-muted-foreground hover:text-sky-500"
                              onClick={() =>
                                updateMutation.mutate({ id: q.id, status: "sent" })
                              }
                            >
                              <Send className="size-3.5" />
                            </Button>
                          )}
                          {canWrite && (q.status === "draft" || q.status === "sent") && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="Mark paid"
                              aria-label={`Mark ${q.quote_number} paid`}
                              className="size-7 rounded-lg text-muted-foreground hover:text-emerald-500"
                              onClick={() => {
                                setPayQuote(q);
                                setPayRef("");
                              }}
                            >
                              <CheckCircle2 className="size-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="Archive quote"
                              aria-label={`Archive ${q.quote_number}`}
                              className="size-7 rounded-lg text-muted-foreground hover:text-destructive"
                              onClick={() => archiveMutation.mutate(q.id)}
                            >
                              <Archive className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-border/70 bg-muted/20 px-4 py-2.5 text-[11px] text-muted-foreground tabular-nums">
            <span>
              Showing {filteredQuotes.length} of {quotes.length}{" "}
              {quotes.length === 1 ? "quote" : "quotes"}
            </span>
            {currencyFilter !== "ALL" && <span>Filtered by {currencyFilter}</span>}
          </div>
        </section>
      )}

      {/* Selected Quote Quick-Action Strip */}
      {selectedQuote && (
        <section className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card px-5 py-3.5 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
              {selectedQuote.quote_number}
            </span>
            <span className="h-3.5 w-px bg-border" />
            <span className="truncate text-xs font-medium text-foreground">
              {selectedQuote.customer_name}
            </span>
            {statusBadge(selectedQuote.status)}
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {selectedQuote.line_items.length}{" "}
              {selectedQuote.line_items.length === 1 ? "item" : "items"} ·{" "}
              {money(selectedQuote.currency, selectedQuote.total_amount)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => downloadQuoteCsv(selectedQuote)}
            >
              <Download className="size-3.5" />
              Export CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setPrintQuote(selectedQuote)}
            >
              <Printer className="size-3.5" />
              Print PDF
            </Button>
            {canWrite && (selectedQuote.status === "draft" || selectedQuote.status === "sent") && (
              <Button
                size="sm"
                className="h-8 gap-1.5 rounded-lg text-xs"
                onClick={() => {
                  setPayQuote(selectedQuote);
                  setPayRef("");
                }}
              >
                <CheckCircle2 className="size-3.5" />
                Record payment
              </Button>
            )}
          </div>
        </section>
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
                <Select
                  value={leadId || "__none__"}
                  onValueChange={(val) => {
                    const id = !val || val === "__none__" ? "" : String(val);
                    setLeadId(id);
                    const found = leadsQuery.data?.find((l) => l.id === id);
                    if (found && !customerName.trim()) {
                      setCustomerName(found.full_name);
                    }
                  }}
                >
                  <SelectTrigger id="q-lead" className="h-9 w-full rounded-lg bg-background text-xs">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__" className="text-xs">None</SelectItem>
                    {(leadsQuery.data ?? []).map((l) => (
                      <SelectItem key={l.id} value={l.id} className="text-xs">
                        {l.full_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-currency" className="text-xs">
                  Currency
                </Label>
                <Select
                  value={currency}
                  onValueChange={(v) =>
                    v && setCurrency(v as "AED" | "INR" | "USD" | "SAR")
                  }
                >
                  <SelectTrigger id="q-currency" className="h-9 w-full rounded-lg bg-background text-xs">
                    <SelectValue>{currency}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AED" className="text-xs">AED</SelectItem>
                    <SelectItem value="INR" className="text-xs">INR</SelectItem>
                    <SelectItem value="USD" className="text-xs">USD</SelectItem>
                    <SelectItem value="SAR" className="text-xs">SAR</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="q-tax" className="text-xs">
                  Tax rule
                </Label>
                <Select
                  value={taxPresetId}
                  onValueChange={(v) => v && setTaxPresetId(String(v))}
                >
                  <SelectTrigger id="q-tax" className="h-9 w-full rounded-lg bg-background text-xs">
                    <SelectValue>
                      {TAX_PRESETS.find((t) => t.id === taxPresetId)?.label ?? "Tax rule"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {TAX_PRESETS.map((t) => (
                      <SelectItem key={t.id} value={t.id} className="text-xs">
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                <DatePicker
                  id="q-valid"
                  value={validUntil}
                  placeholder="Pick expiry date"
                  onChange={setValidUntil}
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
