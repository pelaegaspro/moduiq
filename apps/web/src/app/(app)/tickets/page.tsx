"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LifeBuoy, Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { createTicket, listTickets, updateTicket } from "@/lib/api-client";

export default function TicketsPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = React.useState<string>("");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [subject, setSubject] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [channel, setChannel] = React.useState("whatsapp");
  const [priority, setPriority] = React.useState("medium");

  const ticketsQuery = useQuery({
    queryKey: ["tickets", statusFilter],
    queryFn: () => listTickets(statusFilter || undefined),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createTicket({
        subject: subject.trim(),
        description: description.trim(),
        channel,
        priority,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setSubject("");
      setDescription("");
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      updateTicket(id, { status }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
  });

  const tickets = ticketsQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex flex-wrap items-center gap-4">
          <Tabs
            value={statusFilter || "all"}
            onValueChange={(v) => setStatusFilter(v === "all" ? "" : String(v))}
          >
            <TabsList variant="line">
              {["all", "open", "in_progress", "waiting", "resolved", "closed"].map((st) => (
                <TabsTrigger key={st} value={st} className="text-xs capitalize">
                  {st === "all" ? "All" : st.replace("_", " ")}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
            {tickets.length} {tickets.length === 1 ? "ticket" : "tickets"}
          </span>
        </div>
        <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" /> New ticket
        </Button>
      </div>

      <div className="overflow-hidden border-t border-border">
        <CardContent className="p-0">
          {ticketsQuery.isLoading ? (
            <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" /> Loading tickets…
            </div>
          ) : tickets.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                <LifeBuoy className="size-5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-foreground">No support tickets yet</div>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Log customer issues, refunds, or delivery questions to track resolution.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="size-3.5" /> Create first ticket
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Ticket</th>
                    <th className="px-4 py-3 font-medium">Subject</th>
                    <th className="px-4 py-3 font-medium">Channel</th>
                    <th className="px-4 py-3 font-medium">Priority</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {tickets.map((t) => (
                    <tr key={t.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{t.ticket_number}</td>
                      <td className="px-4 py-3 font-medium">{t.subject}</td>
                      <td className="px-4 py-3 capitalize text-muted-foreground">{t.channel.replace("_", " ")}</td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={t.priority === "urgent" ? "destructive" : "outline"}
                          className="rounded-md text-[11px] font-normal capitalize"
                        >
                          {t.priority}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Select
                          value={t.status}
                          onValueChange={(val) => {
                            if (val) updateMutation.mutate({ id: t.id, status: String(val) });
                          }}
                        >
                          <SelectTrigger className="h-8 w-[124px] rounded-lg bg-card text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="open" className="text-xs">Open</SelectItem>
                            <SelectItem value="in_progress" className="text-xs">In progress</SelectItem>
                            <SelectItem value="waiting" className="text-xs">Waiting</SelectItem>
                            <SelectItem value="resolved" className="text-xs">Resolved</SelectItem>
                            <SelectItem value="closed" className="text-xs">Closed</SelectItem>
                          </SelectContent>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New support ticket</DialogTitle>
            <DialogDescription>Log a customer issue or service request.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1.5">
              <Label>Subject</Label>
              <Input
                placeholder="Delayed delivery for ORD-…"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="h-9 rounded-lg text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label>Channel</Label>
                <Select value={channel} onValueChange={(v) => v && setChannel(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="whatsapp" className="text-xs">WhatsApp</SelectItem>
                    <SelectItem value="email" className="text-xs">Email</SelectItem>
                    <SelectItem value="phone" className="text-xs">Phone</SelectItem>
                    <SelectItem value="web_chat" className="text-xs">Web chat</SelectItem>
                    <SelectItem value="manual" className="text-xs">Manual</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Priority</Label>
                <Select value={priority} onValueChange={(v) => v && setPriority(String(v))}>
                  <SelectTrigger className="h-9 w-full rounded-lg bg-card text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low" className="text-xs">Low</SelectItem>
                    <SelectItem value="medium" className="text-xs">Medium</SelectItem>
                    <SelectItem value="high" className="text-xs">High</SelectItem>
                    <SelectItem value="urgent" className="text-xs">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea
                rows={3}
                placeholder="Details of the customer issue…"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-8 rounded-lg text-xs" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-8 rounded-lg text-xs"
              disabled={!subject.trim() || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? "Creating…" : "Create ticket"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
