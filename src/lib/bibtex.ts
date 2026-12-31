// =============================================================
// BibTeX import / export
//  • Import: the small @orcid/bibtex-parse-js parser (no dependencies),
//    wrapped in our own limits: at most 2 MB, 1,000 entries, and braces
//    nested at most 8 deep (refused BEFORE parsing, so a crafted file
//    can't make the parser work hard). A broken file → a friendly error.
//  • LaTeX in values is turned into plain text for display
//    ({D}eep → Deep, \& → &, {\"o} → ö for the common accents).
//  • Export: every value in braces, with BibTeX's special characters
//    escaped, so titles like "50% of {x}" round-trip correctly.
// (No "server-only": the seed script uses it too.)
// =============================================================

import { toJSON } from "@orcid/bibtex-parse-js";
import { REFERENCE_TYPES } from "@/db/schema";

export const MAX_BIB_BYTES = 2 * 1024 * 1024;
export const MAX_BIB_ENTRIES = 1000;
const MAX_DEPTH = 8;

export type ReferenceType = (typeof REFERENCE_TYPES)[number];
export type ParsedReference = {
  citationKey: string;
  entryType: ReferenceType;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  volume: string | null;
  pages: string | null;
  doi: string | null;
  url: string | null;
  abstract?: string | null;
  bibtexRaw: string;
};

const ACCENTS: Record<string, Record<string, string>> = {
  '"': { a: "ä", o: "ö", u: "ü", e: "ë", i: "ï", A: "Ä", O: "Ö", U: "Ü" },
  "'": { a: "á", e: "é", i: "í", o: "ó", u: "ú", c: "ć", n: "ń", s: "ś", A: "Á", E: "É", O: "Ó" },
  "`": { a: "à", e: "è", i: "ì", o: "ò", u: "ù", A: "À", E: "È" },
  "^": { a: "â", e: "ê", i: "î", o: "ô", u: "û" },
  "~": { n: "ñ", a: "ã", o: "õ", N: "Ñ" },
  c: { c: "ç", C: "Ç" },
};

