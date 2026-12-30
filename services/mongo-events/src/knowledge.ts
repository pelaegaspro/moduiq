export interface KnowledgeCitation {
  index: number;
  source_id: string;
  source_title: string;
  snippet: string;
  score: number;
}

export function chunkText(raw: string, chunkSize = 900, overlap = 150): string[] {
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length && chunks.length < 40) {
    let end = Math.min(cleaned.length, start + chunkSize);
    if (end < cleaned.length) {
      const nl = cleaned.lastIndexOf("\n", end);
      const sp = cleaned.lastIndexOf(" ", end);
      const split = Math.max(nl, sp);
      if (split > start + Math.floor(chunkSize * 0.5)) {
        end = split;
      }
    }
    const piece = cleaned.slice(start, end).trim();
    if (piece.length >= 20) chunks.push(piece);
    if (end >= cleaned.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function lexicalScore(query: string, text: string): number {
  const qTerms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
  if (!qTerms.length) return 0;
  const hay = text.toLowerCase();
  let hits = 0;
  for (const term of qTerms) {
    if (hay.includes(term)) hits += 1;
  }
  return hits / qTerms.length;
}

export async function embedText(
  text: string,
  apiKey: string
): Promise<{ vector: number[]; model: string | undefined }> {
  if (!apiKey) return { vector: [], model: undefined };
  const sample = text.slice(0, 6000);
  for (const model of ["gemini-embedding-001", "text-embedding-004"]) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: { parts: [{ text: sample }] },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { embedding?: { values?: number[] } };
      const values = data.embedding?.values;
      if (Array.isArray(values) && values.length > 0) {
        return { vector: values, model };
      }
    } catch {
      continue;
    }
  }
  return { vector: [], model: undefined };
}

export async function extractPdfTextWithGemini(
  pdfBase64: string,
  fileName: string,
  apiKey: string
): Promise<string> {
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is required to extract text from PDF files.");
  }
  for (const model of ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-4-helium"]) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Extract all readable text, headings, key numbers, policies, and table rows from "${fileName}" cleanly in plain text. Do not summarize or skip details.`,
                },
                {
                  inlineData: {
                    mimeType: "application/pdf",
                    data: pdfBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.0 },
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text && text.length > 0) {
        return text;
      }
    } catch {
      continue;
    }
  }
  throw new Error("Could not extract text from PDF with Gemini. Try a smaller or text-based PDF.");
}

export async function fetchUrlText(rawUrl: string): Promise<string> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http:// and https:// URLs are supported.");
  }
  const res = await fetch(parsed.toString(), {
    headers: { "User-Agent": "ModuIQ-KnowledgeBot/1.0" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch URL (HTTP ${res.status}).`);
  }
  const html = await res.text();
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 30000);
}

export async function answerWithSources(
  question: string,
  citations: KnowledgeCitation[],
  fullTexts: string[],
  apiKey: string
): Promise<{ answer: string; model: string }> {
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }
  const contextBlock = citations
    .map(
      (c, idx) =>
        `[${c.index}] Source: ${c.source_title}\n${fullTexts[idx] ?? c.snippet}`
    )
    .join("\n\n---\n\n");

  const systemPrompt =
    "You are ModuIQ Knowledge Notebook (a grounded NotebookLM-style assistant). " +
    "Answer the user's question ONLY using the provided sources below. " +
    "Cite facts inline with [1], [2], etc. matching the source numbers. " +
    "If the sources do not contain the answer, clearly state that it is not found in the selected sources. " +
    "Be concise, structured, and accurate.";

  for (const model of ["gemini-4-helium", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"]) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `${systemPrompt}\n\n=== SOURCES ===\n${contextBlock}\n\n=== QUESTION ===\n${question}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(22000),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const answer = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (answer) {
        return { answer, model };
      }
    } catch {
      continue;
    }
  }
  throw new Error("All configured Gemini models timed out or rejected the request.");
}
