"use client";

import * as React from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import {
  createCompany,
  createLead,
  createTask,
  createTicket,
  generateScreenWithAi,
  publishManifest,
  sendAiOnboardingChat,
  type MeResponse,
} from "@/lib/api-client";
import { cn } from "@/lib/utils";

interface DrawerActionLink {
  label: string;
  href: string;
}

interface DrawerMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  refused?: boolean;
  actionTitle?: string;
  actionLink?: DrawerActionLink;
}

type AgentIntent =
  | { kind: "create_screen"; prompt: string }
  | { kind: "create_task"; title: string }
  | { kind: "create_lead"; name: string }
  | { kind: "create_company"; name: string }
  | { kind: "create_ticket"; subject: string }
  | { kind: "chat" };

function detectIntent(raw: string): AgentIntent {
  const text = raw.trim();
  const lower = text.toLowerCase();

  // Screen / module creation
  if (
    /\b(create|build|make|generate|add|new)\b/.test(lower) &&
    /\b(screen|module|page|tracker|dashboard|form|table|board)\b/.test(lower)
  ) {
    return { kind: "create_screen", prompt: text };
  }

  // Task creation
  const taskMatch = text.match(
    /^(?:create|add|new|make)\s+(?:a\s+)?(?:task|todo|to-do|follow[\s-]?up|reminder)(?:\s+(?:to|for|called|named))?\s*[:\-]?\s*(.+)$/i
  );
  if (taskMatch?.[1]?.trim()) {
    return { kind: "create_task", title: taskMatch[1].trim() };
  }

  // Lead / patient / contact creation
  const leadMatch = text.match(
    /^(?:create|add|new|make)\s+(?:a\s+)?(?:lead|patient|contact|client|prospect)(?:\s+(?:called|named))?\s*[:\-]?\s*(.+)$/i
  );
  if (leadMatch?.[1]?.trim()) {
    return { kind: "create_lead", name: leadMatch[1].trim() };
  }

  // Company creation
  const companyMatch = text.match(
    /^(?:create|add|new|make)\s+(?:a\s+)?(?:company|account|organization)(?:\s+(?:called|named))?\s*[:\-]?\s*(.+)$/i
  );
  if (companyMatch?.[1]?.trim()) {
    return { kind: "create_company", name: companyMatch[1].trim() };
  }

  // Ticket creation
  const ticketMatch = text.match(
    /^(?:create|add|new|open|log)\s+(?:a\s+)?(?:ticket|issue|complaint|request)(?:\s+(?:for|about))?\s*[:\-]?\s*(.+)$/i
  );
  if (ticketMatch?.[1]?.trim()) {
    return { kind: "create_ticket", subject: ticketMatch[1].trim() };
  }

  return { kind: "chat" };
}

function renderFormattedText(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function makeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return cleaned || `custom_${Date.now().toString(36)}`;
}

const QUICK_ACTIONS = [
  "Create a screen for follow-up calls",
  "Add task Call top prospect",
  "What 3 KPIs should we track weekly?",
];

