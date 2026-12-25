// =============================================================
// CROSSREF DOI LOOKUP — "Add by DOI" in the library.
// Server-side only, to ONE fixed host (api.crossref.org): the DOI is
// checked against 10.<digits>/<text> and URL-encoded, redirects are
// refused, and the answer must arrive within 5 seconds and be < 1 MB.
// So a typed "DOI" can't make our server call any other address (SSRF).
// Polite use (Crossref's docs): a `mailto` and a User-Agent naming us.
// CROSSREF_MODE=mock (tests, offline dev) answers from a small list.
// =============================================================

import "server-only";
import { normalizeDoi, makeCitationKey, type ReferenceType } from "./bibtex";

export type DoiResult = {
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  volume: string | null;
  pages: string | null;
  doi: string;
  url: string | null;
  entryType: ReferenceType;
  citationKey: string;
};

const MOCK: Record<string, Omit<DoiResult, "citationKey" | "doi">> = {
  "10.1109/access.2020.2977007": {
    title: "Federated Learning for Intrusion Detection in IoT Networks",
    authors: "Rahman, Sawsan and Islam, Tariq",
    year: 2020,
    venue: "IEEE Access",
    volume: "8",
    pages: "1-12",
    url: "https://doi.org/10.1109/ACCESS.2020.2977007",
    entryType: "article",
  },
};

const TYPES: Record<string, ReferenceType> = {
  "journal-article": "article",
  "proceedings-article": "inproceedings",
  "book-chapter": "incollection",
  book: "book",
  monograph: "book",
  dissertation: "phdthesis",
  report: "techreport",
};

const MAX_ANSWER_BYTES = 1_000_000;

// Read the answer piece by piece and stop at `max` bytes (Security review 3):
// res.text() would first load ALL of it into memory, however big.
async function readLimited(res: Response, max: number): Promise<string | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) return null;
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function contactEmail() {
  const from = process.env.CROSSREF_MAILTO || process.env.EMAIL_FROM || "";
  return from.match(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/)?.[0] ?? null;
}

export async function lookupDoi(input: string): Promise<{ ok: true; result: DoiResult } | { ok: false; error: string }> {
  const doi = normalizeDoi(input);
  if (!doi) return { ok: false, error: "Enter a DOI like 10.1109/ACCESS.2020.2977007." };

  if (process.env.CROSSREF_MODE === "mock") {
    const hit = MOCK[doi.toLowerCase()];
    if (!hit) return { ok: false, error: "No paper was found for that DOI." };
    return { ok: true, result: { ...hit, doi, citationKey: makeCitationKey(hit.authors, hit.year, hit.title) } };
  }

  const mail = contactEmail();
  const url = `https://api.crossref.org/works/${encodeURIComponent(doi)}${mail ? `?mailto=${encodeURIComponent(mail)}` : ""}`;
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json", "User-Agent": `ResearchHub/1.0${mail ? ` (mailto:${mail})` : ""}` },
      cache: "no-store",
    });
    if (res.status === 404) return { ok: false, error: "No paper was found for that DOI." };
    if (!res.ok) return { ok: false, error: "Crossref didn't answer properly. Try again later, or add the reference by hand." };
    const text = await readLimited(res, MAX_ANSWER_BYTES);
    if (text === null) return { ok: false, error: "Crossref's answer was too large." };
    const m = (JSON.parse(text) as { message?: Record<string, unknown> }).message ?? {};
    const first = (v: unknown) => (Array.isArray(v) && typeof v[0] === "string" ? v[0] : null);
    const authors = Array.isArray(m.author)
      ? (m.author as { given?: string; family?: string; name?: string }[])
          .slice(0, 100)
          .map((a) => (a.family ? `${a.family}${a.given ? `, ${a.given}` : ""}` : (a.name ?? "")))
          .filter(Boolean)
          .join(" and ")
      : null;
    const parts = (m.issued as { "date-parts"?: number[][] } | undefined)?.["date-parts"]?.[0];
    const year = typeof parts?.[0] === "number" ? parts[0] : null;
    const title = (first(m.title) ?? "(untitled)").replace(/<[^>]+>/g, "").slice(0, 500);
    const str = (v: unknown, max = 100) => (typeof v === "string" ? v.slice(0, max) : null);
    const link = str(m.URL, 1000);
    return {
      ok: true,
      result: {
        title,
        authors: authors ? authors.slice(0, 2000) : null,
        year,
        venue: first(m["container-title"])?.slice(0, 500) ?? str(m.publisher, 500),
        volume: str(m.volume, 50),
        pages: str(m.page, 50),
        doi,
        url: link && /^https:\/\//.test(link) ? link : null,
        entryType: TYPES[String(m.type)] ?? "misc",
        citationKey: makeCitationKey(authors, year, title),
      },
    };
  } catch {
    return { ok: false, error: "Couldn't reach Crossref. Try again later, or add the reference by hand." };
  }
}
