"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Globe, Loader2, Plus, Search } from "lucide-react";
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
import { createCompany, listCompanies } from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";

export default function CompaniesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [domain, setDomain] = React.useState("");
  const [industry, setIndustry] = React.useState("");
  const [country, setCountry] = React.useState("UAE");
  const [phone, setPhone] = React.useState("");
  const [revenue, setRevenue] = React.useState("");

  const companiesQuery = useQuery({
    queryKey: ["companies", search],
    queryFn: () => listCompanies(search),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createCompany({
        name: name.trim(),
        domain: domain.trim() || undefined,
        industry: industry.trim() || undefined,
        country: country.trim() || "UAE",
        phone: phone.trim() || undefined,
        annual_revenue_aed: revenue ? Number(revenue) : 0,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName("");
      setDomain("");
      setIndustry("");
      setPhone("");
      setRevenue("");
      void queryClient.invalidateQueries({ queryKey: ["companies"] });
    },
  });

  const companies = companiesQuery.data ?? [];
  const totalRevenue = companies.reduce((sum, c) => sum + (c.annual_revenue_aed ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              placeholder="Search companies or domains…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 rounded-lg pl-8 text-xs"
            />
          </div>
          <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
            {companies.length} {companies.length === 1 ? "company" : "companies"}
            {totalRevenue > 0 ? ` · ${formatAed(totalRevenue)} revenue` : ""}
          </span>
        </div>
        <Button size="sm" className="h-8 gap-1.5 rounded-lg text-xs" onClick={() => setCreateOpen(true)}>
          <Plus className="size-3.5" /> New company
        </Button>
      </div>

      <div className="overflow-hidden border-t border-border">
        <CardContent className="p-0">
          {companiesQuery.isLoading ? (
            <div className="flex h-40 items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" /> Loading companies…
            </div>
          ) : companies.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted/50">
                <Building2 className="size-5 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-foreground">No companies yet</div>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Create your first B2B account to group contacts and deals together.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-1 h-8 gap-1.5 rounded-lg text-xs"
                onClick={() => setCreateOpen(true)}
              >
                <Plus className="size-3.5" /> Create first company
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">Company</th>
                    <th className="px-4 py-3 font-medium">Domain</th>
                    <th className="px-4 py-3 font-medium">Industry</th>
                    <th className="px-4 py-3 font-medium">Country</th>
                    <th className="px-4 py-3 text-right font-medium">Contacts</th>
                    <th className="px-4 py-3 text-right font-medium">Annual revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {companies.map((c) => (
                    <tr key={c.id} className="hover:bg-muted/20">
                      <td className="px-4 py-3 font-medium">{c.name}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {c.domain ? (
                          <span className="inline-flex items-center gap-1">
                            <Globe className="size-3.5" /> {c.domain}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3">{c.industry ?? "—"}</td>
                      <td className="px-4 py-3">{c.country}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <Badge variant="secondary" className="rounded-md text-[11px] font-normal tabular-nums">
                          {c.lead_count}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {formatAed(c.annual_revenue_aed)}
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
            <DialogTitle>New Company</DialogTitle>
            <DialogDescription>Add a B2B account to associate contacts and deals.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <Label>Company Name</Label>
              <Input placeholder="Al Noor Medical Group" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label>Domain</Label>
                <Input placeholder="alnoor.ae" value={domain} onChange={(e) => setDomain(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Industry</Label>
                <Input placeholder="Healthcare" value={industry} onChange={(e) => setIndustry(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label>Country</Label>
                <Input value={country} onChange={(e) => setCountry(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Annual Revenue (AED)</Label>
                <Input type="number" min={0} placeholder="500000" value={revenue} onChange={(e) => setRevenue(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Phone</Label>
              <Input placeholder="+971 4 000 0000" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button disabled={!name.trim() || createMutation.isPending} onClick={() => createMutation.mutate()}>
              {createMutation.isPending ? "Creating…" : "Create Company"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
