// =============================================================
// BIBLIOGRAPHIC IMPORT / EXPORT (RIS, CSV, BibTeX wrapper) & DEDUP
// Browser-safe (no "server-only", no next/* or react imports).
// Used by SLR Phase 2 batch import, export API, and Node unit tests.
// =============================================================

import {
  cleanCitationKey,
  makeCitationKey,
  normalizeDoi,
  parseBibtex,
  toBibtexFile,
  type ParsedReference,
  type ReferenceType,
} from "./bibtex";

export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;
export const MAX_IMPORT_ENTRIES = 2000;

export type ImportFormat = "bibtex" | "ris" | "csv" | "nbib" | "wos";
export type ImportedRecord = ParsedReference & { abstract: string | null };

const RIS_TYPE_MAP: Record<string, ReferenceType> = {
  JOUR: "article",
  EJOUR: "article",
  CONF: "inproceedings",
  CPAPER: "inproceedings",
  BOOK: "book",
  EBOOK: "book",
  CHAP: "incollection",
  ECHAP: "incollection",
  THES: "phdthesis",
  RPRT: "techreport",
};

const TYPE_TO_RIS: Record<ReferenceType, string> = {
  article: "JOUR",
  inproceedings: "CONF",
  book: "BOOK",
  incollection: "CHAP",
  phdthesis: "THES",
  mastersthesis: "THES",
  techreport: "RPRT",
  misc: "GEN",
};

function cleanUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().slice(0, 1000);
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null;
}

function parseYear(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = String(value).match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  return m ? Number.parseInt(m[1], 10) : null;
}

function mapTypeString(raw: string | null | undefined): ReferenceType {
  if (!raw) return "misc";
  const lower = raw.trim().toLowerCase();
  if (lower.includes("article") || lower.includes("journal")) return "article";
  if (lower.includes("conference") || lower.includes("proceeding") || lower.includes("inproceedings")) {
    return "inproceedings";
  }
  if (lower.includes("chapter") || lower.includes("incollection")) return "incollection";
  if (lower.includes("book")) return "book";
  if (lower.includes("master")) return "mastersthesis";
  if (lower.includes("thesis") || lower.includes("dissertation")) return "phdthesis";
  if (lower.includes("report")) return "techreport";
  return "misc";
}

// ---------------- RIS PARSER ----------------

export function parseRis(
  text: string,
  options?: { includeInvalid?: boolean },
): { ok: true; entries: ImportedRecord[] } | { ok: false; error: string } {
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    return { ok: false, error: "The file is bigger than 4 MB." };
  }
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const tagLine = /^([A-Z0-9]{2})\s{1,4}-\s?(.*)$/;

  const records: ImportedRecord[] = [];
  let current: Map<string, string[]> | null = null;
  let lastTag: string | null = null;

  const flush = () => {
    if (!current || current.size === 0) return;
    const first = (tags: string[]) => {
      for (const t of tags) {
        const vals = current!.get(t);
        if (vals?.length && vals[0].trim()) return vals[0].trim();
      }
      return null;
    };
    const all = (tags: string[]) =>
      tags
        .flatMap((t) => current!.get(t) ?? [])
        .map((v) => v.trim())
        .filter(Boolean);

    const tyRaw = (first(["TY"]) ?? "GEN").toUpperCase();
    const entryType = RIS_TYPE_MAP[tyRaw] ?? "misc";
    const title = (first(["TI", "T1", "CT"]) ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!title && !options?.includeInvalid) {
      current = null;
      lastTag = null;
      return;
    }

    const auList = all(["AU"]);
    const authorList = auList.length > 0 ? auList : all(["A1"]);
    const authors = authorList.length ? authorList.join(" and ").slice(0, 2000) : null;
    const year = parseYear(first(["PY", "Y1", "DA"]));
    const venue = (first(["JO", "JF", "T2", "BT", "PB"]) ?? "").slice(0, 500) || null;
    const volume = (first(["VL"]) ?? "").slice(0, 50) || null;
    const sp = first(["SP"]);
    const ep = first(["EP"]);
    const pages = sp ? `${sp}${ep ? `-${ep}` : ""}`.slice(0, 50) : null;
    const doi = normalizeDoi(first(["DO", "DI"]));
    const url = cleanUrl(first(["UR", "LK"])) ?? (doi ? `https://doi.org/${doi}` : null);
    const abList = all(["AB"]);
    const abstract = (abList.length > 0 ? abList : all(["N2"])).join(" ").replace(/\s+/g, " ").trim().slice(0, 5000) || null;
    const citationKey = cleanCitationKey(first(["ID"]) ?? makeCitationKey(authors, year, title)) || "ref";

    const entry: ImportedRecord = {
      citationKey,
      entryType,
      title,
      authors,
      year,
      venue,
      volume,
      pages,
      doi,
      url,
      abstract,
      bibtexRaw: "",
    };
    entry.bibtexRaw = toBibtexFile([entry]).slice(0, 20_000);
    records.push(entry);
    current = null;
    lastTag = null;
  };

  for (const line of lines) {
    const m = tagLine.exec(line);
    if (m) {
      const [, tag, value] = m;
      if (tag === "TY") {
        if (current) flush();
        current = new Map();
        current.set("TY", [value.trim()]);
        lastTag = "TY";
      } else if (tag === "ER") {
        flush();
        if (records.length > MAX_IMPORT_ENTRIES) {
          return { ok: false, error: `The file has more than ${MAX_IMPORT_ENTRIES} entries. Split it into smaller files.` };
        }
      } else if (current) {
        const list = current.get(tag) ?? [];
        list.push(value.trim());
        current.set(tag, list);
        lastTag = tag;
      }
    } else if (current && lastTag && line.trim()) {
      const list = current.get(lastTag);
      if (list && list.length > 0) {
        list[list.length - 1] = `${list[list.length - 1]} ${line.trim()}`.slice(0, 5000);
      }
    }
  }
  if (current) flush();

  if (records.length > MAX_IMPORT_ENTRIES) {
    return { ok: false, error: `The file has more than ${MAX_IMPORT_ENTRIES} entries. Split it into smaller files.` };
  }
  if (records.length === 0) {
    return { ok: false, error: "No RIS entries were found. Check that records start with 'TY  - ' and end with 'ER  -'." };
  }
  return { ok: true, entries: records };
}

