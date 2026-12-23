import {
  siClaudecode,
  siCursor,
  siGooglegemini,
  siGoogle,
  siMailchimp,
  siN8n,
  siQuickbooks,
  siResend,
  siShopify,
  siStripe,
  siWhatsapp,
} from "simple-icons";

interface BrandData {
  title: string;
  path: string;
  hex: string;
}

// Icons removed from recent simple-icons releases, kept as local paths
// (simple-icons v11, CC0).
const DOCUSIGN_PATH =
  "M9.517 3.31h4.966v6.621h3.31L12 16.552 6.207 9.931h3.31V3.31zM0 19.034h24v1.655H0v-1.655z";

const BRAND_LOGOS: Record<string, BrandData> = {
  google: siGoogle,
  claude_code: siClaudecode,
  google_gemini: siGooglegemini,
  cursor: siCursor,
  whatsapp: siWhatsapp,
  n8n: siN8n,
  stripe: siStripe,
  shopify: siShopify,
  quickbooks: siQuickbooks,
  mailchimp: siMailchimp,
  resend: siResend,
  docusign: { title: "DocuSign", path: DOCUSIGN_PATH, hex: "4C00FF" },
};

/** Real brand logo in a white tile. Returns null when no logo is known. */
export function BrandLogo({
  name,
  className = "",
}: {
  name?: string;
  className?: string;
}) {
  const logo = name ? BRAND_LOGOS[name] : undefined;
  if (!logo) return null;
  return (
    <span
      role="img"
      aria-label={`${logo.title} logo`}
      className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-white p-1 ${className}`}
    >
      <svg viewBox="0 0 24 24" className="size-full" fill={`#${logo.hex}`}>
        <path d={logo.path} />
      </svg>
    </span>
  );
}
