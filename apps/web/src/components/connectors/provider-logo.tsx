import {
  siAirtable,
  siAsana,
  siGithub,
  siGmail,
  siGoogleads,
  siGooglecalendar,
  siGoogledrive,
  siHubspot,
  siJira,
  siLinear,
  siMeta,
  siN8n,
  siNotion,
  siRazorpay,
  siShopify,
  siSnapchat,
  siStripe,
  siTiktok,
  siTrello,
  siZapier,
} from "simple-icons";
import { Link2 } from "lucide-react";

interface LogoData {
  path: string;
  hex: string;
  bgHex?: string;
}

// Icons removed from recent simple-icons releases, kept as local paths
// (simple-icons v11, CC0).
const LINKEDIN_PATH =
  "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z";
const SLACK_PATH =
  "M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312zM18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312zM15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z";
const SALESFORCE_PATH =
  "M10.006 5.415a4.195 4.195 0 013.045-1.306c1.56 0 2.954.9 3.69 2.205.63-.3 1.35-.45 2.1-.45 2.85 0 5.159 2.34 5.159 5.22s-2.31 5.22-5.176 5.22c-.345 0-.69-.044-1.02-.104a3.75 3.75 0 01-3.3 1.95c-.6 0-1.155-.15-1.65-.375A4.314 4.314 0 018.88 20.4a4.302 4.302 0 01-4.05-2.82c-.27.062-.54.076-.825.076-2.204 0-4.005-1.8-4.005-4.05 0-1.5.811-2.805 2.01-3.51-.255-.57-.39-1.2-.39-1.846 0-2.58 2.1-4.65 4.65-4.65 1.53 0 2.85.705 3.72 1.8";

const PROVIDER_LOGOS: Record<string, LogoData> = {
  slack: { path: SLACK_PATH, hex: "4A154B" },
  salesforce: { path: SALESFORCE_PATH, hex: "00A1E0" },
  notion: siNotion,
  linear: siLinear,
  n8n: siN8n,
  gmail: siGmail,
  google_calendar: siGooglecalendar,
  google_drive: siGoogledrive,
  github: siGithub,
  hubspot: siHubspot,
  jira: siJira,
  asana: siAsana,
  trello: siTrello,
  stripe: siStripe,
  razorpay: { path: siRazorpay.path, hex: "3395FF", bgHex: "0C2451" },
  shopify: siShopify,
  zapier: siZapier,
  airtable: siAirtable,
  meta_ads: siMeta,
  google_ads: siGoogleads,
  tiktok_ads: siTiktok,
  linkedin_ads: { path: LINKEDIN_PATH, hex: "0A66C2" },
  snapchat_ads: { path: siSnapchat.path, hex: "111827", bgHex: "FFFC00" },
};

export function ProviderLogo({
  provider,
  className = "",
}: {
  provider: string;
  className?: string;
}) {
  const logo = PROVIDER_LOGOS[provider];
  if (!logo) {
    const localAssets: Record<string, { src: string; alt: string; bg: string }> = {
      tabby: { src: "/payments/tabby.svg", alt: "Tabby", bg: "#3BFFB3" },
      cashfree: { src: "/payments/cashfree.svg", alt: "Cashfree", bg: "#FFFFFF" },
      paytabs: { src: "/payments/paytabs.svg", alt: "PayTabs", bg: "#FFFFFF" },
      telr: { src: "/payments/telr.png", alt: "Telr", bg: "#FFFFFF" },
    };
    const asset = localAssets[provider];
    if (asset) {
      return (
        <span
          className={`inline-flex h-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border px-1.5 py-0.5 ${className}`}
          style={{ backgroundColor: asset.bg }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={asset.src}
            alt={asset.alt}
            className="h-full w-full object-contain"
            draggable={false}
          />
        </span>
      );
    }
    return (
      <span
        aria-hidden="true"
        className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground ${className}`}
      >
        <Link2 className="size-3.5" />
      </span>
    );
  }
  const hasCustomBg = Boolean(logo.bgHex);
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border p-1 ${
        hasCustomBg ? "border-black/15" : "bg-white"
      } ${className}`}
      style={hasCustomBg ? { backgroundColor: `#${logo.bgHex}` } : undefined}
    >
      <svg viewBox="0 0 24 24" className="size-full" fill={`#${logo.hex}`}>
        <path d={logo.path} />
      </svg>
    </span>
  );
}
