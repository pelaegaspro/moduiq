"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  CheckCheck,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  Plug,
  Plus,
  Search,
  Send,
  Settings2,
  Unplug,
  Users,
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
import { fetchTeam } from "@/lib/api-client";
import {
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppConnection,
  listWhatsAppConversations,
  listWhatsAppMessages,
  sendWhatsAppMessage,
} from "@/lib/whatsapp-client";
import { cn } from "@/lib/utils";

const META_APP_ID = (process.env.NEXT_PUBLIC_META_APP_ID ?? "").trim();

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function WhatsAppInboxPage() {
  const queryClient = useQueryClient();
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  const [selectedPhone, setSelectedPhone] = React.useState<string>("");
  const [selectedName, setSelectedName] = React.useState<string>("");
  const [search, setSearch] = React.useState("");
  const [draft, setDraft] = React.useState("");

  // Connect dialog state
  const [connectOpen, setConnectOpen] = React.useState(false);
  const [phoneNumberId, setPhoneNumberId] = React.useState("");
  const [wabaId, setWabaId] = React.useState("");
  const [displayPhone, setDisplayPhone] = React.useState("");
  const [accessToken, setAccessToken] = React.useState("");
  const [connectError, setConnectError] = React.useState<string | null>(null);
  const [copiedField, setCopiedField] = React.useState<string | null>(null);

  // New conversation dialog
  const [newChatOpen, setNewChatOpen] = React.useState(false);
  const [newPhone, setNewPhone] = React.useState("");
  const [newName, setNewName] = React.useState("");

  const connQuery = useQuery({
    queryKey: ["whatsapp-connection"],
    queryFn: getWhatsAppConnection,
  });

  const teamQuery = useQuery({
    queryKey: ["team"],
    queryFn: () => fetchTeam().catch(() => null),
  });

  const activeSeats = teamQuery.data?.active_members ?? 1;
  const seatLimit = teamQuery.data?.seat_limit ?? activeSeats;

  const convosQuery = useQuery({
    queryKey: ["whatsapp-conversations"],
    queryFn: listWhatsAppConversations,
    refetchInterval: 6000,
  });

  const messagesQuery = useQuery({
    queryKey: ["whatsapp-messages", selectedPhone],
    queryFn: () => listWhatsAppMessages(selectedPhone),
    enabled: Boolean(selectedPhone),
    refetchInterval: 4000,
  });

  const conn = connQuery.data;
  const convos = convosQuery.data ?? [];
  const messages = messagesQuery.data ?? [];

  React.useEffect(() => {
    if (!selectedPhone && convos.length > 0) {
      setSelectedPhone(convos[0]!.contact_phone);
      setSelectedName(convos[0]!.contact_name ?? "");
    }
  }, [convos, selectedPhone]);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, selectedPhone]);

  const connectMut = useMutation({
    mutationFn: (payload: {
      mode: "cloud_api" | "meta_oauth" | "sandbox";
      phone_number_id: string;
      waba_id?: string;
      display_phone?: string;
      access_token?: string;
    }) => connectWhatsApp(payload),
    onSuccess: () => {
      setConnectError(null);
      setAccessToken("");
      setConnectOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-connection"] });
    },
    onError: (err) => {
      setConnectError(err instanceof Error ? err.message : "Connection failed.");
    },
  });

  const disconnectMut = useMutation({
    mutationFn: disconnectWhatsApp,
    onSuccess: () => {
      setConnectOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-connection"] });
    },
  });

  const sendMut = useMutation({
    mutationFn: () =>
      sendWhatsAppMessage({
        to: selectedPhone,
        contact_name: selectedName || undefined,
        body: draft.trim(),
      }),
    onSuccess: () => {
      setDraft("");
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-messages", selectedPhone] });
      void queryClient.invalidateQueries({ queryKey: ["whatsapp-conversations"] });
    },
  });

  function copyValue(key: string, val: string) {
    void navigator.clipboard.writeText(val);
    setCopiedField(key);
    setTimeout(() => setCopiedField(null), 1600);
  }

  function handleMetaOneClick() {
    if (META_APP_ID) {
      const redirectUri = `${window.location.origin}/inbox`;
      const oauthUrl = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${encodeURIComponent(
        META_APP_ID
      )}&redirect_uri=${encodeURIComponent(
        redirectUri
      )}&scope=whatsapp_business_management,whatsapp_business_messaging&response_type=token`;
      window.open(oauthUrl, "_blank", "noopener,noreferrer");
      return;
    }
    setConnectOpen(true);
  }

  const filteredConvos = convos.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.contact_phone.toLowerCase().includes(q) ||
      (c.contact_name ?? "").toLowerCase().includes(q) ||
      c.last_message.toLowerCase().includes(q)
    );
  });

  return (
    <div className="-mx-4 -mt-4 flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden bg-background sm:-mx-6 sm:-mt-6">
      {/* Top Bar with 1-Click Connect */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/50 px-5">
        <div className="flex items-center gap-2.5">
          <MessageCircle className="size-4 text-emerald-500" />
          <h1 className="text-sm font-semibold text-foreground">
            WhatsApp Business Inbox
          </h1>
          {conn?.connected ? (
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              {conn.mode === "sandbox" ? "Sandbox Connected" : "Connected"}
              {conn.display_phone ? ` · ${conn.display_phone}` : ""}
            </span>
          ) : (
            <span className="rounded-md border border-border bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              Not connected
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {conn?.connected ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setNewChatOpen(true)}
              >
                <Plus className="size-3.5" />
                New chat
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setConnectOpen(true)}
              >
                <Settings2 className="size-3.5" />
                Settings
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              className="h-8 gap-1.5 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
              onClick={handleMetaOneClick}
            >
              <MessageCircle className="size-3.5" />
              1-Click Connect WhatsApp
            </Button>
          )}
        </div>
      </header>

      {/* Main Split View */}
      <div className="flex min-h-0 flex-1">
        {/* Left Thread List */}
        <aside className="flex w-72 shrink-0 flex-col border-r border-border bg-card/30 sm:w-80">
          <div className="border-b border-border p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search phone or message…"
                className="h-8 rounded-lg pl-8 text-xs"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {convosQuery.isLoading ? (
              <div className="flex items-center gap-2 p-4 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Loading conversations…
              </div>
            ) : filteredConvos.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                {conn?.connected
                  ? "No chats yet. Start a new chat or wait for an inbound webhook message."
                  : "Connect WhatsApp Business above to start receiving and replying to customer messages."}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredConvos.map((c) => {
                  const active = selectedPhone === c.contact_phone;
                  return (
                    <li key={c.contact_phone}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPhone(c.contact_phone);
                          setSelectedName(c.contact_name ?? "");
                        }}
                        className={cn(
                          "w-full px-4 py-3 text-left transition-colors",
                          active ? "bg-muted/70" : "hover:bg-muted/40"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-foreground">
                            {c.contact_name || c.contact_phone}
                          </span>
                          <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                            {formatTime(c.last_at)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {c.last_direction === "outbound" ? "You: " : ""}
                          {c.last_message}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* Right Conversation Pane */}
        <section className="flex min-w-0 flex-1 flex-col">
          {!conn?.connected ? (
            <div className="flex-1 overflow-y-auto px-6 py-8">
              <div className="mx-auto max-w-2xl space-y-6">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                    <Users className="size-3" />
                    {activeSeats} active {activeSeats === 1 ? "seat" : "seats"} · {seatLimit} limit
                  </div>
                  <h2 className="text-xl font-semibold tracking-tight text-foreground">
                    Choose how to connect WhatsApp Business
                  </h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Before connecting, review the setup options below based on your workspace seat count.
                  </p>
                </div>

                {/* Two Setup Options */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2 rounded-xl border border-border bg-card p-4">
                    <div className="text-xs font-semibold text-foreground">
                      1 Shared Company Number
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Customers message one verified brand number; conversations are assigned across your{" "}
                      <span className="font-medium text-foreground tabular-nums">
                        {activeSeats} CRM {activeSeats === 1 ? "user" : "users"}
                      </span>
                      . Best for keeping chat history owned by the company.
                    </p>
                  </div>

                  <div className="space-y-2 rounded-xl border border-border bg-card p-4">
                    <div className="text-xs font-semibold text-foreground">
                      1 Number per User (up to {seatLimit})
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Each sales rep connects their own WhatsApp Business number under your 1 Master Meta App. Reps see their own chats; Owners can view all numbers.
                    </p>
                  </div>
                </div>

                {/* Step-by-step Instructions */}
                <div className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-4 text-xs">
                  <div className="font-medium text-foreground">
                    Setup instructions (Meta Cloud API)
                  </div>
                  <ol className="list-inside list-decimal space-y-1 text-[11px] leading-relaxed text-muted-foreground">
                    <li>Create an app at Meta Developers and add the <strong>WhatsApp</strong> product.</li>
                    <li>Copy your <strong>Phone Number ID</strong> and <strong>Permanent Access Token</strong>.</li>
                    <li>Paste them into ModuIQ below — we auto-generate your webhook Verify Token.</li>
                  </ol>
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <Button
                      size="sm"
                      className="h-8 gap-1.5 bg-emerald-600 px-3.5 text-xs text-white hover:bg-emerald-700"
                      onClick={handleMetaOneClick}
                    >
                      <MessageCircle className="size-3.5" />
                      Connect with Meta
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-3 text-xs"
                      onClick={() => setConnectOpen(true)}
                    >
                      Enter Cloud API keys
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-3 text-xs text-muted-foreground hover:text-foreground"
                      disabled={connectMut.isPending}
                      onClick={() =>
                        connectMut.mutate({
                          mode: "sandbox",
                          phone_number_id: "sandbox_local",
                          display_phone: "Sandbox Test",
                        })
                      }
                    >
                      Try Sandbox Mode
                    </Button>
                  </div>
                </div>

                {/* MCP Suggestion when Owner hasn't created Meta App */}
                <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Plug className="size-4" />
                    </span>
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold text-foreground">
                        Don&apos;t have a Meta Developer App yet? Use WhatsApp MCP / Meta MCP
                      </div>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        If your owner hasn&apos;t set up Meta Cloud API credentials yet, connect a <strong>WhatsApp MCP</strong> or <strong>Meta MCP</strong> server through ModuIQ MCP so Shiba and AI agents can read threads, check leads, and automate replies once linked.
                      </p>
                    </div>
                  </div>
                  <Link
                    href="/settings/mcp"
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-3 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    Open MCP Settings
                    <ArrowRight className="size-3" />
                  </Link>
                </div>
              </div>
            </div>
          ) : !selectedPhone ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center text-xs text-muted-foreground">
              <p>Select a conversation on the left or start a new WhatsApp chat.</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3 h-8 gap-1.5 text-xs"
                onClick={() => setNewChatOpen(true)}
              >
                <Plus className="size-3.5" />
                New chat
              </Button>
            </div>
          ) : (
            <>
              <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    {selectedName || selectedPhone}
                  </div>
                  {selectedName && (
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      {selectedPhone}
                    </div>
                  )}
                </div>
              </div>

              <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                {messages.length === 0 ? (
                  <p className="py-10 text-center text-xs text-muted-foreground">
                    No messages in this thread yet. Send the first message below.
                  </p>
                ) : (
                  messages.map((m) => {
                    const isOut = m.direction === "outbound";
                    return (
                      <div
                        key={m._id}
                        className={cn("flex", isOut ? "justify-end" : "justify-start")}
                      >
                        <div
                          className={cn(
                            "max-w-[72%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed",
                            isOut
                              ? "bg-emerald-600 text-white"
                              : "border border-border bg-card text-foreground"
                          )}
                        >
                          <p className="whitespace-pre-wrap">{m.body}</p>
                          <div
                            className={cn(
                              "mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums",
                              isOut ? "text-emerald-100" : "text-muted-foreground"
                            )}
                          >
                            <span>{formatTime(m.created_at)}</span>
                            {isOut && <CheckCheck className="size-3" />}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {sendMut.isError && (
                <div className="mx-5 mb-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
                  {sendMut.error instanceof Error
                    ? sendMut.error.message
                    : "Failed to send message."}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!draft.trim() || sendMut.isPending) return;
                  sendMut.mutate();
                }}
                className="flex shrink-0 items-center gap-2 border-t border-border bg-card/40 px-4 py-3"
              >
                <Input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Type a WhatsApp reply…"
                  className="h-9 flex-1 rounded-full px-4 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  aria-label="Send WhatsApp message"
                  disabled={!draft.trim() || sendMut.isPending}
                  className="h-9 rounded-full bg-emerald-600 px-4 text-xs text-white hover:bg-emerald-700"
                >
                  {sendMut.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                </Button>
              </form>
            </>
          )}
        </section>
      </div>

      {/* 1-Click Connect / Cloud API Settings Dialog */}
      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>WhatsApp Business Connection</DialogTitle>
            <DialogDescription>
              Connect with Meta Embedded Signup or paste your Cloud API credentials.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            {/* Webhook Details when connected */}
            {conn?.webhook_url && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="font-medium text-foreground">Meta Webhook Callback</div>
                <div className="flex items-center justify-between gap-2">
                  <code className="truncate text-[11px] text-muted-foreground">
                    {conn.webhook_url}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue("webhook", conn.webhook_url)}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    {copiedField === "webhook" ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </div>
                {conn.verify_token && (
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                    <span className="truncate text-[11px] text-muted-foreground">
                      Verify Token: <code>{conn.verify_token}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => copyValue("verify", conn.verify_token!)}
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      {copiedField === "verify" ? (
                        <Check className="size-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="wa-phone-id">Phone Number ID</Label>
              <Input
                id="wa-phone-id"
                placeholder="e.g. 123456789012345"
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label htmlFor="wa-waba-id">WABA ID (optional)</Label>
                <Input
                  id="wa-waba-id"
                  placeholder="Business Account ID"
                  value={wabaId}
                  onChange={(e) => setWabaId(e.target.value)}
                  className="h-9 rounded-lg text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-display">Display phone</Label>
                <Input
                  id="wa-display"
                  placeholder="+971 50 123 4567"
                  value={displayPhone}
                  onChange={(e) => setDisplayPhone(e.target.value)}
                  className="h-9 rounded-lg text-xs"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wa-token">Permanent Access Token</Label>
              <Input
                id="wa-token"
                type="password"
                placeholder="EAAG…"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                Stored securely server-side. Get keys from{" "}
                <a
                  href="https://developers.facebook.com/apps/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                >
                  Meta Developers <ExternalLink className="size-2.5" />
                </a>
                .
              </p>
            </div>

            {connectError && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                {connectError}
              </div>
            )}
          </div>

          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {conn?.connected ? (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs text-destructive hover:text-destructive"
                onClick={() => disconnectMut.mutate()}
              >
                <Unplug className="size-3.5" />
                Disconnect
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                disabled={connectMut.isPending}
                onClick={() =>
                  connectMut.mutate({
                    mode: "sandbox",
                    phone_number_id: "sandbox_local",
                    display_phone: "Sandbox Test",
                  })
                }
              >
                1-Click Sandbox Mode
              </Button>
            )}

            <Button
              size="sm"
              className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
              disabled={!phoneNumberId.trim() || connectMut.isPending}
              onClick={() =>
                connectMut.mutate({
                  mode: "cloud_api",
                  phone_number_id: phoneNumberId,
                  waba_id: wabaId || undefined,
                  display_phone: displayPhone || undefined,
                  access_token: accessToken || undefined,
                })
              }
            >
              {connectMut.isPending ? "Connecting…" : "Save & Connect"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New Chat Dialog */}
      <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>New WhatsApp chat</DialogTitle>
            <DialogDescription>Enter a customer phone number with country code.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label htmlFor="nc-phone">Phone number</Label>
              <Input
                id="nc-phone"
                placeholder="+971501234567"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nc-name">Contact name (optional)</Label>
              <Input
                id="nc-name"
                placeholder="Amina Al Mansoor"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setNewChatOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
              disabled={!newPhone.trim()}
              onClick={() => {
                setSelectedPhone(newPhone.trim());
                setSelectedName(newName.trim());
                setNewPhone("");
                setNewName("");
                setNewChatOpen(false);
              }}
            >
              Start chat
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
