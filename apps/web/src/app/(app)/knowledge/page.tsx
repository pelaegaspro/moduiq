"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  BookOpen,
  CheckSquare,
  FileSpreadsheet,
  FileText,
  Globe,
  Loader2,
  Plus,
  Square,
  SquarePen,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  askKnowledgeNotebook,
  deleteKnowledgeSource,
  ingestKnowledgeSource,
  listKnowledgeSources,
  type KnowledgeCitationDto,
  type KnowledgeSourceDto,
} from "@/lib/knowledge-client";
import { cn } from "@/lib/utils";

interface NotebookMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: KnowledgeCitationDto[];
  mode?: string;
  model?: string;
  error?: boolean;
}

function formatBytes(bytes?: number): string {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.split(",")[1] ?? "" : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

function SourceIcon({ kind }: { kind: KnowledgeSourceDto["kind"] }) {
  if (kind === "pdf") return <FileText className="size-4 text-rose-500" />;
  if (kind === "csv") return <FileSpreadsheet className="size-4 text-emerald-500" />;
  if (kind === "url") return <Globe className="size-4 text-sky-500" />;
  return <BookOpen className="size-4 text-primary" />;
}

const STARTER_QUESTIONS = [
  "Summarize the key points across my selected sources.",
  "List all policies, pricing, or rules mentioned.",
  "What action items or deadlines stand out?",
  "Give me 5 quick FAQs customers might ask from these files.",
];

export default function KnowledgePage() {
  const queryClient = useQueryClient();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [addMode, setAddMode] = React.useState<"none" | "url" | "note">("none");
  const [urlInput, setUrlInput] = React.useState("");
  const [noteTitle, setNoteTitle] = React.useState("");
  const [noteBody, setNoteBody] = React.useState("");
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [uploadingLabel, setUploadingLabel] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);

  const [messages, setMessages] = React.useState<NotebookMsg[]>([]);
  const [question, setQuestion] = React.useState("");
  const [asking, setAsking] = React.useState(false);
  const [activeCitation, setActiveCitation] = React.useState<KnowledgeCitationDto | null>(null);

  const sourcesQuery = useQuery({
    queryKey: ["knowledge-sources"],
    queryFn: listKnowledgeSources,
  });

  const sources = sourcesQuery.data ?? [];

  // Auto-select newly loaded/added sources when selection is empty
  React.useEffect(() => {
    if (sources.length > 0 && selectedIds.size === 0) {
      setSelectedIds(new Set(sources.map((s) => s._id)));
    }
  }, [sources, selectedIds.size]);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, asking]);

  const deleteMutation = useMutation({
    mutationFn: deleteKnowledgeSource,
    onSuccess: (_data, id) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: ["knowledge-sources"] });
    },
  });

  async function handleFileUpload(file: File | undefined) {
    if (!file) return;
    setUploadError(null);
    if (file.size > 10 * 1024 * 1024) {
      setUploadError("File must be 10 MB or smaller.");
      return;
    }
    const lower = file.name.toLowerCase();
    const isPdf = lower.endsWith(".pdf");
    const isCsv = lower.endsWith(".csv");
    const isText = lower.endsWith(".txt") || lower.endsWith(".md");
    if (!isPdf && !isCsv && !isText) {
      setUploadError("Supported files: .pdf, .csv, .txt, .md");
      return;
    }

    setUploadingLabel(`Indexing ${file.name}…`);
    try {
      if (isPdf) {
        const pdf_base64 = await fileToBase64(file);
        const res = await ingestKnowledgeSource({
          title: file.name.replace(/\.pdf$/i, ""),
          kind: "pdf",
          file_name: file.name,
          size_bytes: file.size,
          pdf_base64,
        });
        setSelectedIds((prev) => new Set(prev).add(res.source._id));
      } else {
        const text = await file.text();
        const res = await ingestKnowledgeSource({
          title: file.name.replace(/\.(csv|txt|md)$/i, ""),
          kind: isCsv ? "csv" : "text",
          file_name: file.name,
          size_bytes: file.size,
          text,
        });
        setSelectedIds((prev) => new Set(prev).add(res.source._id));
      }
      await queryClient.invalidateQueries({ queryKey: ["knowledge-sources"] });
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to index file."
      );
    } finally {
      setUploadingLabel(null);
    }
  }

  async function handleAddUrl(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setUploadError(null);
    setUploadingLabel("Fetching webpage…");
    try {
      const host = new URL(trimmed).hostname.replace(/^www\./, "");
      const res = await ingestKnowledgeSource({
        title: host,
        kind: "url",
        url: trimmed,
      });
      setSelectedIds((prev) => new Set(prev).add(res.source._id));
      setUrlInput("");
      setAddMode("none");
      await queryClient.invalidateQueries({ queryKey: ["knowledge-sources"] });
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to fetch URL."
      );
    } finally {
      setUploadingLabel(null);
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteTitle.trim() || !noteBody.trim()) return;
    setUploadError(null);
    setUploadingLabel("Indexing note…");
    try {
      const res = await ingestKnowledgeSource({
        title: noteTitle.trim(),
        kind: "note",
        text: noteBody.trim(),
      });
      setSelectedIds((prev) => new Set(prev).add(res.source._id));
      setNoteTitle("");
      setNoteBody("");
      setAddMode("none");
      await queryClient.invalidateQueries({ queryKey: ["knowledge-sources"] });
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to save note."
      );
    } finally {
      setUploadingLabel(null);
    }
  }

  async function handleAsk(rawText: string) {
    const q = rawText.trim();
    if (!q || asking) return;
    setQuestion("");
    setActiveCitation(null);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", content: q },
    ]);
    setAsking(true);

    try {
      const activeIds =
        selectedIds.size > 0
          ? Array.from(selectedIds)
          : sources.map((s) => s._id);
      const res = await askKnowledgeNotebook({
        question: q,
        source_ids: activeIds.length > 0 ? activeIds : undefined,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: res.answer,
          citations: res.citations,
          mode: res.mode,
          model: res.model,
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
              : "Could not answer from your knowledge base right now.",
          error: true,
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  function toggleSource(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const allSelected = sources.length > 0 && selectedIds.size === sources.length;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden lg:flex-row">
      {/* Left Pane — Sources (NotebookLM style) */}
      <aside className="flex w-full shrink-0 flex-col border-b border-border bg-card/40 lg:w-80 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h1 className="text-sm font-semibold text-foreground">Sources</h1>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              {selectedIds.size} of {sources.length} selected
            </p>
          </div>
          {sources.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  allSelected ? new Set() : new Set(sources.map((s) => s._id))
                )
              }
              className="text-[11px] font-medium text-primary hover:underline"
            >
              {allSelected ? "Deselect all" : "Select all"}
            </button>
          )}
        </div>

        {/* Upload Dropzone & Actions */}
        <div className="space-y-2 border-b border-border p-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.csv,.txt,.md"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              void handleFileUpload(f);
            }}
          />

          <button
            type="button"
            disabled={Boolean(uploadingLabel)}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void handleFileUpload(e.dataTransfer.files?.[0]);
            }}
            className={cn(
              "flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-4 text-center transition-colors",
              dragOver
                ? "border-primary bg-primary/5"
                : "border-border bg-background hover:bg-muted/50"
            )}
          >
            {uploadingLabel ? (
              <Loader2 className="size-4 animate-spin text-primary" />
            ) : (
              <Upload className="size-4 text-muted-foreground" />
            )}
            <span className="text-xs font-medium text-foreground">
              {uploadingLabel ?? "Upload PDF, CSV, or Text"}
            </span>
            <span className="text-[11px] text-muted-foreground">
              Drop file or click to index into MongoDB
            </span>
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setAddMode(addMode === "url" ? "none" : "url")}
            >
              <Globe className="mr-1.5 size-3.5" />
              Add URL
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setAddMode(addMode === "note" ? "none" : "note")}
            >
              <Plus className="mr-1.5 size-3.5" />
              Paste note
            </Button>
          </div>

          {addMode === "url" && (
            <form onSubmit={handleAddUrl} className="space-y-1.5 pt-1">
              <input
                type="url"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/policy"
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs focus:border-primary focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => setAddMode("none")}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={Boolean(uploadingLabel)}
                >
                  Index URL
                </Button>
              </div>
            </form>
          )}

          {addMode === "note" && (
            <form onSubmit={handleAddNote} className="space-y-1.5 pt-1">
              <input
                type="text"
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Note title"
                className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs focus:border-primary focus:outline-none"
              />
              <textarea
                required
                rows={3}
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Paste FAQ, SOP, or policy text…"
                className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-xs focus:border-primary focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => setAddMode("none")}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={Boolean(uploadingLabel)}
                >
                  Save & index
                </Button>
              </div>
            </form>
          )}

          {uploadError && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              {uploadError}
            </div>
          )}
        </div>

        {/* Source List */}
        <div className="flex-1 overflow-y-auto p-2">
          {sourcesQuery.isLoading ? (
            <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Loading sources…
            </div>
          ) : sourcesQuery.isError ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              {sourcesQuery.error instanceof Error
                ? sourcesQuery.error.message
                : "Could not reach MongoDB knowledge service (port 8090)."}
            </div>
          ) : sources.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground">
              No sources indexed yet. Upload a PDF or add a note to build your
              AI notebook.
            </div>
          ) : (
            <ul className="space-y-1">
              {sources.map((src) => {
                const checked = selectedIds.has(src._id);
                return (
                  <li
                    key={src._id}
                    className={cn(
                      "group flex items-start gap-2 rounded-xl border px-2.5 py-2 transition-colors",
                      checked
                        ? "border-primary/30 bg-primary/5"
                        : "border-transparent hover:bg-muted/50"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSource(src._id)}
                      aria-label={checked ? "Deselect source" : "Select source"}
                      className="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
                    >
                      {checked ? (
                        <CheckSquare className="size-4 text-primary" />
                      ) : (
                        <Square className="size-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSource(src._id)}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <span className="mt-0.5 shrink-0">
                        <SourceIcon kind={src.kind} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-foreground">
                          {src.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {src.chunk_count} chunks
                          {src.size_bytes ? ` · ${formatBytes(src.size_bytes)}` : ""}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteMutation.mutate(src._id)}
                      aria-label="Delete source"
                      className="mt-0.5 shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-destructive group-hover:opacity-100"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Right Pane — Grounded Notebook Chat */}
      <section className="flex min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
          <div className="flex items-center gap-2">
            <BookOpen className="size-4 text-primary" />
            <span className="text-sm font-semibold text-foreground">
              Knowledge Notebook
            </span>
            <span className="text-xs text-muted-foreground">
              · Grounded answers via MongoDB Vector RAG
            </span>
          </div>
          {messages.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                setMessages([]);
                setActiveCitation(null);
              }}
            >
              <SquarePen className="size-3.5" />
              New chat
            </Button>
          )}
        </div>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-6">
          {messages.length === 0 ? (
            <div className="mx-auto flex h-full max-w-xl flex-col justify-center">
              <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                Ask anything from your files
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Upload PDFs, CSVs, web URLs, or notes on the left. Every answer
                is grounded strictly in your selected sources with inline
                citations.
              </p>

              <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {STARTER_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void handleAsk(q)}
                    className="rounded-xl border border-border bg-card p-3 text-left text-xs text-foreground transition-colors hover:bg-muted/60"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-2xl space-y-6 pb-4">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-3xl bg-muted px-4 py-2.5 text-[13px] text-foreground">
                      {m.content}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="space-y-3">
                    <div
                      className={cn(
                        "whitespace-pre-wrap text-[13.5px] leading-relaxed",
                        m.error ? "text-destructive" : "text-foreground"
                      )}
                    >
                      {m.content}
                    </div>

                    {m.citations && m.citations.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.citations.map((c) => (
                          <button
                            key={`${m.id}-c-${c.index}`}
                            type="button"
                            onClick={() =>
                              setActiveCitation(
                                activeCitation?.index === c.index &&
                                  activeCitation.source_id === c.source_id
                                  ? null
                                  : c
                              )
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                              activeCitation?.index === c.index &&
                                activeCitation.source_id === c.source_id
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border bg-card text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <span className="font-semibold text-foreground">
                              [{c.index}]
                            </span>
                            <span className="max-w-[160px] truncate">
                              {c.source_title}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              )}

              {asking && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  Searching MongoDB chunks and generating grounded answer…
                </div>
              )}
            </div>
          )}
        </div>

        {/* Selected Citation Preview Strip */}
        {activeCitation && (
          <div className="border-t border-border bg-card/60 px-6 py-3">
            <div className="mx-auto flex max-w-2xl items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="text-[11px] font-medium text-foreground">
                  [{activeCitation.index}] {activeCitation.source_title}
                  <span className="ml-2 text-muted-foreground tabular-nums">
                    Score: {activeCitation.score}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {activeCitation.snippet}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveCitation(null)}
                aria-label="Close citation"
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Floating Composer */}
        <div className="shrink-0 px-6 pb-5 pt-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAsk(question);
            }}
            className="mx-auto flex max-w-2xl items-center gap-2 rounded-3xl border border-border bg-card px-4 py-2 shadow-sm focus-within:border-primary/50"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                sources.length > 0
                  ? `Ask a question across ${selectedIds.size || sources.length} source(s)…`
                  : "Upload a PDF or paste a note first, then ask anything…"
              }
              className="h-8 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <button
              type="submit"
              disabled={!question.trim() || asking}
              aria-label="Ask notebook"
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
                question.trim() && !asking
                  ? "bg-primary text-primary-foreground hover:opacity-90"
                  : "bg-muted text-muted-foreground"
              )}
            >
              <ArrowUp className="size-4" />
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