// ---------------- RFC-4180 CSV PARSER ----------------

function parseCsvRows(input: string): { ok: true; rows: string[][] } | { ok: false; error: string } {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      if (rows.length > MAX_IMPORT_ENTRIES + 2) {
        return { ok: false, error: `The CSV has more than ${MAX_IMPORT_ENTRIES} rows. Split it into smaller files.` };
      }
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  if (inQuotes) return { ok: false, error: "Unclosed quote in CSV file." };
  return { ok: true, rows };
}

export function parseBibliographicCsv(
  text: string,
  options?: { includeInvalid?: boolean },
): { ok: true; entries: ImportedRecord[] } | { ok: false; error: string } {
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    return { ok: false, error: "The file is bigger than 4 MB." };
  }
  const parsed = parseCsvRows(text);
  if (!parsed.ok) return parsed;
  if (parsed.rows.length < 2) {
    return { ok: false, error: "CSV must include a header row and at least one study row." };
  }

  const headers = parsed.rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const colIndex = (...candidates: string[]) => headers.findIndex((h) => candidates.includes(h));

  const titleIdx = colIndex("title", "document title", "article title", "ti");
  if (titleIdx === -1) {
    return { ok: false, error: "CSV must contain a Title, Document Title, or Article Title column." };
  }
  const authorsIdx = colIndex("authors", "author", "author full names", "author(s)", "au", "af");
  const yearIdx = colIndex("year", "publication year", "pub year", "py", "year published");
  const venueIdx = colIndex(
    "source title",
    "publication title",
    "journal",
    "venue",
    "booktitle",
    "conference",
    "so",
    "source",
    "journal/book",
  );
  const doiIdx = colIndex("doi", "di");
  const urlIdx = colIndex("link", "url", "pdf link");
  const abstractIdx = colIndex("abstract", "summary", "ab");
  const volumeIdx = colIndex("volume", "vol", "vl");
  const pagesIdx = colIndex("pages", "page");
  const pageStartIdx = colIndex("bp", "page start", "start page");
  const pageEndIdx = colIndex("ep", "page end", "end page");
  const typeIdx = colIndex("document type", "type", "entry type", "item type", "dt");

  const get = (r: string[], idx: number) => (idx >= 0 ? (r[idx] ?? "").trim() : "");
  const entries: ImportedRecord[] = [];

  for (const r of parsed.rows.slice(1)) {
    const title = get(r, titleIdx).replace(/\s+/g, " ").slice(0, 500);
    if (!title && !options?.includeInvalid) continue;
    const rawAuthors = get(r, authorsIdx).replace(/([A-Z]\.),\s+(?=[A-Z])/g, "$1 and ");
    const authors = rawAuthors
      ? rawAuthors
          .replace(/\s*;\s*/g, " and ")
          .replace(/\s+/g, " ")
          .slice(0, 2000)
      : null;
    const year = parseYear(get(r, yearIdx));
    const venue = get(r, venueIdx).slice(0, 500) || null;
    const doi = normalizeDoi(get(r, doiIdx));
    const url = cleanUrl(get(r, urlIdx)) ?? (doi ? `https://doi.org/${doi}` : null);
    const abstract = get(r, abstractIdx).replace(/\s+/g, " ").slice(0, 5000) || null;
    const volume = get(r, volumeIdx).slice(0, 50) || null;
    const pStart = get(r, pageStartIdx);
    const pEnd = get(r, pageEndIdx);
    const pages = (get(r, pagesIdx) || (pStart ? `${pStart}${pEnd ? `-${pEnd}` : ""}` : "")).slice(0, 50) || null;
    const entryType = mapTypeString(get(r, typeIdx));
    const citationKey = makeCitationKey(authors, year, title);

    const entry: ImportedRecord = {
      citationKey,
      entryType,
      title,
      authors,
      year,
      venue,
      volume,
      pages,
      doi,
      url,
      abstract,
      bibtexRaw: "",
    };
    entry.bibtexRaw = toBibtexFile([entry]).slice(0, 20_000);
    entries.push(entry);
  }

  if (entries.length > MAX_IMPORT_ENTRIES) {
    return { ok: false, error: `The CSV has more than ${MAX_IMPORT_ENTRIES} entries. Split it into smaller files.` };
  }
  if (entries.length === 0) {
    return { ok: false, error: "No valid rows with a title were found in the CSV." };
  }
  return { ok: true, entries };
}

