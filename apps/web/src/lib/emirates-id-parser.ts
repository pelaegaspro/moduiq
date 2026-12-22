export interface EmiratesIdData {
  fullName: string;
  emiratesId: string;
  documentNumber: string;
  dateOfBirth: string; // YYYY-MM-DD when parsed
  expiryDate: string; // YYYY-MM-DD when parsed
  nationality: string;
  sex: string;
  mrzDetected: boolean;
  mrzChecksumValid: boolean;
  source: "front" | "back" | "both" | "manual";
}

const WEIGHTS = [7, 3, 1];

function mrzCharValue(ch: string): number {
  if (ch >= "0" && ch <= "9") return ch.charCodeAt(0) - 48;
  if (ch >= "A" && ch <= "Z") return ch.charCodeAt(0) - 55;
  return 0; // '<' and any filler
}

export function computeMrzCheckDigit(field: string): number {
  let sum = 0;
  for (let i = 0; i < field.length; i++) {
    sum += mrzCharValue(field[i]!) * WEIGHTS[i % 3]!;
  }
  return sum % 10;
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

function cleanMrzLine(line: string): string {
  return line
    .toUpperCase()
    .replace(/[«»‹›]/g, "<")
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9<]/g, "");
}

function mrzDateToIso(yyMMdd: string, isExpiry: boolean): string {
  const digits = fixDigits(yyMMdd);
  if (!/^\d{6}$/.test(digits)) return "";
  const yy = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const dd = Number(digits.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return "";
  const currentTwoDigit = new Date().getFullYear() % 100;
  const yyyy = isExpiry
    ? yy <= currentTwoDigit + 20
      ? 2000 + yy
      : 1900 + yy
    : yy <= currentTwoDigit
      ? 2000 + yy
      : 1900 + yy;
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

export function formatEmiratesId(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 15 || !digits.startsWith("784")) return raw.trim();
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7, 14)}-${digits.slice(14)}`;
}

/**
 * Parse ICAO 9303 TD1 (3 lines x 30 chars) MRZ found on the back of Emirates ID cards.
 * Performs check-digit validation for document number, date of birth, expiry date, and composite check.
 */
export function parseTd1Mrz(rawText: string): Partial<EmiratesIdData> & {
  mrzDetected: boolean;
  mrzChecksumValid: boolean;
} {
  const candidates = rawText
    .split(/\r?\n/)
    .map(cleanMrzLine)
    .filter((l) => l.length >= 24);

  let l1Idx = -1;
  for (let i = 0; i <= candidates.length - 3; i++) {
    const a = candidates[i]!;
    if (a.startsWith("IDARE") || a.startsWith("ILARE") || a.startsWith("I<ARE") || a.includes("ARE")) {
      if (candidates[i + 2]!.includes("<<")) {
        l1Idx = i;
        break;
      }
    }
  }
  if (l1Idx === -1) {
    return { mrzDetected: false, mrzChecksumValid: false };
  }

  const l1 = candidates[l1Idx]!.padEnd(30, "<").slice(0, 30);
  const l2 = candidates[l1Idx + 1]!.padEnd(30, "<").slice(0, 30);
  const l3 = candidates[l1Idx + 2]!.padEnd(30, "<").slice(0, 30);

  const docNum = l1.slice(5, 14);
  const docCheck = fixDigits(l1[14] ?? "");
  const optional1 = fixDigits(l1.slice(15, 30));

  const dobRaw = fixDigits(l2.slice(0, 6));
  const dobCheck = fixDigits(l2[6] ?? "");
  const sexRaw = l2[7] ?? "";
  const expRaw = fixDigits(l2.slice(8, 14));
  const expCheck = fixDigits(l2[14] ?? "");
  const natRaw = l2.slice(15, 18).replace(/</g, "");

  // Line 1 optional field holds the 15-digit Emirates ID starting with 784 on modern cards.
  const eidMatch = optional1.match(/784\d{12}/);
  const docDigits = fixDigits(docNum.replace(/</g, ""));
  const eid = eidMatch
    ? formatEmiratesId(eidMatch[0])
    : docDigits.startsWith("784") && docDigits.length === 15
      ? formatEmiratesId(docDigits)
      : "";

  const nameParts = l3.split("<<");
  const surname = (nameParts[0] ?? "").replace(/<+/g, " ").trim();
  const given = (nameParts.slice(1).join(" ") ?? "").replace(/<+/g, " ").trim();
  const fullNameRaw = [given, surname].filter(Boolean).join(" ");
  const fullName = fullNameRaw
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());

  const checks = [
    docCheck.length === 1 && computeMrzCheckDigit(docNum) === Number(docCheck),
    dobCheck.length === 1 && computeMrzCheckDigit(dobRaw) === Number(dobCheck),
    expCheck.length === 1 && computeMrzCheckDigit(expRaw) === Number(expCheck),
  ];
  const valid = checks.every(Boolean);

  return {
    mrzDetected: true,
    mrzChecksumValid: valid,
    documentNumber: docNum.replace(/</g, ""),
    emiratesId: eid,
    dateOfBirth: mrzDateToIso(dobRaw, false),
    expiryDate: mrzDateToIso(expRaw, true),
    sex: sexRaw === "M" ? "Male" : sexRaw === "F" ? "Female" : "",
    nationality: natRaw,
    fullName,
  };
}

function slashDateToIso(raw: string): string {
  const m = raw.match(/(\d{2})[/.-](\d{2})[/.-](\d{4})/);
  if (!m) return "";
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 1900 || yyyy > 2100) {
    return "";
  }
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

/**
 * Parse text extracted from the front side of an Emirates ID card.
 */
export function parseFrontText(rawText: string): Partial<EmiratesIdData> {
  const out: Partial<EmiratesIdData> = {};

  // Emirates ID number: 784-YYYY-NNNNNNN-C (or spaced/OCR-noisy separators)
  const eidMatch = rawText.match(/784[\s\-_.]?(\d{4})[\s\-_.]?(\d{7})[\s\-_.]?(\d)/);
  if (eidMatch) {
    out.emiratesId = `784-${eidMatch[1]}-${eidMatch[2]}-${eidMatch[3]}`;
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (!out.fullName && lower.includes("name")) {
      const m = line.match(/name\s*[:\-]?\s*([A-Za-z][A-Za-z\s'.\-]{2,60})/i);
      if (m?.[1] && !/united|arab|emirates|authority|identity/i.test(m[1])) {
        out.fullName = m[1].trim().replace(/\s+/g, " ");
      }
    }
    if (!out.nationality && lower.includes("nationality")) {
      const m = line.match(/nationality\s*[:\-]?\s*([A-Za-z][A-Za-z\s]{1,40})/i);
      if (m?.[1]) {
        out.nationality = m[1].trim().replace(/\s+/g, " ");
      }
    }
    if (!out.dateOfBirth && (lower.includes("birth") || lower.includes("dob"))) {
      const iso = slashDateToIso(line);
      if (iso) out.dateOfBirth = iso;
    }
    if (!out.expiryDate && (lower.includes("expir") || lower.includes("valid"))) {
      const iso = slashDateToIso(line);
      if (iso) out.expiryDate = iso;
    }
    if (!out.sex && lower.includes("sex")) {
      if (/\bmale\b|\b m\b/i.test(line)) out.sex = "Male";
      else if (/\bfemale\b|\b f\b/i.test(line)) out.sex = "Female";
    }
  }

  return out;
}

/**
 * Merge front OCR text and back MRZ text, preferring checksum-verified MRZ values for ID/dates/nationality.
 */
export function parseEmiratesIdText(frontText: string, backText: string): EmiratesIdData {
  const front = frontText.trim() ? parseFrontText(frontText) : {};
  const back = backText.trim()
    ? parseTd1Mrz(backText)
    : { mrzDetected: false, mrzChecksumValid: false };
  const combinedFallback =
    !back.mrzDetected && frontText.trim()
      ? parseTd1Mrz(frontText)
      : { mrzDetected: false, mrzChecksumValid: false };

  const mrz = back.mrzDetected ? back : combinedFallback;
  const hasFront = Boolean(frontText.trim());
  const hasBack = Boolean(backText.trim());

  const preferMrz = mrz.mrzDetected && mrz.mrzChecksumValid;

  return {
    fullName: (preferMrz ? mrz.fullName || front.fullName : front.fullName || mrz.fullName) ?? "",
    emiratesId: (preferMrz ? mrz.emiratesId || front.emiratesId : front.emiratesId || mrz.emiratesId) ?? "",
    documentNumber: mrz.documentNumber ?? "",
    dateOfBirth: (preferMrz ? mrz.dateOfBirth || front.dateOfBirth : front.dateOfBirth || mrz.dateOfBirth) ?? "",
    expiryDate: (preferMrz ? mrz.expiryDate || front.expiryDate : front.expiryDate || mrz.expiryDate) ?? "",
    nationality: (preferMrz ? mrz.nationality || front.nationality : front.nationality || mrz.nationality) ?? "",
    sex: (preferMrz ? mrz.sex || front.sex : front.sex || mrz.sex) ?? "",
    mrzDetected: mrz.mrzDetected,
    mrzChecksumValid: mrz.mrzChecksumValid,
    source: hasFront && hasBack ? "both" : hasBack ? "back" : hasFront ? "front" : "manual",
  };
}

/**
 * Map extracted Emirates ID fields onto whichever custom field keys exist in the active sector blueprint.
 */
export function mapEmiratesIdToCustomFields(
  data: EmiratesIdData,
  fieldKeys: string[]
): Record<string, string> {
  const mapped: Record<string, string> = {};
  for (const key of fieldKeys) {
    const k = key.toLowerCase();
    if (
      data.emiratesId &&
      (k === "emirates_id" || k === "eid" || k === "id_tax_no" || k.includes("emirates"))
    ) {
      mapped[key] = data.emiratesId;
    } else if (data.nationality && k.includes("national")) {
      mapped[key] = data.nationality;
    } else if (data.expiryDate && (k.includes("expiry") || k.includes("renewal"))) {
      mapped[key] = data.expiryDate;
    } else if (data.dateOfBirth && (k.includes("dob") || k.includes("birth"))) {
      mapped[key] = data.dateOfBirth;
    }
  }
  return mapped;
}
