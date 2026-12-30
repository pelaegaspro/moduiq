"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Loader2,
  PhoneCall,
  Play,
  Square,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  getUserView,
  getWeeklyBriefing,
  putUserView,
  triggerWeeklyBriefingCall,
} from "@/lib/api-client";
import { formatAed } from "@/lib/crm-constants";

type LangCode = "en" | "ta" | "ar";

const DAYS = [
  "Friday",
  "Thursday",
  "Saturday",
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
] as const;

export default function VoiceBriefingPage() {
  const queryClient = useQueryClient();
  const { data: me } = useMe();

  const [draft, setDraft] = React.useState<{
    enabled?: boolean;
    phoneNumber?: string;
    recipientName?: string;
    callDay?: string;
    callTime?: string;
    language?: LangCode;
    webhookUrl?: string;
  }>({});
  const [speaking, setSpeaking] = React.useState(false);
  const [notice, setNotice] = React.useState<{
    tone: "error" | "ok";
    text: string;
  } | null>(null);

  const canManage = Boolean(me?.permissions.includes("tenant:update"));

  const prefsQuery = useQuery({
    queryKey: ["user-view", "weekly_voice_briefing"],
    queryFn: () => getUserView("weekly_voice_briefing"),
  });

  const saved = prefsQuery.data?.layout_json ?? {};
  const enabled =
    draft.enabled ??
    (typeof saved.enabled === "boolean" ? saved.enabled : true);
  const phoneNumber =
    draft.phoneNumber ??
    (typeof saved.phone_number === "string" ? saved.phone_number : "");
  const recipientName =
    draft.recipientName ??
    (typeof saved.recipient_name === "string"
      ? saved.recipient_name
      : me?.user.full_name ?? "");
  const callDay =
    draft.callDay ??
    (typeof saved.call_day === "string" ? saved.call_day : "Friday");
  const callTime =
    draft.callTime ??
    (typeof saved.call_time === "string" ? saved.call_time : "18:00");
  const language: LangCode =
    draft.language ??
    (saved.language === "ta" || saved.language === "ar" || saved.language === "en"
      ? saved.language
      : "en");
  const webhookUrl =
    draft.webhookUrl ??
    (typeof saved.webhook_url === "string" ? saved.webhook_url : "");

  const setEnabled = (v: boolean) => setDraft((d) => ({ ...d, enabled: v }));
  const setPhoneNumber = (v: string) =>
    setDraft((d) => ({ ...d, phoneNumber: v }));
  const setRecipientName = (v: string) =>
    setDraft((d) => ({ ...d, recipientName: v }));
  const setCallDay = (v: string) => setDraft((d) => ({ ...d, callDay: v }));
  const setCallTime = (v: string) => setDraft((d) => ({ ...d, callTime: v }));
  const setLanguage = (v: LangCode) => setDraft((d) => ({ ...d, language: v }));
  const setWebhookUrl = (v: string) =>
    setDraft((d) => ({ ...d, webhookUrl: v }));

  const briefingQuery = useQuery({
    queryKey: ["weekly-briefing", language],
    queryFn: () => getWeeklyBriefing(language),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      putUserView("weekly_voice_briefing", {
        enabled,
        phone_number: phoneNumber.trim(),
        recipient_name: recipientName.trim(),
        call_day: callDay,
        call_time: callTime,
        language,
        webhook_url: webhookUrl.trim(),
      }),
    onSuccess: () => {
      setNotice({
        tone: "ok",
        text: "Weekly voice briefing settings saved.",
      });
      void queryClient.invalidateQueries({
        queryKey: ["user-view", "weekly_voice_briefing"],
      });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  const callMutation = useMutation({
    mutationFn: () =>
      triggerWeeklyBriefingCall({
        phone_number: phoneNumber.trim(),
        webhook_url: webhookUrl.trim(),
        language,
        recipient_name: recipientName.trim() || me?.user.full_name,
      }),
    onSuccess: (res) => {
      setNotice({
        tone: "ok",
        text: `Briefing call payload sent to your voice webhook (HTTP ${res.webhook_status}).`,
      });
    },
    onError: (err: Error) => {
      setNotice({ tone: "error", text: err.message });
    },
  });

  function toggleSpeechPreview() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setNotice({
        tone: "error",
        text: "Speech preview is not supported in this browser.",
      });
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const text = briefingQuery.data?.spoken_script ?? "";
    if (!text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = language === "ta" ? "ta-IN" : language === "ar" ? "ar-AE" : "en-US";
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utter);
  }

  React.useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const metrics = briefingQuery.data?.metrics;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-semibold tracking-tight">
            Weekly Voice Briefing
          </h2>
          <Badge variant="outline" className="text-[11px] font-normal">
            {enabled ? `${callDay} · ${callTime}` : "Paused"}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Automatically send a spoken end-of-week overview to the owner or admin
          phone number every {callDay}.
        </p>
      </div>

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error"
              ? "rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              : "rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
          }
        >
          {notice.text}
        </div>
      )}

      {/* Live 7-day summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "New (7d)", value: metrics ? String(metrics.new_leads_7d) : "—" },
          { label: "Won (7d)", value: metrics ? String(metrics.won_leads_7d) : "—" },
          {
            label: "Open Pipeline",
            value: metrics ? formatAed(metrics.open_pipeline_aed) : "—",
          },
          {
            label: "Calls Logged",
            value: metrics ? String(metrics.calls_logged_7d) : "—",
          },
          {
            label: "Overdue Tasks",
            value: metrics ? String(metrics.overdue_tasks) : "—",
          },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-lg border border-border bg-card px-3.5 py-3"
          >
            <p className="text-[11px] text-muted-foreground">{stat.label}</p>
            <p className="mt-1 text-base font-semibold tracking-tight tabular-nums text-foreground">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Spoken script preview */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <Volume2 className="size-4 text-muted-foreground" />
                Live spoken briefing preview
              </CardTitle>
              <CardDescription className="text-xs">
                Generated from your last 7 days of records, logged calls, and tasks.
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!briefingQuery.data?.spoken_script}
              onClick={toggleSpeechPreview}
            >
              {speaking ? (
                <>
                  <Square className="size-3" />
                  Stop preview
                </>
              ) : (
                <>
                  <Play className="size-3" />
                  Preview speech
                </>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {briefingQuery.isLoading ? (
            <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Preparing this week&apos;s summary…
            </div>
          ) : (
            <p className="rounded-md border border-border/70 bg-muted/30 p-3.5 text-xs leading-relaxed text-foreground/90">
              {briefingQuery.data?.spoken_script}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Call schedule & voice webhook configuration */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <PhoneCall className="size-4 text-muted-foreground" />
            Schedule &amp; phone delivery
          </CardTitle>
          <CardDescription className="text-xs">
            Connect an HTTPS voice webhook (n8n, Twilio Voice, Vapi, or Retell
            AI) to dial your phone automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setNotice(null);
              saveMutation.mutate();
            }}
            className="space-y-4"
          >
            <button
              type="button"
              onClick={() => setEnabled(!enabled)}
              className="flex items-center gap-2.5 text-xs"
            >
              <span
                className={`flex size-4 items-center justify-center rounded border transition-colors ${
                  enabled
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-transparent"
                }`}
              >
                {enabled && <Check className="size-2.5 stroke-[2.5]" />}
              </span>
              <span className="font-medium text-foreground">
                Enable weekly Friday overview call
              </span>
            </button>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="briefing-recipient" className="text-xs">
                  Recipient name
                </Label>
                <Input
                  id="briefing-recipient"
                  placeholder="Founder / Owner"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="briefing-phone" className="text-xs">
                  Direct phone number (with country code)
                </Label>
                <Input
                  id="briefing-phone"
                  type="tel"
                  placeholder="+971 50 123 4567"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="briefing-day" className="text-xs">
                  Call day
                </Label>
                <Select
                  value={callDay}
                  onValueChange={(v) => {
                    if (v) setCallDay(v);
                  }}
                >
                  <SelectTrigger id="briefing-day" className="h-9 w-full text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DAYS.map((d) => (
                      <SelectItem key={d} value={d}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="briefing-time" className="text-xs">
                    Time ({me?.tenant.timezone ?? "Asia/Dubai"})
                  </Label>
                  <Input
                    id="briefing-time"
                    type="time"
                    value={callTime}
                    onChange={(e) => setCallTime(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="briefing-lang" className="text-xs">
                    Language
                  </Label>
                  <Select
                    value={language}
                    onValueChange={(v) => {
                      if (v) setLanguage(v as LangCode);
                    }}
                  >
                    <SelectTrigger id="briefing-lang" className="h-9 w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en">English</SelectItem>
                      <SelectItem value="ta">Tamil</SelectItem>
                      <SelectItem value="ar">Arabic</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="briefing-webhook" className="text-xs">
                Voice call webhook URL (HTTPS)
              </Label>
              <Input
                id="briefing-webhook"
                type="url"
                placeholder="https://n8n.yourdomain.com/webhook/weekly-voice-call"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-muted-foreground">
                Point this at your n8n, Twilio Voice, Vapi, or Retell AI
                endpoint to dial the number above using the signed briefing
                payload.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  !canManage ||
                  !phoneNumber.trim() ||
                  !webhookUrl.trim() ||
                  callMutation.isPending
                }
                onClick={() => {
                  setNotice(null);
                  callMutation.mutate();
                }}
              >
                {callMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <PhoneCall className="size-3.5" />
                )}
                Trigger test call
              </Button>
              <Button type="submit" size="sm" disabled={saveMutation.isPending}>
                {saveMutation.isPending && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                Save settings
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