export function parseImportText(
  format: ImportFormat,
  text: string,
  options?: { includeInvalid?: boolean },
): { ok: true; entries: ImportedRecord[] } | { ok: false; error: string } {
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) return { ok: false, error: "Import exceeds 4 MB." };
  if (format === "wos") {
    const csv = text
      .trim()
      .split(/\r?\n/)
      .map((line) =>
        line
          .split("\t")
          .map((v) => '"' + v.replaceAll('"', '""') + '"')
          .join(","),
      )
      .join("\n");
    return parseBibliographicCsv(csv, options);
  }
  if (format === "nbib") {
    const records = text
      .replace(/\r/g, "")
      .replace(/\n {6}/g, " ")
      .trim()
      .split(/\n\s*\n|\n(?=PMID\s*-)/);
    const ris = records
      .map((record) => {
        const tags: Record<string, string[]> = Object.create(null);
        for (const line of record.split("\n")) {
          const field = /^([A-Z0-9]+)\s*-\s*(.+)$/.exec(line);
          if (field) (tags[field[1]] ??= []).push(field[2]);
        }
        const doi = [...(tags.AID ?? []), ...(tags.LID ?? [])].find((v) => v.startsWith("10."))?.split(" ")[0];
        if (!tags.TI && !options?.includeInvalid) return "";
        return [
          "TY  - JOUR",
          "TI  - " + (tags.TI?.[0] ?? ""),
          ...(tags.FAU ?? tags.AU ?? []).map((a) => "AU  - " + a),
          "AB  - " + (tags.AB?.[0] ?? ""),
          "DO  - " + (doi ?? ""),
          "PY  - " + (tags.DP?.[0] ?? ""),
          "JO  - " + (tags.JT?.[0] ?? tags.TA?.[0] ?? ""),
          "VL  - " + (tags.VI?.[0] ?? ""),
          "SP  - " + (tags.PG?.[0] ?? ""),
          "ER  - ",
        ].join("\n");
      })
      .join("\n");
    return parseRis(ris, options);
  }
  if (format === "ris") return parseRis(text, options);
  if (format === "csv") return parseBibliographicCsv(text, options);
  const parsed = parseBibtex(text);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    entries: parsed.entries.map((entry) => ({
      ...entry,
      abstract: entry.abstract ?? null,
    })),
  };
}

export function parseImportLenient(
  format: ImportFormat,
  text: string,
): { ok: true; entries: ImportedRecord[] } | { ok: false; error: string } {
  return parseImportText(format, text, { includeInvalid: true });
}

// ---------------- RIS EXPORTER ----------------

export type RisExportRef = {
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
};