export function AiAssistantDrawer({
  open,
  onClose,
  me,
}: {
  open: boolean;
  onClose: () => void;
  me: MeResponse | undefined;
}) {
  const queryClient = useQueryClient();
  const [mounted, setMounted] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [messages, setMessages] = React.useState<DrawerMsg[]>([
    {
      id: "welcome",
      role: "assistant",
      content: `Hi, I'm Shiba. Tell me to **create a screen**, **add a task**, **log a ticket**, or **add a lead** — I'll execute it right in ${me?.tenant.name ?? "your workspace"}. You can also ask CRM questions in English or Tamil.`,
    },
  ]);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [statusLabel, setStatusLabel] = React.useState("Working…");

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending, open]);

  if (!open || !mounted) return null;

  async function runPrompt(rawText: string) {
    const text = rawText.trim();
    if (!text || sending) return;
    setInput("");
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", content: text },
    ]);
    setSending(true);

    const intent = detectIntent(text);
    try {
      if (intent.kind === "create_screen") {
        setStatusLabel("Designing screen schema…");
        const generated = await generateScreenWithAi(intent.prompt);
        const manifest = generated.manifest;
        const baseSlug = makeSlug(manifest.module_slug || manifest.title || intent.prompt);
        const suffix = Date.now().toString(36).slice(-4).toLowerCase();
        const rawSlug = `${baseSlug}_${suffix}`.replace(/[^a-z0-9_]/g, "").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
        const uniqueSlug = /^[a-z]/.test(rawSlug) ? rawSlug : `m_${rawSlug}`;
        const title = manifest.title || "Custom Screen";

        setStatusLabel("Publishing to sidebar…");
        const published = await publishManifest({
          module_slug: uniqueSlug,
          display_name: title,
          description: manifest.description || `Generated by Shiba: ${intent.prompt}`,
          version: "1.0.0",
          manifest: { ...manifest, module_slug: uniqueSlug, title },
        });

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["active-manifests"] }),
          queryClient.invalidateQueries({ queryKey: ["marketplace"] }),
          queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
        ]);

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            actionTitle: "Screen created & published",
            content: `**${title}** is now live in your sidebar. ${generated.explanation}`,
            actionLink: {
              label: `Open ${title}`,
              href: `/modules/${published.slug}`,
            },
          },
        ]);
        return;
      }

      if (intent.kind === "create_task") {
        setStatusLabel("Creating task…");
        const task = await createTask({
          title: intent.title,
          priority: "medium",
          status: "open",
        });
        await queryClient.invalidateQueries({ queryKey: ["tasks"] });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            actionTitle: "Task created",
            content: `Added **${task.title}** to your active action list.`,
            actionLink: { label: "View tasks", href: "/tasks" },
          },
        ]);
        return;
      }

      if (intent.kind === "create_lead") {
        setStatusLabel("Adding record…");
        const lead = await createLead({
          full_name: intent.name,
          source: "manual",
          stage: "new",
        });
        await queryClient.invalidateQueries({ queryKey: ["leads"] });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            actionTitle: "Record added",
            content: `Created **${lead.full_name}** in the **New** stage.`,
            actionLink: { label: "Open pipeline", href: "/leads" },
          },
        ]);
        return;
      }

      if (intent.kind === "create_company") {
        setStatusLabel("Creating company…");
        const company = await createCompany({ name: intent.name });
        await queryClient.invalidateQueries({ queryKey: ["companies"] });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            actionTitle: "Company created",
            content: `Added **${company.name}** to your B2B accounts.`,
            actionLink: { label: "View companies", href: "/companies" },
          },
        ]);
        return;
      }

      if (intent.kind === "create_ticket") {
        setStatusLabel("Opening ticket…");
        const ticket = await createTicket({
          subject: intent.subject,
          channel: "manual",
          priority: "medium",
        });
        await queryClient.invalidateQueries({ queryKey: ["tickets"] });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            actionTitle: `Ticket ${ticket.ticket_number} created`,
            content: `Opened **${ticket.subject}** with medium priority.`,
            actionLink: { label: "View tickets", href: "/tickets" },
          },
        ]);
        return;
      }

      setStatusLabel("Thinking…");
      const res = await sendAiOnboardingChat({
        message: text,
        sector_slug: me?.blueprint?.slug,
        business_summary: me?.tenant.name,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          refused: res.refused,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content:
            err instanceof Error ? err.message : "Unable to complete that action right now.",
          refused: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    void runPrompt(input);
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Shiba AI agent"
    >
      <button
        type="button"
        aria-label="Close Shiba backdrop"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 backdrop-blur-[1px] transition-opacity"
      />
      <aside className="relative z-10 flex h-dvh w-full max-w-sm flex-col border-l border-border bg-card shadow-2xl">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Bot className="size-4" />
            </span>
            <span className="text-sm font-semibold text-foreground">Shiba</span>
            <Badge variant="outline" className="h-5 rounded-md px-2 text-[11px] font-normal">
              Agent
            </Badge>
          </div>
          <Button variant="ghost" size="icon-xs" onClick={onClose} aria-label="Close Shiba">
            <X className="size-4" />
          </Button>
        </div>

        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "max-w-[92%] whitespace-pre-wrap rounded-xl px-3 py-2.5 text-xs leading-relaxed",
                m.role === "user"
                  ? "ml-auto bg-primary text-primary-foreground"
                  : m.refused
                    ? "border border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                    : "border border-border bg-muted/50 text-foreground"
              )}
            >
              {m.refused && (
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  <ShieldAlert className="size-3.5" /> Could not complete
                </div>
              )}
              {m.actionTitle && (
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-3.5" /> {m.actionTitle}
                </div>
              )}
              <div>
                {m.role === "assistant" ? renderFormattedText(m.content) : m.content}
              </div>
              {m.actionLink && (
                <Link
                  href={m.actionLink.href}
                  onClick={onClose}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                >
                  {m.actionLink.label}
                  <ArrowRight className="size-3" />
                </Link>
              )}
            </div>
          ))}
          {sending && (
            <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> {statusLabel}
            </div>
          )}
        </div>

        <div className="border-t border-border p-3 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_ACTIONS.map((sample) => (
              <button
                key={sample}
                type="button"
                disabled={sending}
                onClick={() => void runPrompt(sample)}
                className="rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                {sample}
              </button>
            ))}
          </div>
          <form onSubmit={handleSend} className="flex gap-2">
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Create a screen, add a task, or ask…"
              className="h-9 flex-1 rounded-lg text-xs"
            />
            <Button
              type="submit"
              size="sm"
              disabled={!input.trim() || sending}
              className="h-9 rounded-lg px-3"
              aria-label="Send command"
            >
              <Send className="size-3.5" />
            </Button>
          </form>
        </div>
      </aside>
    </div>,
    document.body
  );
}
