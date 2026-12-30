"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Filter, Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { createSegment, deleteSegment, listSegments } from "@/lib/api-client";

export default function SegmentsPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [stage, setStage] = React.useState("");
  const [source, setSource] = React.useState("");
  const [minScore, setMinScore] = React.useState("");
  const [minVal, setMinVal] = React.useState("");

  const segmentsQuery = useQuery({
    queryKey: ["segments"],
    queryFn: listSegments,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createSegment({
        name: name.trim(),
        description: description.trim(),
        filter_json: {
          stage: stage || undefined,
          source: source || undefined,
          min_score: minScore ? Number(minScore) : undefined,
          min_value_aed: minVal ? Number(minVal) : undefined,
        },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName("");
      setDescription("");
      setStage("");
      setSource("");
      setMinScore("");
      setMinVal("");
      void queryClient.invalidateQueries({ queryKey: ["segments"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSegment(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["segments"] });
    },
  });

  const segments = segmentsQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <span className="text-xs text-muted-foreground tabular-nums">
          {segments.length} {segments.length === 1 ? "segment" : "segments"}
        </span>
        <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" /> New segment
        </Button>
      </div>

      {segmentsQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center rounded-xl border border-border bg-card text-xs text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" /> Loading segments…
        </div>
      ) : segments.length === 0 ? (
        <Card className="rounded-xl border-border">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
              <Filter className="size-5 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-foreground">No segments yet</div>
              <p className="max-w-sm text-xs text-muted-foreground">
                Group records by stage, source, lead score, or deal value.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-3.5" /> Create first segment
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {segments.map((seg) => (
            <Card key={seg.id} className="rounded-xl border-border">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="truncate text-sm font-semibold">{seg.name}</CardTitle>
                    {seg.description && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{seg.description}</p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${seg.name}`}
                    className="size-8 rounded-lg text-muted-foreground hover:text-destructive"
                    onClick={() => deleteMutation.mutate(seg.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tracking-tight tabular-nums">{seg.match_count}</span>
                  <span className="text-xs text-muted-foreground">matching records</span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {seg.filter_json.stage && (
                    <Badge variant="outline" className="rounded-md text-[11px] font-normal">
                      Stage: {seg.filter_json.stage}
                    </Badge>
                  )}
                  {seg.filter_json.source && (
                    <Badge variant="outline" className="rounded-md text-[11px] font-normal">
                      Source: {seg.filter_json.source}
                    </Badge>
                  )}
                  {seg.filter_json.min_score !== undefined && (
                    <Badge variant="outline" className="rounded-md text-[11px] font-normal tabular-nums">
                      Score ≥ {seg.filter_json.min_score}
                    </Badge>
                  )}
                  {seg.filter_json.min_value_aed !== undefined && (
                    <Badge variant="outline" className="rounded-md text-[11px] font-normal tabular-nums">
                      AED ≥ {seg.filter_json.min_value_aed.toLocaleString()}
                    </Badge>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New segment</DialogTitle>
            <DialogDescription>Records matching these rules are counted live.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label>Segment name</Label>
              <Input
                placeholder="Hot WhatsApp Leads"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Input
                placeholder="High-intent inbound prospects"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>Stage</Label>
                <Select
                  value={stage || "__any__"}
                  onValueChange={(v) => setStage(!v || v === "__any__" ? "" : String(v))}
                >
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue placeholder="Any stage" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__any__" className="text-xs">Any stage</SelectItem>
                    <SelectItem value="new" className="text-xs">New</SelectItem>
                    <SelectItem value="qualified" className="text-xs">Qualified</SelectItem>
                    <SelectItem value="proposal" className="text-xs">Proposal</SelectItem>
                    <SelectItem value="negotiation" className="text-xs">Negotiation</SelectItem>
                    <SelectItem value="won" className="text-xs">Won</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Source</Label>
                <Select
                  value={source || "__any__"}
                  onValueChange={(v) => setSource(!v || v === "__any__" ? "" : String(v))}
                >
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue placeholder="Any source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__any__" className="text-xs">Any source</SelectItem>
                    <SelectItem value="whatsapp" className="text-xs">WhatsApp</SelectItem>
                    <SelectItem value="meta_ads" className="text-xs">Meta Ads</SelectItem>
                    <SelectItem value="website" className="text-xs">Website</SelectItem>
                    <SelectItem value="referral" className="text-xs">Referral</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>Min score (0–100)</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  placeholder="70"
                  value={minScore}
                  onChange={(e) => setMinScore(e.target.value)}
                  className="h-9 rounded-lg text-xs tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Min value (AED)</Label>
                <Input
                  type="number"
                  min={0}
                  placeholder="20000"
                  value={minVal}
                  onChange={(e) => setMinVal(e.target.value)}
                  className="h-9 rounded-lg text-xs tabular-nums"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              disabled={!name.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? "Creating…" : "Create segment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
