import {
  computeMrzCheckDigit,
  parseEmiratesIdText,
} from "@/lib/emirates-id-parser";

export type DetectedDocumentType =
  | "Emirates ID"
  | "Passport"
  | "UAE Trade License"
  | "VAT / TRN Certificate"
  | "Residence / Entry Visa"
  | "Insurance / Medical Card"
  | "Invoice / Quotation"
  | "Contract / Agreement"
  | "General Document";

export const DOCUMENT_TYPE_OPTIONS: DetectedDocumentType[] = [
  "Emirates ID",
  "Passport",
  "UAE Trade License",
  "VAT / TRN Certificate",
  "Residence / Entry Visa",
  "Insurance / Medical Card",
  "Invoice / Quotation",
  "Contract / Agreement",
  "General Document",
];

export interface ExtractedDocField {
  key: string;
  label: string;
  value: string;
}

export interface DocumentAnalysisResult {
  documentType: DetectedDocumentType;
  confidence: "High" | "Medium" | "Low";
  verified: boolean;
  suggestedName?: string;
  fields: ExtractedDocField[];
}

function fixDigits(raw: string): string {
  return raw
    .replace(/O/g, "0")
    .replace(/Q/g, "0")
    .replace(/D/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/Z/g, "2")
    .replace(/S/g, "5")
    .replace(/B/g, "8");
}