// LaTeX-ish value → plain text
export function latexToText(value: string) {
  return value
    .replace(/\{?\\([`'"^~]|c\s)\{?([A-Za-z])\}?\}?/g, (m, accent: string, letter: string) => ACCENTS[accent.trim()]?.[letter] ?? letter)
    .replace(/\\textbackslash\{\}/g, "\\")
    .replace(/\\textasciitilde\{\}/g, "~")
    .replace(/\\textasciicircum\{\}/g, "^")
    .replace(/\\\{/g, "\u0001") // protect escaped braces (\{ \})…
    .replace(/\\\}/g, "\u0002")
    .replace(/[{}]/g, "") // …remove grouping braces…
    .replace(/\u0001/g, "{") // …and bring the escaped ones back as plain braces
    .replace(/\u0002/g, "}")
    .replace(/\\([&%$#_])/g, "$1") // \& \% \$ \# \_ → plain characters
    .replace(/\s+/g, " ")
    .trim();
}

// Plain text → a safe BibTeX value (inside braces)
export function escapeBibtex(value: string) {
  return value
    .replace(/\\/g, "\u0001")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/\u0001/g, "\\textbackslash{}")
    .replace(/[\r\n]+/g, " ");
}

export function cleanCitationKey(key: string) {
  return key.replace(/[^A-Za-z0-9_:.\-]/g, "").slice(0, 100);
}

export function normalizeDoi(value: string | null | undefined) {
  if (!value) return null;
  const doi = value.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
  return /^10\.\d{4,9}\/\S{1,200}$/.test(doi) ? doi : null;
}

function maxDepth(text: string) {
  let depth = 0;
  let max = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      i++; // an escaped brace doesn't count
    } else if (c === "{") {
      depth++;
      if (depth > max) max = depth;
    } else if (c === "}") depth = Math.max(0, depth - 1);
  }
  return max;
}

// ---------- @string macros and bare words ----------
// The parser package can't read @string definitions (it crashes) or bare
// words like `journal = ieeeaccess` (it refuses them), yet exports from
// IEEE and others use both. So before parsing we:
//   • remove @string{name = value} entries, remembering each value
//   • replace every bare word after "=" or "#" with {its value} (an unknown
//     word becomes {the word itself}); numbers and month names stay as they are
// Abuse limits: a macro's value is cut at 2,000 characters, and the whole
// result may grow to at most 2 × 2 MB, so macros can't blow up the size.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MAX_MACRO_CHARS = 2000;
const MAX_EXPANDED_CHARS = 2 * MAX_BIB_BYTES;

// Index of the "}" that closes the "{" just before `from` (or -1)
function closingBrace(text: string, from: number) {
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

// Inside one entry: replace bare words that follow "=" or "#" (outside any
// braces or quotes). Everything else is copied unchanged. Returns null as
// soon as the result would pass MAX_EXPANDED_CHARS.
function replaceBareWords(body: string, macros: Map<string, string>): string | null {
  const word = /[A-Za-z][\w:.+/-]*/y;
  let out = "";
  let depth = 0;
  let inQuotes = false;
  let expectValue = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\") {
      out += body.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (c === '"' && depth === 0) inQuotes = !inQuotes;
    if (depth > 0 || inQuotes || c === "{" || c === '"' || c === "}") {
      out += c;
      expectValue = false;
      continue;
    }
    if (c === "=" || c === "#") expectValue = true;
    else if (expectValue && /[A-Za-z]/.test(c)) {
      word.lastIndex = i;
      const w = word.exec(body)![0];
      out += MONTHS.includes(w.toLowerCase()) ? w : `{${macros.get(w.toLowerCase()) ?? w}}`;
      if (out.length > MAX_EXPANDED_CHARS) return null;
      i += w.length - 1;
      expectValue = false;
      continue;
    } else if (!/\s/.test(c)) expectValue = false;
    out += c;
  }
  return out;
}

// The value of an @string: "a" # {b} # othermacro → its text (still LaTeX)
function macroValue(value: string, macros: Map<string, string>) {
  // Reuse replaceBareWords: it turns each macro name into {its value}
  const resolved = (replaceBareWords(`=${value.slice(0, MAX_MACRO_CHARS)}`, macros) ?? "").slice(1);
  const parts: string[] = [];
  let depth = 0;
  let inQuotes = false;
  let current = "";
  for (let i = 0; i < resolved.length; i++) {
    const c = resolved[i];
    if (c === "\\") {
      current += resolved.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === "#" && depth === 0 && !inQuotes) {
      parts.push(current);
      current = "";
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === '"' && depth === 0) inQuotes = !inQuotes;
    current += c;
  }
  parts.push(current);
  const text = parts
    .map((p) => p.trim().replace(/^\{([\s\S]*)\}$|^"([\s\S]*)"$/, (_m, a?: string, b?: string) => a ?? b ?? ""))
    .join("");
  // Keep the braces balanced if the cut lands inside a group
  const cut = text.slice(0, MAX_MACRO_CHARS);
  return closingBrace(`{${cut}}`, 1) === cut.length + 1 ? cut : cut.replace(/[{}]/g, "");
}

function resolveMacros(text: string): string | null {
  const macros = new Map<string, string>();
  const head = /@\s*([A-Za-z]+)\s*\{/y;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf("@", i);
    if (at < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, at);
    head.lastIndex = at;
    const m = head.exec(text);
    const end = m ? closingBrace(text, head.lastIndex) : -1;
    if (!m || end < 0) {
      // Not an entry, or never closed: copy it and let the parser decide
      out += m ? text.slice(at) : "@";
      i = m ? text.length : at + 1;
      continue;
    }
    const kind = m[1].toLowerCase();
    const body = text.slice(head.lastIndex, end);
    if (kind === "string") {
      const def = /^\s*([A-Za-z][\w:.+/-]*)\s*=\s*([\s\S]*?)\s*$/.exec(body);
      if (def && macros.size < MAX_BIB_ENTRIES) macros.set(def[1].toLowerCase(), macroValue(def[2], macros));
    } else if (kind === "comment" || kind === "preamble") {
      out += text.slice(at, end + 1);
    } else {
      const replaced = replaceBareWords(body, macros);
      if (replaced === null) return null;
      out += m[0] + replaced + "}";
    }
    if (out.length > MAX_EXPANDED_CHARS) return null;
    i = end + 1;
  }
  return out;
}

function toType(t: string): ReferenceType {
  const lower = t.toLowerCase();
  if (lower === "conference") return "inproceedings";
  return (REFERENCE_TYPES as readonly string[]).includes(lower) ? (lower as ReferenceType) : "misc";
}

export function parseBibtex(text: string): { ok: true; entries: ParsedReference[] } | { ok: false; error: string } {
  if (Buffer.byteLength(text) > MAX_BIB_BYTES) return { ok: false, error: "The file is bigger than 2 MB." };
  if (maxDepth(text) > MAX_DEPTH) return { ok: false, error: "The file has braces nested too deeply. Is it really a .bib file?" };
  const starts = text.match(/@\s*[A-Za-z]+\s*[{(]/g)?.length ?? 0;
  if (starts > MAX_BIB_ENTRIES + 50) return { ok: false, error: `The file has more than ${MAX_BIB_ENTRIES} entries. Split it into smaller files.` };

  const resolved = resolveMacros(text);
  if (resolved === null) return { ok: false, error: "The file's @string macros make it too large." };

  let raw: ReturnType<typeof toJSON>;
  try {
    raw = toJSON(resolved);
  } catch (err) {
    // Only the parser's own messages (TypeErrors like "Unterminated value");
    // anything else is a bug inside the parser, not worth showing
    const detail = err instanceof TypeError ? err.message.slice(0, 80) : "";
    return { ok: false, error: `This doesn't look like a valid BibTeX file${detail ? ` (${detail})` : ""}. Check that every { has a matching }.` };
  }
  const real = raw.filter((e) => e.entryType && !["comment", "string", "preamble"].includes(e.entryType.toLowerCase()) && e.citationKey);
  if (real.length > MAX_BIB_ENTRIES) return { ok: false, error: `The file has more than ${MAX_BIB_ENTRIES} entries. Split it into smaller files.` };
  if (real.length === 0) return { ok: false, error: "No BibTeX entries were found in this file." };

  const entries = real.map((e) => {
    const tags = Object.fromEntries(Object.entries(e.entryTags ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    const field = (name: string, max = 500) => (tags[name] ? latexToText(tags[name]).slice(0, max) || null : null);
    const year = Number.parseInt(tags.year ?? "", 10);
    const url = field("url", 1000);
    return {
      citationKey: cleanCitationKey(e.citationKey),
      entryType: toType(e.entryType),
      title: field("title", 500) ?? "(untitled)",
      authors: field("author", 2000),
      year: year >= 1000 && year <= 2100 ? year : null,
      venue: field("journal") ?? field("booktitle") ?? field("publisher") ?? field("school") ?? field("institution"),
      volume: field("volume", 50),
      pages: field("pages", 50),
      doi: normalizeDoi(tags.doi ? latexToText(tags.doi) : null),
      url: url && /^https?:\/\//i.test(url) ? url : null,
      abstract: field("abstract", 5000),
      bibtexRaw: `@${e.entryType}{${e.citationKey},\n${Object.entries(e.entryTags ?? {})
        .map(([k, v]) => `  ${k} = {${v}}`)
        .join(",\n")}\n}`.slice(0, 20_000),
    };
  });
  return { ok: true, entries };
}

type ExportRef = Pick<ParsedReference, "citationKey" | "entryType" | "title" | "authors" | "year" | "venue" | "volume" | "pages" | "doi" | "url"> & {
  abstract?: string | null;
};

export function toBibtexFile(refs: ExportRef[]) {
  const usedKeys = new Set<string>();
  return (
    refs
      .map((r) => {
        const baseKey = cleanCitationKey(r.citationKey) || "ref";
        let key = baseKey;
        let suffix = 2;
        while (usedKeys.has(key.toLowerCase())) {
          key = `${baseKey}_${suffix++}`;
        }
        usedKeys.add(key.toLowerCase());

        const venueField = r.entryType === "article" ? "journal" : r.entryType === "inproceedings" || r.entryType === "incollection" ? "booktitle" : "publisher";
        const fields: [string, string | number | null | undefined][] = [
          ["title", r.title],
          ["author", r.authors],
          [venueField, r.venue],
          ["year", r.year],
          ["volume", r.volume],
          ["pages", r.pages],
          ["doi", r.doi],
          ["url", r.url],
          ["abstract", r.abstract],
        ];
        const body = fields
          .filter(([, v]) => v !== null && v !== undefined && v !== "")
          .map(
            ([k, v]) =>
              `  ${k} = {${k === "url" || k === "doi" ? String(v).replace(/[\r\n{}\\]/g, "") : escapeBibtex(String(v))}}`,
          )
          .join(",\n");
        return `@${r.entryType}{${key},\n${body}\n}`;
      })
      .join("\n\n") + "\n"
  );
}

// "Smith, John and Doe, Jane" + 2024 + "Deep learning for IoT" → "smith2024deep"
export function makeCitationKey(authors: string | null, year: number | null, title: string) {
  const first = (authors ?? "").split(/\s+and\s+/i)[0] ?? "";
  const family = (first.includes(",") ? first.split(",")[0] : first.split(/\s+/).pop()) ?? "";
  const word = title.toLowerCase().split(/\s+/).find((w) => w.length > 3 && !["with", "from", "using", "towards", "toward", "into"].includes(w)) ?? "ref";
  const clean = (s: string) => s.normalize("NFD").replace(/[^A-Za-z0-9]/g, "").toLowerCase();
  return cleanCitationKey(`${clean(family) || "anon"}${year ?? ""}${clean(word)}`) || "ref";
}
