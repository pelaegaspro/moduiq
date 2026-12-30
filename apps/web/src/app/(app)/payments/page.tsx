"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
} from "lucide-react";
import { ProviderLogo } from "@/components/connectors/provider-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  connectPaymentGateway,
  createPaymentLink,
  disconnectPaymentGateway,
  listPaymentGateways,
  listPaymentLinks,
  listPaymentTransactions,
  markPaymentLinkPaid,
  paymentGatewayCallback,
  syncPaymentGateway,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

interface ProviderSpec {
  id: string;
  name: string;
  region: string;
  summary: string;
}

const PROVIDERS: ProviderSpec[] = [
  { id: "stripe", name: "Stripe", region: "Global", summary: "Cards, Apple Pay, Google Pay" },
  { id: "tabby", name: "Tabby", region: "UAE / GCC", summary: "Split in 4 interest-free" },
  { id: "cashfree", name: "Cashfree", region: "India", summary: "UPI, cards, instant settlement" },
  { id: "razorpay", name: "Razorpay", region: "India", summary: "Checkout, UPI, subscriptions" },
  { id: "paytabs", name: "PayTabs", region: "MENA", summary: "Local cards, Mada, hosted links" },
  { id: "telr", name: "Telr", region: "UAE", summary: "Merchant acquiring, payment links" },
];

type PaymentsTab = "links" | "transactions" | "connections";