function mrzDateToIso(yyMMdd: string, isExpiry: boolean): string {
  const digits = fixDigits(yyMMdd);
  if (!/^\d{6}$/.test(digits)) return "";
  const yy = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const dd = Number(digits.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return "";
  const currentTwo = new Date().getFullYear() % 100;
  const yyyy = isExpiry
    ? yy <= currentTwo + 25
      ? 2000 + yy
      : 1900 + yy
    : yy <= currentTwo
      ? 2000 + yy
      : 1900 + yy;
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function parsePassportTd3(rawText: string): {
  detected: boolean;
  verified: boolean;
  passportNo: string;
  fullName: string;
  nationality: string;
  dob: string;
  expiry: string;
  sex: string;
} {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.toUpperCase().replace(/\s+/g, "").replace(/[^A-Z0-9<]/g, ""))
    .filter((l) => l.length >= 36);

  for (let i = 0; i < lines.length - 1; i++) {
    const a = lines[i]!;
    const b = lines[i + 1]!;
    if (a.startsWith("P<") || (a.startsWith("P") && a.includes("<<"))) {
      const l1 = a.padEnd(44, "<").slice(0, 44);
      const l2 = b.padEnd(44, "<").slice(0, 44);
      const passNo = l2.slice(0, 9);
      const passCheck = fixDigits(l2[9] ?? "");
      const nat = l2.slice(10, 13).replace(/</g, "");
      const dobRaw = fixDigits(l2.slice(13, 19));
      const dobCheck = fixDigits(l2[19] ?? "");
      const sexRaw = l2[20] ?? "";
      const expRaw = fixDigits(l2.slice(21, 27));
      const expCheck = fixDigits(l2[27] ?? "");

      const nameSection = l1.slice(5);
      const parts = nameSection.split("<<");
      const surname = (parts[0] ?? "").replace(/<+/g, " ").trim();
      const given = (parts.slice(1).join(" ") ?? "").replace(/<+/g, " ").trim();
      const fullName = [given, surname]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .replace(/\b[a-z]/g, (c) => c.toUpperCase());

      const valid =
        passCheck.length === 1 &&
        computeMrzCheckDigit(passNo) === Number(passCheck) &&
        dobCheck.length === 1 &&
        computeMrzCheckDigit(dobRaw) === Number(dobCheck) &&
        expCheck.length === 1 &&
        computeMrzCheckDigit(expRaw) === Number(expCheck);

      return {
        detected: true,
        verified: valid,
        passportNo: passNo.replace(/</g, ""),
        fullName,
        nationality: nat,
        dob: mrzDateToIso(dobRaw, false),
        expiry: mrzDateToIso(expRaw, true),
        sex: sexRaw === "M" ? "Male" : sexRaw === "F" ? "Female" : "",
      };
    }
  }
  return {
    detected: false,
    verified: false,
    passportNo: "",
    fullName: "",
    nationality: "",
    dob: "",
    expiry: "",
    sex: "",
  };
}

function normalizeDate(raw: string): string {
  const iso = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return iso[0];
  const dmy = raw.match(/\b(\d{2})[/.-](\d{2})[/.-](\d{4})\b/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return "";
}

function extractByLabel(text: string, regex: RegExp): string {
  const m = text.match(regex);
  return m?.[1] ? m[1].trim().replace(/\s+/g, " ") : "";
}

function extractCommonDates(text: string): { issueDate: string; expiryDate: string } {
  const issueRaw = extractByLabel(
    text,
    /(?:issue(?:d)?\s*date|date\s*of\s*issue|effective\s*date|invoice\s*date)\s*[:#\-]?\s*(\d{2,4}[/.-]\d{2}[/.-]\d{2,4})/i
  );
  const expRaw = extractByLabel(
    text,
    /(?:expir(?:y|ation)\s*date|valid\s*(?:until|thru|to)|renewal\s*date|due\s*date)\s*[:#\-]?\s*(\d{2,4}[/.-]\d{2}[/.-]\d{2,4})/i
  );
  return {
    issueDate: issueRaw ? normalizeDate(issueRaw) : "",
    expiryDate: expRaw ? normalizeDate(expRaw) : "",
  };
}

function pushIfPresent(
  fields: ExtractedDocField[],
  key: string,
  label: string,
  value: string
) {
  const v = value.trim();
  if (v) fields.push({ key, label, value: v });
}

/**
 * Automatically classify ANY uploaded document (OCR text or pasted text)
 * and extract structured key-value fields without hardcoding a single document type.
 */
export function analyzeDocumentText(
  primaryText: string,
  secondaryText = ""
): DocumentAnalysisResult {
  const combined = [primaryText, secondaryText].filter((s) => s.trim()).join("\n");
  const lower = combined.toLowerCase();

  // 1. Check Emirates ID (TD1 MRZ or 784-YYYY-NNNNNNN-C)
  const eidData = parseEmiratesIdText(primaryText, secondaryText);
  if (eidData.mrzDetected || eidData.emiratesId) {
    const fields: ExtractedDocField[] = [];
    pushIfPresent(fields, "full_name", "Full name", eidData.fullName);
    pushIfPresent(fields, "emirates_id", "Emirates ID", eidData.emiratesId);
    pushIfPresent(fields, "nationality", "Nationality", eidData.nationality);
    pushIfPresent(fields, "sex", "Sex", eidData.sex);
    pushIfPresent(fields, "date_of_birth", "Date of birth", eidData.dateOfBirth);
    pushIfPresent(fields, "expiry_date", "Expiry date", eidData.expiryDate);
    return {
      documentType: "Emirates ID",
      confidence: eidData.mrzChecksumValid ? "High" : eidData.emiratesId ? "Medium" : "Low",
      verified: eidData.mrzChecksumValid,
      suggestedName: eidData.fullName || undefined,
      fields,
    };
  }

  // 2. Check Passport (TD3 2-line MRZ or keywords)
  const pp = parsePassportTd3(combined);
  if (pp.detected || (lower.includes("passport") && lower.includes("nationality"))) {
    const fields: ExtractedDocField[] = [];
    const fallbackNo = extractByLabel(
      combined,
      /passport\s*(?:no|number|#)\s*[:\-]?\s*([A-Z0-9]{6,12})/i
    );
    const { expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "full_name", "Full name", pp.fullName);
    pushIfPresent(fields, "passport_no", "Passport number", pp.passportNo || fallbackNo);
    pushIfPresent(fields, "nationality", "Nationality", pp.nationality);
    pushIfPresent(fields, "sex", "Sex", pp.sex);
    pushIfPresent(fields, "date_of_birth", "Date of birth", pp.dob);
    pushIfPresent(fields, "expiry_date", "Expiry date", pp.expiry || expiryDate);
    return {
      documentType: "Passport",
      confidence: pp.verified ? "High" : "Medium",
      verified: pp.verified,
      suggestedName: pp.fullName || undefined,
      fields,
    };
  }

  // 3. Check UAE Trade License
  if (
    /trade\s*licen[cs]e|commercial\s*licen[cs]e|department\s*of\s*economic|ded\s*licen|dmcc/i.test(
      combined
    )
  ) {
    const fields: ExtractedDocField[] = [];
    const licNo = extractByLabel(
      combined,
      /licen[cs]e\s*(?:no|number|#)\s*[:\-]?\s*([A-Z0-9\/\-]*\d[A-Z0-9\/\-]{2,20})/i
    );
    const company = extractByLabel(
      combined,
      /(?:trade\s*name|business\s*name|company\s*name)\s*[:\-]?\s*([^\n]{3,70})/i
    );
    const { issueDate, expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "company_name", "Company / Trade name", company);
    pushIfPresent(fields, "license_no", "License number", licNo);
    pushIfPresent(fields, "issue_date", "Issue date", issueDate);
    pushIfPresent(fields, "expiry_date", "Expiry date", expiryDate);
    return {
      documentType: "UAE Trade License",
      confidence: licNo ? "High" : "Medium",
      verified: false,
      fields,
    };
  }

  // 4. Check VAT / TRN / GST Certificate
  const trnMatch = combined.match(/\b(100\d{12})\b/);
  const gstMatch = combined.match(/\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/);
  if (
    trnMatch ||
    gstMatch ||
    /tax\s*registration|trn\b|vat\s*certificate|gstin|federal\s*tax\s*authority/i.test(
      combined
    )
  ) {
    const fields: ExtractedDocField[] = [];
    const entity = extractByLabel(
      combined,
      /(?:legal\s*name|taxable\s*person|business\s*name|company)\s*[:\-]?\s*([^\n]{3,70})/i
    );
    const { issueDate, expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "company_name", "Legal entity name", entity);
    pushIfPresent(fields, "id_tax_no", trnMatch ? "TRN (UAE VAT)" : "Tax ID / GSTIN", trnMatch?.[1] ?? gstMatch?.[1] ?? "");
    pushIfPresent(fields, "issue_date", "Effective date", issueDate);
    pushIfPresent(fields, "expiry_date", "Renewal / Expiry", expiryDate);
    return {
      documentType: "VAT / TRN Certificate",
      confidence: trnMatch || gstMatch ? "High" : "Medium",
      verified: Boolean(trnMatch || gstMatch),
      fields,
    };
  }

  // 5. Check Residence / Entry Visa
  if (/\b(?:residence\s*visa|entry\s*permit|uid\s*no|file\s*no|sponsor)\b/i.test(combined)) {
    const fields: ExtractedDocField[] = [];
    const uidNo = extractByLabel(combined, /uid\s*(?:no|number)?\s*[:\-]?\s*(\d{6,15})/i);
    const fileNo = extractByLabel(combined, /file\s*(?:no|number)?\s*[:\-]?\s*([0-9\/\-]{6,24})/i);
    const sponsor = extractByLabel(combined, /sponsor\s*[:\-]?\s*([^\n]{3,60})/i);
    const { issueDate, expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "reference_no", "UID / File number", uidNo || fileNo);
    pushIfPresent(fields, "sponsor", "Sponsor", sponsor);
    pushIfPresent(fields, "issue_date", "Issue date", issueDate);
    pushIfPresent(fields, "expiry_date", "Expiry date", expiryDate);
    return {
      documentType: "Residence / Entry Visa",
      confidence: uidNo || fileNo ? "High" : "Medium",
      verified: false,
      fields,
    };
  }

  // 6. Check Insurance / Medical Card
  if (/\b(?:insurance|policy\s*no|member\s*id|tpa|daman|mednet|nextcare|thiqa|nas)\b/i.test(combined)) {
    const fields: ExtractedDocField[] = [];
    const policy = extractByLabel(
      combined,
      /(?:policy|member|card)\s*(?:no|number|id)?\s*[:\-]?\s*([A-Z0-9\-]{5,24})/i
    );
    const provider = extractByLabel(
      combined,
      /\b(Daman|Mednet|NextCare|Thiqa|AXA|GIG|Bupa|Cigna|Oman Insurance|Sukoon|NAS)\b/i
    );
    const { expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "insurance_tpa", "Insurance / TPA", provider);
    pushIfPresent(fields, "case_policy_no", "Policy / Member ID", policy);
    pushIfPresent(fields, "expiry_date", "Expiry date", expiryDate);
    return {
      documentType: "Insurance / Medical Card",
      confidence: policy ? "High" : "Medium",
      verified: false,
      fields,
    };
  }

  // 7. Check Invoice / Quotation
  if (/\b(?:invoice|quotation|quote\s*no|subtotal|grand\s*total|amount\s*due)\b/i.test(combined)) {
    const fields: ExtractedDocField[] = [];
    const invNo = extractByLabel(
      combined,
      /(?:invoice|quote|quotation)\s*(?:no|number|#)\s*[:\-]?\s*([A-Z0-9\-]*\d[A-Z0-9\-]{1,20})/i
    );
    const totalMatch = combined.match(
      /(?:grand\s*total|total\s*due|total\s*amount|total)\s*[:\-]?\s*(?:AED|USD|INR|SAR|EUR|£|\$|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i
    );
    const currencyMatch = combined.match(/\b(AED|USD|INR|SAR|EUR|GBP)\b/i);
    const { issueDate, expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "reference_no", "Invoice / Quote No.", invNo);
    if (totalMatch?.[1]) {
      pushIfPresent(
        fields,
        "amount",
        "Total amount",
        `${currencyMatch?.[1]?.toUpperCase() ?? ""} ${totalMatch[1]}`.trim()
      );
    }
    pushIfPresent(fields, "issue_date", "Issue date", issueDate);
    pushIfPresent(fields, "expiry_date", "Due date", expiryDate);
    return {
      documentType: "Invoice / Quotation",
      confidence: invNo || totalMatch ? "High" : "Medium",
      verified: false,
      fields,
    };
  }

  // 8. Check Contract / Agreement
  if (/\b(?:agreement|contract|tenancy|ejari|nda|memorandum|scope\s*of\s*work)\b/i.test(combined)) {
    const fields: ExtractedDocField[] = [];
    const refNo = extractByLabel(
      combined,
      /(?:contract|agreement|ejari|ref)\s*(?:no|number|#)\s*[:\-]?\s*([A-Z0-9\/\-]*\d[A-Z0-9\/\-]{2,20})/i
    );
    const { issueDate, expiryDate } = extractCommonDates(combined);
    pushIfPresent(fields, "reference_no", "Reference / Ejari No.", refNo);
    pushIfPresent(fields, "issue_date", "Effective date", issueDate);
    pushIfPresent(fields, "expiry_date", "Expiry / Renewal", expiryDate);
    return {
      documentType: "Contract / Agreement",
      confidence: "Medium",
      verified: false,
      fields,
    };
  }

  // 9. Universal fallback for ANY other document — extract IDs, dates, emails, phones, amounts
  const fields: ExtractedDocField[] = [];
  const emailMatch = combined.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = combined.match(/\+?\d[\d\s\-]{7,15}\d/);
  const refMatch = extractByLabel(
    combined,
    /(?:ref(?:erence)?|no|id|#)\s*[:\-]?\s*([A-Z0-9\-]{4,20})/i
  );
  const { issueDate, expiryDate } = extractCommonDates(combined);
  pushIfPresent(fields, "reference_no", "Reference / ID", refMatch);
  pushIfPresent(fields, "email", "Email found", emailMatch?.[0] ?? "");
  pushIfPresent(fields, "phone", "Phone found", phoneMatch?.[0] ?? "");
  pushIfPresent(fields, "issue_date", "Issue date", issueDate);
  pushIfPresent(fields, "expiry_date", "Expiry date", expiryDate);

  return {
    documentType: "General Document",
    confidence: fields.length > 0 ? "Medium" : "Low",
    verified: false,
    fields,
  };
}

/**
 * Dynamically map any extracted document fields onto matching custom_data keys
 * in the workspace's active sector blueprint.
 */
export function mapAnalysisToCustomFields(
  result: DocumentAnalysisResult,
  fieldKeys: string[]
): Record<string, string> {
  const mapped: Record<string, string> = {};
  const byKey = new Map<string, string>();
  for (const f of result.fields) {
    if (f.value.trim()) byKey.set(f.key.toLowerCase(), f.value.trim());
  }

  for (const targetKey of fieldKeys) {
    const tk = targetKey.toLowerCase();
    const direct = byKey.get(tk);
    if (direct) {
      mapped[targetKey] = direct;
      continue;
    }
    if (tk.includes("emirates") && byKey.has("emirates_id")) {
      mapped[targetKey] = byKey.get("emirates_id")!;
    } else if (
      (tk === "id_tax_no" || tk.includes("tax") || tk.includes("trn")) &&
      (byKey.get("id_tax_no") || byKey.get("emirates_id") || byKey.get("license_no") || byKey.get("passport_no"))
    ) {
      mapped[targetKey] =
        byKey.get("id_tax_no") ||
        byKey.get("emirates_id") ||
        byKey.get("license_no") ||
        byKey.get("passport_no")!;
    } else if (
      (tk.includes("expiry") || tk.includes("renewal")) &&
      byKey.has("expiry_date")
    ) {
      mapped[targetKey] = byKey.get("expiry_date")!;
    } else if (
      (tk.includes("policy") || tk.includes("case") || tk.includes("ref")) &&
      (byKey.get("case_policy_no") || byKey.get("reference_no") || byKey.get("license_no"))
    ) {
      mapped[targetKey] =
        byKey.get("case_policy_no") ||
        byKey.get("reference_no") ||
        byKey.get("license_no")!;
    } else if (tk.includes("insurance") && byKey.has("insurance_tpa")) {
      mapped[targetKey] = byKey.get("insurance_tpa")!;
    } else if (tk.includes("national") && byKey.has("nationality")) {
      mapped[targetKey] = byKey.get("nationality")!;
    }
  }
  return mapped;
}
