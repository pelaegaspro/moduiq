"use client";

import * as React from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Paperclip,
  ShieldAlert,
  SquarePen,
  TrendingUp,
  UserPlus,
  X,
} from "lucide-react";
import {
  ShibaBuildSteps,
  type BuildProcessStep,
} from "@/components/shell/shiba-build-steps";
import {
  ShibaMcpUiCard,
  type ShibaMcpUiPayload,
} from "@/components/shell/shiba-mcp-ui-card";
import {
  ShibaSalesCard,
  type ShibaSalesReport,
} from "@/components/shell/shiba-sales-card";
import { Button } from "@/components/ui/button";
import { ME_QUERY_KEY } from "@/hooks/use-me";
import {
  createCompany,
  createDocumentUploadUrl,
  createLead,
  createTask,
  createTicket,
  generateScreenWithAi,
  listLeads,
  listQuotations,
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
  attachmentName?: string;
  salesReport?: ShibaSalesReport;
  mcpUi?: ShibaMcpUiPayload;
  buildSteps?: BuildProcessStep[];
  buildActive?: boolean;
  buildDurationMs?: number;
}

interface AttachedFileInfo {
  file: File;
  isSheet: boolean;
  columns: string[];
  rowCount: number;
  previewText?: string;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

async function parseSheetSummary(file: File): Promise<{ columns: string[]; rowCount: number }> {
  let rows: string[][] = [];
  if (file.name.toLowerCase().endsWith(".xlsx")) {
    const { readSheet } = await import("read-excel-file/browser");
    const parsed = await readSheet(file);
    rows = parsed.map((r) => r.map((cell) => (cell == null ? "" : String(cell).trim())));
  } else {
    const text = await file.text();
    rows = text
      .split(/\r?\n/)
      .map((line) =>
        line.split(",").map((cell) => cell.trim().replace(/^"|"$/g, "").replace(/""/g, '"'))
      )
      .filter((r) => r.some(Boolean));
  }
  const header = (rows[0] ?? []).filter(Boolean).slice(0, 20);
  return { columns: header, rowCount: Math.max(0, rows.length - 1) };
}

type AgentIntent =
  | { kind: "sales_report" }
  | { kind: "create_screen"; prompt: string }
  | { kind: "create_task"; title: string }
  | { kind: "create_lead"; name: string }
  | { kind: "create_company"; name: string }
  | { kind: "create_ticket"; subject: string }
  | { kind: "chat" };

function detectIntent(raw: string): AgentIntent {
  const text = raw.trim();
  const lower = text.toLowerCase();

  // Live sales / revenue report query
  if (
    /\b(sales|revenue|income|earnings|profit|loss|performance|turnover)\b/.test(lower) &&
    /\b(this week|week|weekly|today|month|summary|report|how|what|show|check|total|compare|up|down|increase|decrease|lose|loss|profit)\b/.test(lower)
  ) {
    return { kind: "sales_report" };
  }

  if (
    /\b(create|build|make|generate|add|new)\b/.test(lower) &&
    /\b(screen|module|page|tracker|dashboard|form|table|board)\b/.test(lower)
  ) {
    return { kind: "create_screen", prompt: text };
  }

  const taskMatch = text.match(
    /^(?:create|add|new|make)\s+(?:a\s+)?(?:task|todo|to-do|follow[\s-]?up|reminder)(?:\s+(?:to|for|called|named))?\s*[:\-]?\s*(.+)$/i
  );
  if (taskMatch?.[1]?.trim()) {
    return { kind: "create_task", title: taskMatch[1].trim() };
  }

  const leadMatch = text.match(
    /^(?:create|add|new|make)\s+(?:a\s+)?(?:lead|patient|contact|client|prospect)(?:\s+(?:called|named))?\s*[:\-]?\s*(.+)$/i
  );
  if (leadMatch?.[1]?.trim()) {
    return { kind: "create_lead", name: leadMatch[1].trim() };
  }

  const companyMatch = text.match(
    /^(?:create|add|new|make)\s+(?:a\s+)?(?:company|account|organization)(?:\s+(?:called|named))?\s*[:\-]?\s*(.+)$/i
  );
  if (companyMatch?.[1]?.trim()) {
    return { kind: "create_company", name: companyMatch[1].trim() };
  }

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

function ShibaMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("size-4", className)}
    >
      <path
        d="M12 2.5C12.7 7.8 16.2 11.3 21.5 12C16.2 12.7 12.7 16.2 12 21.5C11.3 16.2 7.8 12.7 2.5 12C7.8 11.3 11.3 7.8 12 2.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

const STARTER_CARDS = [
  {
    title: "Create a screen",
    subtitle: "Build a custom module & publish it live",
    prompt: "Create a screen for follow-up calls",
    icon: LayoutGrid,
  },
  {
    title: "Add a follow-up",
    subtitle: "Queue a task in your action list",
    prompt: "Add task Call top prospect",
    icon: ClipboardCheck,
  },
  {
    title: "Add a new lead",
    subtitle: "Insert a record into your pipeline",
    prompt: "Create lead Ahmed Al Mansoori",
    icon: UserPlus,
  },
  {
    title: "This week's sales",
    subtitle: "Live revenue vs last week with trend chart",
    prompt: "What is sales this week?",
    icon: TrendingUp,
  },
] as const;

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
  const [expanded, setExpanded] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [messages, setMessages] = React.useState<DrawerMsg[]>([]);
  const [input, setInput] = React.useState("");
  const [attachment, setAttachment] = React.useState<AttachedFileInfo | null>(null);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const [statusLabel, setStatusLabel] = React.useState("Thinking…");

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
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending, open]);

  if (!open || !mounted) return null;

  const firstName =
    me?.user.full_name?.trim().split(/\s+/)[0] ?? "there";

  function handleNewChat() {
    setMessages([]);
    setInput("");
    setAttachment(null);
    setFileError(null);
    inputRef.current?.focus();
  }

  async function handleFilePick(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
      setFileError("File must be 10 MB or smaller.");
      return;
    }
    const lower = file.name.toLowerCase();
    const isSheet = lower.endsWith(".xlsx") || lower.endsWith(".csv");
    try {
      if (isSheet) {
        const { columns, rowCount } = await parseSheetSummary(file);
        setAttachment({ file, isSheet: true, columns, rowCount });
      } else {
        let previewText: string | undefined;
        if (file.type === "text/plain" || lower.endsWith(".txt")) {
          previewText = (await file.text()).slice(0, 1000);
        }
        setAttachment({ file, isSheet: false, columns: [], rowCount: 0, previewText });
      }
      inputRef.current?.focus();
    } catch {
      setFileError("Could not read that file. Try a valid .xlsx, .csv, .pdf, or image.");
    }
  }

  async function runPrompt(rawText: string) {
    const activeAttachment = attachment;
    const text =
      rawText.trim() ||
      (activeAttachment
        ? activeAttachment.isSheet
          ? `Analyze the attached spreadsheet "${activeAttachment.file.name}" and suggest how to use or automate it in my CRM.`
          : `Upload "${activeAttachment.file.name}" to the Documents Vault.`
        : "");
    if (!text || sending) return;
    setInput("");
    setAttachment(null);
    setFileError(null);
    setMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: "user",
        content: text,
        attachmentName: activeAttachment?.file.name,
      },
    ]);
    setSending(true);

    const intent = detectIntent(text);
    try {
      // Live weekly sales report with green/red comparison card.
      if (intent.kind === "sales_report") {
        setStatusLabel("Checking live sales…");
        const [quotes, leads] = await Promise.all([
          listQuotations().catch(() => []),
          listLeads().catch(() => []),
        ]);

        const DAY_MS = 24 * 60 * 60 * 1000;
        const now = Date.now();
        const thisWeekStart = now - 7 * DAY_MS;
        const lastWeekStart = now - 14 * DAY_MS;

        const currency =
          quotes.find((q) => q.status === "paid")?.currency ??
          quotes[0]?.currency ??
          "AED";

        let thisWeekSales = 0;
        let lastWeekSales = 0;
        let paidQuotesCount = 0;
        const paidLeadIds = new Set<string>();

        const dailyBuckets = Array.from({ length: 7 }, (_, idx) => {
          const dayStart = thisWeekStart + idx * DAY_MS;
          return {
            start: dayStart,
            end: dayStart + DAY_MS,
            label: new Date(dayStart + DAY_MS / 2).toLocaleDateString("en-US", {
              weekday: "short",
            }),
            value: 0,
          };
        });

        for (const q of quotes) {
          if (q.status !== "paid") continue;
          if (q.lead_id) paidLeadIds.add(q.lead_id);
          const ts = Date.parse(q.paid_at ?? q.created_at);
          if (Number.isNaN(ts)) continue;
          const amount = Number(q.total_amount) || 0;
          if (ts >= thisWeekStart && ts <= now) {
            thisWeekSales += amount;
            paidQuotesCount += 1;
            const bucketIdx = Math.min(
              6,
              Math.max(0, Math.floor((ts - thisWeekStart) / DAY_MS))
            );
            const bucket = dailyBuckets[bucketIdx];
            if (bucket) bucket.value += amount;
          } else if (ts >= lastWeekStart && ts < thisWeekStart) {
            lastWeekSales += amount;
          }
        }

        let newLeadsThisWeek = 0;
        let newLeadsLastWeek = 0;
        let openPipelineValue = 0;

        for (const lead of leads) {
          const stage = lead.stage.toLowerCase();
          const createdTs = Date.parse(lead.created_at);
          if (!Number.isNaN(createdTs)) {
            if (createdTs >= thisWeekStart && createdTs <= now) {
              newLeadsThisWeek += 1;
            } else if (createdTs >= lastWeekStart && createdTs < thisWeekStart) {
              newLeadsLastWeek += 1;
            }
          }

          if (stage === "won") {
            if (!paidLeadIds.has(lead.id)) {
              const wonTs = Date.parse(lead.updated_at ?? lead.created_at);
              const val = Number(lead.estimated_value_aed) || 0;
              if (!Number.isNaN(wonTs) && val > 0) {
                if (wonTs >= thisWeekStart && wonTs <= now) {
                  thisWeekSales += val;
                  const bucketIdx = Math.min(
                    6,
                    Math.max(0, Math.floor((wonTs - thisWeekStart) / DAY_MS))
                  );
                  const bucket = dailyBuckets[bucketIdx];
                  if (bucket) bucket.value += val;
                } else if (wonTs >= lastWeekStart && wonTs < thisWeekStart) {
                  lastWeekSales += val;
                }
              }
            }
          } else if (stage !== "lost") {
            openPipelineValue += Number(lead.estimated_value_aed) || 0;
          }
        }

        const deltaAmount = thisWeekSales - lastWeekSales;
        const deltaPct =
          lastWeekSales > 0 ? (deltaAmount / lastWeekSales) * 100 : null;

        const fmt = (n: number) =>
          `${currency} ${n.toLocaleString("en-US", {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0,
          })}`;

        const summaryText =
          deltaAmount > 0
            ? `Sales are **up ${fmt(deltaAmount)}** compared to last week (${fmt(thisWeekSales)} vs ${fmt(lastWeekSales)}).`
            : deltaAmount < 0
              ? `Sales are **down ${fmt(Math.abs(deltaAmount))}** compared to last week (${fmt(thisWeekSales)} vs ${fmt(lastWeekSales)}).`
              : `Sales are **flat** compared to last week at **${fmt(thisWeekSales)}**${thisWeekSales === 0 ? " (no paid quotations recorded in the last 14 days)." : "."}`;

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            content: summaryText,
            salesReport: {
              periodLabel: "Last 7 days sales",
              currency,
              thisWeekSales,
              lastWeekSales,
              deltaAmount,
              deltaPct,
              paidQuotesCount,
              newLeadsThisWeek,
              newLeadsLastWeek,
              openPipelineValue,
              dailySeries: dailyBuckets.map(({ label, value }) => ({
                label,
                value,
              })),
            },
          },
        ]);
        return;
      }

      // Handle non-sheet file uploads directly to the private Documents Vault.
      if (activeAttachment && !activeAttachment.isSheet) {
        const file = activeAttachment.file;
        setStatusLabel("Uploading to Documents Vault…");
        const contentType = file.type || "application/octet-stream";
        const { upload_url } = await createDocumentUploadUrl({
          file_name: file.name,
          content_type: contentType,
          size_bytes: file.size,
          doc_type: "General Document",
          is_verified: false,
          extracted_json: activeAttachment.previewText
            ? { snippet: activeAttachment.previewText.slice(0, 200) }
            : {},
        });
        const putRes = await fetch(upload_url, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Storage upload failed (HTTP ${putRes.status}).`);
        }
        await queryClient.invalidateQueries({ queryKey: ["documents"] });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            actionTitle: "File uploaded",
            content: `Saved **${file.name}** (${formatBytes(file.size)}) to your private Documents Vault.`,
            actionLink: { label: "Open Documents Vault", href: "/documents" },
          },
        ]);
        return;
      }

      // Live background process timeline when creating & publishing a screen.
      if (intent.kind === "create_screen") {
        const startedAt = Date.now();
        const msgId = `a-${startedAt}`;
        const initialSteps: BuildProcessStep[] = [
          {
            id: "understand",
            label: "Understanding request",
            detail: activeAttachment?.isSheet
              ? `Detected spreadsheet "${activeAttachment.file.name}" (${activeAttachment.columns.length} columns, ${activeAttachment.rowCount} rows)`
              : "Parsed prompt and workspace context",
            status: "done",
          },
          {
            id: "design",
            label: "Designing screen schema",
            detail: "Calling Gemini 4 Helium to generate fields, layout & widgets",
            status: "running",
          },
          {
            id: "validate",
            label: "Validating module manifest",
            detail: "Normalizing module slug & widget definitions",
            status: "pending",
          },
          {
            id: "publish",
            label: "Publishing to workspace",
            detail: "Saving manifest & registering sidebar route",
            status: "pending",
          },
          {
            id: "refresh",
            label: "Refreshing CRM navigation",
            detail: "Updating active modules, marketplace & session cache",
            status: "pending",
          },
        ];

        let currentSteps = initialSteps;
        let currentStepId = "design";

        const patchMessage = (patch: Partial<DrawerMsg>) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === msgId ? { ...m, ...patch } : m))
          );
        };

        const setStep = (
          id: string,
          status: BuildProcessStep["status"],
          detail?: string
        ) => {
          currentSteps = currentSteps.map((s) =>
            s.id === id
              ? { ...s, status, detail: detail ?? s.detail }
              : s
          );
          if (status === "running") currentStepId = id;
          patchMessage({ buildSteps: currentSteps });
        };

        setMessages((prev) => [
          ...prev,
          {
            id: msgId,
            role: "assistant",
            content: "",
            buildSteps: initialSteps,
            buildActive: true,
          },
        ]);

        try {
          setStatusLabel("Designing screen schema…");
          const enrichedPrompt = activeAttachment?.isSheet
            ? `${intent.prompt}\n\nAttached spreadsheet "${activeAttachment.file.name}" (${activeAttachment.rowCount} rows). Columns: ${activeAttachment.columns.join(", ")}.`
            : intent.prompt;
          const generated = await generateScreenWithAi(enrichedPrompt);
          const manifest = generated.manifest;
          const widgetCount = Array.isArray(manifest.widgets)
            ? manifest.widgets.length
            : 0;
          setStep(
            "design",
            "done",
            `Generated "${manifest.title || "Custom Screen"}" with ${widgetCount} widget${widgetCount === 1 ? "" : "s"}`
          );

          setStep("validate", "running");
          const baseSlug = makeSlug(manifest.module_slug || manifest.title || intent.prompt);
          const suffix = Date.now().toString(36).slice(-4).toLowerCase();
          const rawSlug = `${baseSlug}_${suffix}`
            .replace(/[^a-z0-9_]/g, "")
            .replace(/_+/g, "_")
            .replace(/^_+|_+$/g, "");
          const uniqueSlug = /^[a-z]/.test(rawSlug) ? rawSlug : `m_${rawSlug}`;
          const title = manifest.title || "Custom Screen";

          // Ensure every widget field/group_by reference exists in manifest.fields (prevents 400 on built-in 'status' or hallucinated keys).
          const validFieldKeys = new Set<string>(
            Array.isArray(manifest.fields)
              ? manifest.fields
                  .map((f) => (f && typeof f === "object" && "key" in f ? String(f.key) : ""))
                  .filter(Boolean)
              : []
          );
          const sanitizedWidgets = Array.isArray(manifest.widgets)
            ? manifest.widgets.map((w) => {
                if (!w || typeof w !== "object") return w;
                const copy = { ...w };
                if (typeof copy.field === "string" && !validFieldKeys.has(copy.field)) {
                  delete copy.field;
                  if (copy.metric && copy.metric !== "count") {
                    copy.metric = "count";
                  }
                }
                if (
                  typeof copy.group_by === "string" &&
                  copy.group_by !== "status" &&
                  !validFieldKeys.has(copy.group_by)
                ) {
                  copy.group_by = "status";
                }
                if (typeof copy.value === "string" && !validFieldKeys.has(copy.value)) {
                  delete copy.value;
                }
                return copy;
              })
            : manifest.widgets;

          const cleanManifest = {
            ...manifest,
            module_slug: uniqueSlug,
            title,
            widgets: sanitizedWidgets,
          };
          setStep(
            "validate",
            "done",
            `Slug: ${uniqueSlug} · ${validFieldKeys.size} fields verified`
          );

          setStatusLabel("Publishing to sidebar…");
          setStep("publish", "running");
          const published = await publishManifest({
            module_slug: uniqueSlug,
            display_name: title,
            description: manifest.description || `Generated by Shiba: ${intent.prompt}`,
            version: "1.0.0",
            manifest: cleanManifest,
          });
          setStep("publish", "done", `Route ready at /modules/${published.slug}`);

          setStep("refresh", "running");
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["active-manifests"] }),
            queryClient.invalidateQueries({ queryKey: ["marketplace"] }),
            queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
          ]);
          setStep("refresh", "done", "Sidebar navigation synced");

          patchMessage({
            buildActive: false,
            buildDurationMs: Date.now() - startedAt,
            actionTitle: "Screen created & published",
            content: `**${title}** is now live in your sidebar. ${generated.explanation}`,
            actionLink: {
              label: `Open ${title}`,
              href: `/modules/${published.slug}`,
            },
          });
        } catch (err) {
          const errText =
            err instanceof Error
              ? err.message
              : "Unable to complete the screen build right now.";
          setStep(currentStepId, "error", errText);
          patchMessage({
            buildActive: false,
            buildDurationMs: Date.now() - startedAt,
            refused: true,
            content: `Could not finish creating the screen: ${errText}`,
          });
        }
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
      const chatMessage = activeAttachment?.isSheet
        ? `${text}\n\n[Attached sheet: ${activeAttachment.file.name}, ${activeAttachment.rowCount} rows, columns: ${activeAttachment.columns.join(", ")}]`
        : text;
      const res = await sendAiOnboardingChat({
        message: chatMessage,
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
            err instanceof Error
              ? err.message
              : "Unable to complete that action right now.",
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
        className="absolute inset-0 bg-black/35 backdrop-blur-[2px] transition-opacity"
      />
      <aside
        className={cn(
          "relative z-10 flex h-dvh w-full flex-col border-l border-border bg-background shadow-2xl transition-[max-width] duration-200",
          expanded ? "max-w-3xl" : "max-w-md"
        )}
      >
        {/* Minimal Gemini-style Header */}
        <div className="flex h-14 shrink-0 items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-full bg-primary/15 text-primary">
              <ShibaMark className="size-3.5" />
            </span>
            <div className="leading-tight">
              <div className="text-sm font-semibold text-foreground">Shiba</div>
              <div className="text-[11px] text-muted-foreground">
                Gemini 4 Helium
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {messages.length > 0 && (
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={handleNewChat}
                aria-label="New chat"
                title="New chat"
                className="size-8 rounded-full text-muted-foreground hover:text-foreground"
              >
                <SquarePen className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? "Collapse panel" : "Expand panel"}
              title={expanded ? "Collapse" : "Expand"}
              className="hidden size-8 rounded-full text-muted-foreground hover:text-foreground sm:inline-flex"
            >
              {expanded ? (
                <Minimize2 className="size-4" />
              ) : (
                <Maximize2 className="size-4" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={onClose}
              aria-label="Close Shiba"
              title="Close"
              className="size-8 rounded-full text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          </div>
        </div>

        {/* Main Scrollable Canvas */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4">
          {messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-lg flex-col justify-center py-8">
              <div className="mb-8 space-y-1.5">
                <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                  Hello, {firstName}
                </h2>
                <p className="text-sm text-muted-foreground">
                  What would you like to build or update in{" "}
                  {me?.tenant.name ?? "your workspace"}?
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {STARTER_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.title}
                      type="button"
                      onClick={() => void runPrompt(card.prompt)}
                      className="group flex flex-col items-start gap-2 rounded-2xl border border-border bg-card p-3.5 text-left transition-colors hover:bg-muted/60"
                    >
                      <span className="flex size-8 items-center justify-center rounded-xl bg-muted text-muted-foreground transition-colors group-hover:text-foreground">
                        <Icon className="size-4" />
                      </span>
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-foreground">
                          {card.title}
                        </div>
                        <div className="text-[11px] leading-snug text-muted-foreground">
                          {card.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-2xl space-y-6 pb-4">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex flex-col items-end gap-1.5">
                    {m.attachmentName && (
                      <span className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 py-1 text-[11px] text-muted-foreground">
                        <FileSpreadsheet className="size-3.5 text-primary" />
                        {m.attachmentName}
                      </span>
                    )}
                    <div className="max-w-[82%] rounded-3xl bg-muted px-4 py-2.5 text-[13px] leading-relaxed text-foreground">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="flex items-start gap-3">
                    <span
                      className={cn(
                        "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
                        m.refused
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : "bg-primary/15 text-primary"
                      )}
                    >
                      {m.refused ? (
                        <ShieldAlert className="size-3.5" />
                      ) : (
                        <ShibaMark className="size-3.5" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
                      {m.actionTitle && (
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="size-3.5" />
                          {m.actionTitle}
                        </div>
                      )}
                      {m.buildSteps && (
                        <ShibaBuildSteps
                          steps={m.buildSteps}
                          isActive={Boolean(m.buildActive)}
                          durationMs={m.buildDurationMs}
                        />
                      )}
                      {m.content && (
                        <div
                          className={cn(
                            "whitespace-pre-wrap text-[13px] leading-relaxed",
                            m.refused
                              ? "text-amber-800 dark:text-amber-200"
                              : "text-foreground/95"
                          )}
                        >
                          {renderFormattedText(m.content)}
                        </div>
                      )}
                      {m.salesReport && (
                        <ShibaSalesCard
                          report={m.salesReport}
                          onNavigate={onClose}
                        />
                      )}
                      {m.mcpUi && <ShibaMcpUiCard payload={m.mcpUi} />}
                      {m.actionLink && (
                        <Link
                          href={m.actionLink.href}
                          onClick={onClose}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                        >
                          {m.actionLink.label}
                          <ArrowRight className="size-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                )
              )}

              {sending && !messages.some((m) => m.buildActive) && (
                <div className="flex items-center gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <Loader2 className="size-3.5 animate-spin" />
                  </span>
                  <span className="text-[13px] text-muted-foreground">
                    {statusLabel}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Floating Gemini-style Bottom Composer */}
        <div className="shrink-0 px-4 pb-4 pt-2">
          <div className="mx-auto max-w-2xl space-y-2">
            {fileError && (
              <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-[11px] text-destructive">
                {fileError}
              </div>
            )}
            <form
              onSubmit={handleSend}
              className="rounded-3xl border border-border bg-card px-3 py-2 shadow-sm transition-colors focus-within:border-primary/50"
            >
              {attachment && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-border bg-muted/50 px-3 py-1.5">
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    {attachment.isSheet ? (
                      <FileSpreadsheet className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <FileText className="size-4 shrink-0 text-primary" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">
                        {attachment.file.name}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground tabular-nums">
                        {formatBytes(attachment.file.size)}
                        {attachment.isSheet
                          ? ` · ${attachment.columns.length} cols · ${attachment.rowCount} rows`
                          : " · Uploads to Documents Vault"}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    aria-label="Remove attachment"
                    className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.pdf,.png,.jpg,.jpeg,.webp,.txt,.docx"
                  className="sr-only"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    e.target.value = "";
                    void handleFilePick(picked);
                  }}
                />
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach file"
                  title="Attach Excel, CSV, PDF, or image"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <Paperclip className="size-4" />
                </button>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask Shiba or attach an Excel / PDF file…"
                  className="h-8 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={(!input.trim() && !attachment) || sending}
                  aria-label="Send message"
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
                    (input.trim() || attachment) && !sending
                      ? "bg-primary text-primary-foreground hover:opacity-90"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  <ArrowUp className="size-4" />
                </button>
              </div>
            </form>
          </div>
        </div>
      </aside>
    </div>,
    document.body
  );
}
