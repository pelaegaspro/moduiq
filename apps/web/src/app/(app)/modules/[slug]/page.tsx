"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Kanban,
  Loader2,
  Plus,
  Table as TableIcon,
} from "lucide-react";
import { DynamicWidgetRenderer, ModuleIcon } from "@/components/dynamic/widget-registry";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMe } from "@/hooks/use-me";
import {
  createModuleRecord,
  deleteModuleRecord,
  fetchActiveManifests,
  listModuleRecords,
  restoreModuleRecord,
  updateModuleRecord,
} from "@/lib/api-client";

export default function DynamicModulePage() {
  const params = useParams<{ slug: string }>();
  const slug = String(params.slug ?? "").toLowerCase();
  const queryClient = useQueryClient();
  const { data: me } = useMe();

  const [viewMode, setViewMode] = React.useState<"table" | "board">("table");
  const [showArchived, setShowArchived] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [formData, setFormData] = React.useState<Record<string, unknown>>({});
  const [formError, setFormError] = React.useState<string | null>(null);

  const canWrite = Boolean(me?.permissions.includes("leads:write"));
  const canDelete = Boolean(me?.permissions.includes("leads:delete"));
  const canRestore = Boolean(me?.permissions.includes("leads:restore"));

  const manifestsQuery = useQuery({
    queryKey: ["active-manifests"],
    queryFn: fetchActiveManifests,
  });

  const activeEntry = manifestsQuery.data?.find(
    (m) => m.slug.toLowerCase() === slug
  );
  const manifest = activeEntry?.manifest;

  const recordsQuery = useQuery({
    queryKey: ["module-records", slug, { include_deleted: showArchived }],
    queryFn: () => listModuleRecords(slug, { include_deleted: showArchived }),
    enabled: Boolean(manifest),
  });

  const createMutation = useMutation({
    mutationFn: (payload: {
      title: string;
      status?: string;
      data_json: Record<string, unknown>;
    }) => createModuleRecord(slug, payload),
    onSuccess: () => {
      setCreateOpen(false);
      setTitle("");
      setFormData({});
      setFormError(null);
      void queryClient.invalidateQueries({ queryKey: ["module-records", slug] });
    },
    onError: (err: Error) => setFormError(err.message),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, nextStatus }: { id: string; nextStatus: string }) =>
      updateModuleRecord(slug, id, { status: nextStatus }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["module-records", slug] });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => deleteModuleRecord(slug, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["module-records", slug] });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => restoreModuleRecord(slug, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["module-records", slug] });
    },
  });

  if (manifestsQuery.isLoading) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-border py-16 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Loading module…
      </div>
    );
  }

  if (!activeEntry || !manifest) {
    return (
      <div className="space-y-3 rounded-lg border border-dashed border-border p-10 text-center">
        <p className="text-sm font-medium">Module not active in this workspace</p>
        <p className="text-xs text-muted-foreground">
          Enable it from the Marketplace or create a custom screen in Screen Studio.
        </p>
        <div className="flex justify-center gap-2 pt-2">
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href="/marketplace" />}
          >
            Open Marketplace
          </Button>
          <Button size="sm" nativeButton={false} render={<Link href="/studio" />}>
            Open Screen Studio
          </Button>
        </div>
      </div>
    );
  }

  const hasBoard = manifest.widgets.some((w) => w.type === "kanban_board");
  const visibleRecords = showArchived
    ? (recordsQuery.data ?? []).filter((r) => Boolean(r.deleted_at))
    : (recordsQuery.data ?? []).filter((r) => !r.deleted_at);

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <ModuleIcon name={manifest.icon} className="size-5 text-foreground" />
            <h2 className="text-xl font-semibold tracking-tight">
              {manifest.title}
            </h2>
            <Badge variant="outline" className="text-[10px] font-normal capitalize">
              {activeEntry.visibility} · v{activeEntry.version}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {manifest.description || activeEntry.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasBoard && !showArchived && (
            <div className="inline-flex h-8 items-center rounded-md border border-border bg-muted/40 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium ${
                  viewMode === "table"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <TableIcon className="size-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode("board")}
                className={`inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium ${
                  viewMode === "board"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Kanban className="size-3.5" />
                Board
              </button>
            </div>
          )}

          {canRestore && (
            <Button
              size="sm"
              variant={showArchived ? "secondary" : "outline"}
              onClick={() => setShowArchived((prev) => !prev)}
            >
              <Archive className="size-3.5" />
              {showArchived ? "Active" : "Archive"}
            </Button>
          )}

          {canWrite && (
            <Button
              size="sm"
              onClick={() => {
                setStatus(manifest.statuses[0]?.key ?? "open");
                setCreateOpen(true);
              }}
            >
              <Plus className="size-3.5" />
              New entry
            </Button>
          )}
        </div>
      </div>

      {recordsQuery.isLoading ? (
        <div className="flex items-center justify-center rounded-lg border border-border py-12 text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Loading records…
        </div>
      ) : (
        <DynamicWidgetRenderer
          manifest={manifest}
          records={visibleRecords}
          viewMode={showArchived ? "table" : viewMode}
          canDelete={canDelete}
          canRestore={canRestore}
          onStatusChange={
            canWrite
              ? (id, nextStatus) => statusMutation.mutate({ id, nextStatus })
              : undefined
          }
          onArchive={canDelete ? (id) => archiveMutation.mutate(id) : undefined}
          onRestore={canRestore ? (id) => restoreMutation.mutate(id) : undefined}
        />
      )}

      {/* Auto-generated Create Record dialog from manifest.fields */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError(null);
              createMutation.mutate({
                title: title.trim(),
                status,
                data_json: formData,
              });
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>New {manifest.title} entry</DialogTitle>
              <DialogDescription>
                Add a new entry to this module.
              </DialogDescription>
            </DialogHeader>

            {formError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {formError}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="dyn-title" className="text-xs">
                  Title *
                </Label>
                <Input
                  id="dyn-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="dyn-status" className="text-xs">
                  Status
                </Label>
                <Select
                  value={status}
                  onValueChange={(v) => {
                    if (v) setStatus(v);
                  }}
                >
                  <SelectTrigger id="dyn-status" className="h-8 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {manifest.statuses.map((st) => (
                      <SelectItem key={st.key} value={st.key}>
                        {st.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {manifest.fields.map((field) => (
                <div key={field.key} className="space-y-1">
                  <Label htmlFor={`dyn-f-${field.key}`} className="text-xs">
                    {field.label}
                    {field.required ? " *" : ""}
                  </Label>
                  {field.type === "select" ? (
                    <Select
                      value={String(formData[field.key] ?? "") || "__none__"}
                      onValueChange={(v) => {
                        if (v !== null) {
                          setFormData((prev) => ({
                            ...prev,
                            [field.key]: v === "__none__" ? "" : v,
                          }));
                        }
                      }}
                    >
                      <SelectTrigger id={`dyn-f-${field.key}`} className="h-8 w-full text-xs">
                        <SelectValue placeholder="Select…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">Select…</SelectItem>
                        {(field.options ?? []).map((opt) => (
                          <SelectItem key={opt} value={opt}>
                            {opt}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : field.type === "boolean" ? (
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={Boolean(formData[field.key])}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            [field.key]: e.target.checked,
                          }))
                        }
                      />
                      Enabled
                    </label>
                  ) : (
                    <Input
                      id={`dyn-f-${field.key}`}
                      type={
                        field.type === "number" || field.type === "currency_aed"
                          ? "number"
                          : field.type === "date"
                            ? "date"
                            : "text"
                      }
                      step={field.type === "currency_aed" ? "0.01" : "any"}
                      required={field.required}
                      value={String(formData[field.key] ?? "")}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          [field.key]:
                            field.type === "number" || field.type === "currency_aed"
                              ? e.target.value === ""
                                ? undefined
                                : Number(e.target.value)
                              : e.target.value,
                        }))
                      }
                    />
                  )}
                </div>
              ))}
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
              <Button
                type="submit"
                size="sm"
                disabled={createMutation.isPending}
              >
                {createMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Save entry
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