export function toRisFile(refs: RisExportRef[]): string {
  const cleanLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
  return (
    refs
      .map((r) => {
        const lines: string[] = [`TY  - ${TYPE_TO_RIS[r.entryType] ?? "GEN"}`];
        lines.push(`TI  - ${cleanLine(r.title)}`);
        if (r.authors) {
          for (const author of r.authors.split(/\s+and\s+/i)) {
            const a = cleanLine(author);
            if (a) lines.push(`AU  - ${a}`);
          }
        }
        if (r.year) lines.push(`PY  - ${r.year}`);
        if (r.venue) lines.push(`${r.entryType === "article" ? "JO" : "T2"}  - ${cleanLine(r.venue)}`);
        if (r.volume) lines.push(`VL  - ${cleanLine(r.volume)}`);
        if (r.pages) {
          const [sp, ep] = r.pages.split(/[-–]+/);
          if (sp?.trim()) lines.push(`SP  - ${cleanLine(sp)}`);
          if (ep?.trim()) lines.push(`EP  - ${cleanLine(ep)}`);
        }
        if (r.doi) lines.push(`DO  - ${cleanLine(r.doi)}`);
        if (r.url) lines.push(`UR  - ${cleanLine(r.url)}`);
        if (r.abstract) lines.push(`AB  - ${cleanLine(r.abstract)}`);
        lines.push("ER  - ");
        return lines.join("\r\n");
      })
      .join("\r\n\r\n") + "\r\n"
  );
}

// ---------------- DEDUPLICATION ----------------

export function normalizeTitleForDedup(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function planStudyDeduplication(
  entries: ImportedRecord[],
  existing: { doi: string | null; title: string; year: number | null; authors?: string | null; id?: string }[],
  overrides = new Set<number>(),
) {
  const authorKey = (a?: string | null) => {
    const first = a?.split(/ and |;/)[0]?.trim() ?? "";
    return normalizeTitleForDedup(first.includes(",") ? first.split(",")[0] : (first.split(/\s+/).at(-1) ?? ""));
  };
  const candidates = new Map<string, typeof existing>();
  const byDoi = new Map<string, (typeof existing)[number]>();
  const byTitle = new Map<string, typeof existing>();
  const seenDois = new Set<string>();
  const seenTitleYear = new Set<string>();
  const seenTitlesNoYear = new Set<string>();
  const seenTitlesAny = new Set<string>();

  for (const e of existing) {
    const d = normalizeDoi(e.doi)?.toLowerCase();
    if (d) {
      seenDois.add(d);
      byDoi.set(d, e);
    }
    const key = authorKey(e.authors);
    if (key) {
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key)!.push(e);
    }
    const t = normalizeTitleForDedup(e.title);
    if (t) {
      if (!byTitle.has(t)) byTitle.set(t, []);
      byTitle.get(t)!.push(e);
      seenTitlesAny.add(t);
      if (e.year) seenTitleYear.add(`${t}::${e.year}`);
      else seenTitlesNoYear.add(t);
    }
  }

  const items = entries.map((entry, index) => {
    const doi = normalizeDoi(entry.doi)?.toLowerCase() ?? null;
    const normTitle = normalizeTitleForDedup(entry.title);
    let duplicateReason: string | null = null;

    if (doi && seenDois.has(doi)) {
      duplicateReason = "Duplicate DOI";
    } else if (normTitle && entry.year && seenTitleYear.has(`${normTitle}::${entry.year}`)) {
      duplicateReason = "Duplicate title & year";
    } else if (normTitle && (!entry.year ? seenTitlesAny.has(normTitle) : seenTitlesNoYear.has(normTitle))) {
      duplicateReason = "Duplicate title";
    }

    let matched =
      doi && byDoi.has(doi)
        ? byDoi.get(doi)
        : byTitle.get(normTitle)?.find((e) => !entry.year || !e.year || e.year === entry.year);
    if (!duplicateReason && entry.year && normTitle.length >= 32) {
      const terms = new Set(normTitle.split(" "));
      if (terms.size >= 6)
        matched = candidates.get(authorKey(entry.authors))?.find((e) => {
          if (!e.year || Math.abs(e.year - entry.year!) > 1) return false;
          const other = new Set(normalizeTitleForDedup(e.title).split(" "));
          let overlap = 0;
          for (const term of terms) if (other.has(term)) overlap++;
          return overlap / (terms.size + other.size - overlap) >= 0.9;
        });
      if (matched) duplicateReason = "Possible duplicate";
    }
    if (matched && overrides.has(index) && duplicateReason !== "Duplicate DOI") duplicateReason = null;
    if (!duplicateReason) {
      if (doi) seenDois.add(doi);
      if (normTitle) {
        seenTitlesAny.add(normTitle);
        if (entry.year) seenTitleYear.add(`${normTitle}::${entry.year}`);
        else seenTitlesNoYear.add(normTitle);
      }
    }
    return { entry, duplicateReason, matched };
  });

  const fresh = items.filter((i) => !i.duplicateReason).map((i) => i.entry);
  return { items, fresh, duplicateCount: items.length - fresh.length };
}