export default function PaymentsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = React.useState<PaymentsTab>("links");
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const [connectingId, setConnectingId] = React.useState<string | null>(null);
  const [syncingId, setSyncingId] = React.useState<string | null>(null);
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [provider, setProvider] = React.useState("stripe");
  const [title, setTitle] = React.useState("");
  const [customerName, setCustomerName] = React.useState("");
  const [currency, setCurrency] = React.useState("AED");
  const [amount, setAmount] = React.useState("");
  const [copiedId, setCopiedId] = React.useState<string | null>(null);

  const gatewaysQ = useQuery({ queryKey: ["payment-gateways"], queryFn: listPaymentGateways });
  const linksQ = useQuery({ queryKey: ["payment-links"], queryFn: listPaymentLinks });
  const txnsQ = useQuery({ queryKey: ["payment-transactions"], queryFn: listPaymentTransactions });

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const prov = params.get("connected");
    const code = params.get("code");
    if (!prov || !code) return;
    setTab("connections");
    void paymentGatewayCallback(prov, code)
      .then((res) => {
        setStatusMsg(res.message);
        void qc.invalidateQueries({ queryKey: ["payment-gateways"] });
        void qc.invalidateQueries({ queryKey: ["payment-transactions"] });
      })
      .catch((err: unknown) => {
        setStatusMsg(err instanceof Error ? err.message : "OAuth callback failed.");
      })
      .finally(() => {
        window.history.replaceState({}, "", "/payments");
      });
  }, [qc]);

  const syncMut = useMutation({
    mutationFn: (p: string) => {
      setSyncingId(p);
      return syncPaymentGateway(p);
    },
    onSuccess: (res) => {
      setStatusMsg(res.message);
      void qc.invalidateQueries({ queryKey: ["payment-gateways"] });
      void qc.invalidateQueries({ queryKey: ["payment-transactions"] });
    },
    onError: (err: Error) => setStatusMsg(err.message),
    onSettled: () => setSyncingId(null),
  });

  const connectMut = useMutation({
    mutationFn: (p: string) => {
      setConnectingId(p);
      return connectPaymentGateway(p);
    },
    onSuccess: (res) => {
      setStatusMsg(res.message);
      void qc.invalidateQueries({ queryKey: ["payment-gateways"] });
      if (res.redirect_url) {
        window.open(res.redirect_url, "_blank", "noopener,noreferrer");
      }
    },
    onSettled: () => setConnectingId(null),
  });

  const disconnectMut = useMutation({
    mutationFn: (p: string) => disconnectPaymentGateway(p),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["payment-gateways"] }),
  });

  const createLinkMut = useMutation({
    mutationFn: () =>
      createPaymentLink({
        provider,
        title: title.trim(),
        customer_name: customerName.trim(),
        currency,
        amount: Number(amount),
      }),
    onSuccess: () => {
      setLinkOpen(false);
      setTitle("");
      setCustomerName("");
      setAmount("");
      setTab("links");
      void qc.invalidateQueries({ queryKey: ["payment-links"] });
    },
  });

  const markPaidMut = useMutation({
    mutationFn: (id: string) => markPaymentLinkPaid(id),
    onSuccess: () => {
      setStatusMsg("Payment marked as paid.");
      void qc.invalidateQueries({ queryKey: ["payment-links"] });
    },
  });

  const gwMap = new Map((gatewaysQ.data ?? []).map((g) => [g.provider, g]));
  const connectedCount = PROVIDERS.filter((p) => gwMap.get(p.id)?.status === "connected").length;
  const links = linksQ.data ?? [];
  const totalPaid = links.filter((l) => l.status === "paid").reduce((s, l) => s + l.amount, 0);
  const pendingCount = links.filter((l) => l.status === "pending").length;

  return (
    <div className="space-y-5">
      {/* Clean Editorial Header */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight">Payments</h2>
            <p className="text-xs text-muted-foreground">
              Manage hosted payment links and authorized gateways.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setLinkOpen(true)}>
              <Plus className="size-3.5" /> New payment link
            </Button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Collected</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums text-emerald-400">
              {currency} {totalPaid.toLocaleString()}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Payment links</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">{links.length}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Pending links</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">{pendingCount}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-muted-foreground">Connected gateways</div>
            <div className="text-xl font-semibold tracking-tight tabular-nums">
              {connectedCount} / {PROVIDERS.length}
            </div>
          </div>
        </div>
      </div>

      {/* Tab Bar */}
      <div className="inline-flex rounded-lg border border-border bg-muted/70 p-1">
        {(
          [
            { key: "links", label: `Payment links (${links.length})`, icon: Link2 },
            { key: "transactions", label: `Transactions (${(txnsQ.data ?? []).length})`, icon: RefreshCw },
            { key: "connections", label: `Payment connections (${connectedCount}/${PROVIDERS.length})`, icon: PlugZap },
          ] as Array<{ key: PaymentsTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="size-3.5" /> {item.label}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="size-4 shrink-0" /> {statusMsg}
        </div>
      )}

      {/* TAB 1: Payment Links */}
      {tab === "links" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold">Payment links</CardTitle>
            <CardDescription className="text-xs">
              Share hosted checkout URLs over WhatsApp or email.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {links.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 border-t border-border py-12 text-center text-xs text-muted-foreground">
                <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                  <Link2 className="size-4 text-muted-foreground" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium text-foreground">No payment links yet</div>
                  <p>Create a link to collect deposits or invoices from any customer.</p>
                </div>
                <Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setLinkOpen(true)}>
                  <Plus className="size-3.5" /> New payment link
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Title</th>
                      <th className="px-4 py-2.5 font-medium">Customer</th>
                      <th className="px-4 py-2.5 font-medium">Gateway</th>
                      <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {links.map((l) => (
                      <tr key={l.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-medium">{l.title}</td>
                        <td className="px-4 py-3 text-muted-foreground">{l.customer_name || "—"}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-2 capitalize">
                            <ProviderLogo provider={l.provider} className="size-5 rounded p-0.5" />
                            {l.provider}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">
                          {l.currency} {l.amount.toLocaleString()}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={l.status === "paid" ? "default" : "secondary"}
                            className="text-[11px] capitalize"
                          >
                            {l.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7 rounded-lg"
                              onClick={() => {
                                void navigator.clipboard.writeText(l.checkout_url);
                                setCopiedId(l.id);
                                setTimeout(() => setCopiedId(null), 1500);
                              }}
                              aria-label="Copy checkout URL"
                            >
                              {copiedId === l.id ? (
                                <Check className="size-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="size-3.5" />
                              )}
                            </Button>
                            {l.status === "pending" && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 rounded-lg text-xs"
                                onClick={() => markPaidMut.mutate(l.id)}
                              >
                                Mark paid
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: Live Synced Transactions */}
      {tab === "transactions" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold">Synced transactions</CardTitle>
            <CardDescription className="text-xs">
              Live charges and orders pulled from your connected payment gateways.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {(txnsQ.data ?? []).length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 border-t border-border py-12 text-center text-xs text-muted-foreground">
                <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                  <RefreshCw className="size-4 text-muted-foreground" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium text-foreground">No synced transactions yet</div>
                  <p>Connect a gateway and click Sync to pull live charges and balances.</p>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Reference</th>
                      <th className="px-4 py-2.5 font-medium">Customer</th>
                      <th className="px-4 py-2.5 font-medium">Gateway</th>
                      <th className="px-4 py-2.5 font-medium">Method</th>
                      <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(txnsQ.data ?? []).map((tx) => (
                      <tr key={tx.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono text-[11px]">{tx.external_id}</td>
                        <td className="px-4 py-3 text-muted-foreground">{tx.customer_name || tx.customer_email || "—"}</td>
                        <td className="px-4 py-3 capitalize">{tx.provider}</td>
                        <td className="px-4 py-3 capitalize text-muted-foreground">{tx.method}</td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums">{tx.currency} {tx.amount.toLocaleString()}</td>
                        <td className="px-4 py-3">
                          <Badge variant={tx.status === "succeeded" || tx.status === "paid" || tx.status === "captured" ? "default" : "secondary"} className="text-[11px] capitalize">
                            {tx.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: Clean Payment Connections List */}
      {tab === "connections" && (
        <Card className="overflow-hidden">
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="text-sm font-semibold">Payment connections</CardTitle>
            <CardDescription className="text-xs">
              Authorize a gateway once to generate hosted checkout links.
            </CardDescription>
          </CardHeader>
          <div className="divide-y divide-border">
            {PROVIDERS.map((p) => {
              const gw = gwMap.get(p.id);
              const status = gw?.status ?? "disconnected";
              const isBusy = connectingId === p.id;
              return (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-muted/25"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="flex h-10 w-20 shrink-0 items-center justify-center">
                      <ProviderLogo
                        provider={p.id}
                        className={
                          p.id === "stripe" || p.id === "razorpay" || p.id === "paytabs"
                            ? "size-10 rounded-lg p-1.5"
                            : "h-10 w-20 rounded-lg px-2 py-1.5"
                        }
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">{p.name}</span>
                        <Badge variant="outline" className="text-[11px] font-normal">
                          {p.region}
                        </Badge>
                        {status === "connected" && (
                          <Badge className="bg-emerald-500/15 text-[11px] text-emerald-400 ring-emerald-500/30">
                            Connected
                          </Badge>
                        )}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {status === "connected" && gw?.last_synced_at
                          ? `Available: ${gw.balance_currency} ${gw.balance_available.toLocaleString()} · Pending: ${gw.balance_pending.toLocaleString()} · Synced ${new Date(gw.last_synced_at).toLocaleTimeString()}`
                          : p.summary}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {status === "connected" ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 rounded-lg text-xs"
                          disabled={syncingId === p.id}
                          onClick={() => syncMut.mutate(p.id)}
                        >
                          <RefreshCw className={cn("size-3.5", syncingId === p.id && "animate-spin")} />
                          {syncingId === p.id ? "Syncing…" : "Sync"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          onClick={() => {
                            setProvider(p.id);
                            setLinkOpen(true);
                          }}
                        >
                          New link
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 text-xs text-muted-foreground hover:text-destructive"
                          onClick={() => disconnectMut.mutate(p.id)}
                        >
                          Disconnect
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 text-xs"
                        disabled={isBusy}
                        onClick={() => connectMut.mutate(p.id)}
                      >
                        {isBusy ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <ExternalLink className="size-3.5" />
                        )}
                        {isBusy ? "Connecting…" : "Connect"}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New payment link</DialogTitle>
            <DialogDescription>
              Generate a hosted checkout link to share on WhatsApp or email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Title</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Annual Plan Deposit"
              />
            </div>
            <div className="space-y-1">
              <Label>Customer name</Label>
              <Input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Sara Al Mansoori"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>Gateway</Label>
                <Select value={provider} onValueChange={(v) => v && setProvider(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue>
                      {PROVIDERS.find((p) => p.id === provider)?.name ?? provider}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {PROVIDERS.map((p) => (
                      <SelectItem key={p.id} value={p.id} className="text-xs">
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Currency</Label>
                <Select value={currency} onValueChange={(v) => v && setCurrency(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AED" className="text-xs">AED</SelectItem>
                    <SelectItem value="INR" className="text-xs">INR</SelectItem>
                    <SelectItem value="USD" className="text-xs">USD</SelectItem>
                    <SelectItem value="EUR" className="text-xs">EUR</SelectItem>
                    <SelectItem value="SAR" className="text-xs">SAR</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Amount</Label>
                <Input
                  type="number"
                  min={1}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="2500"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!title.trim() || !amount || createLinkMut.isPending}
              onClick={() => createLinkMut.mutate()}
            >
              {createLinkMut.isPending ? "Creating…" : "Create link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
