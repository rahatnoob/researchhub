// =============================================================
// DETERMINISTIC PROTOCOL DOCUMENT PARSER & VERIFIER
// Browser-safe pure TS (no server-only, DB, or React imports).
// Never invents missing methodology — missing fields remain empty
// with status "missing", and conflicting matches are flagged
// "ambiguous" for mandatory human verification.
// =============================================================

import type { ProtocolImportItem, ProtocolImportItemStatus } from "@/db/schema";

export type ProtocolImportFieldSpec = {
  fieldKey: string;
  label: string;
  critical: boolean;
  patterns: RegExp[];
};

export const PROTOCOL_IMPORT_FIELD_SPECS: readonly ProtocolImportFieldSpec[] = [
  // Critical fields — require individual human verification (never bulk-confirmable)
  {
    fieldKey: "topic",
    label: "Primary research topic",
    critical: true,
    patterns: [/^(?:research\s+)?topic\s*[:\-]\s*(.+)/i, /^(?:core\s+)?problem(?:\s+statement)?\s*[:\-]\s*(.+)/i, /^background\s*[:\-]\s*(.+)/i],
  },
  {
    fieldKey: "objective",
    label: "Review objective",
    critical: true,
    patterns: [/^(?:review\s+)?objectives?\s*[:\-]\s*(.+)/i, /^aims?\s*(?:and\s+objectives?)?\s*[:\-]\s*(.+)/i],
  },
  {
    fieldKey: "questions",
    label: "Research questions",
    critical: true,
    patterns: [/^research\s+questions?\s*[:\-]?\s*(.*)/i, /^RQ\s*\d+\s*[:\.\-]\s*(.+)/i],
  },
  {
    fieldKey: "inclusionCriteria",
    label: "Inclusion criteria",
    critical: true,
    patterns: [/^inclusion\s+criteria\s*[:\-]?\s*(.*)/i, /^IC\s*\d+\s*[:\.\-]\s*(.+)/i],
  },
  {
    fieldKey: "exclusionCriteria",
    label: "Exclusion criteria",
    critical: true,
    patterns: [/^exclusion\s+criteria\s*[:\-]?\s*(.*)/i, /^EC\s*\d+\s*[:\.\-]\s*(.+)/i],
  },
  {
    fieldKey: "searchStrategyNotes",
    label: "Search strategy",
    critical: true,
    patterns: [/^search\s+strategy\s*[:\-]?\s*(.*)/i, /^search\s+strings?\s*[:\-]?\s*(.*)/i],
  },
  {
    fieldKey: "plannedDatabases",
    label: "Planned databases and sources",
    critical: true,
    patterns: [/^(?:planned\s+)?databases?(?:\s+and\s+sources)?\s*[:\-]?\s*(.*)/i, /^information\s+sources?\s*[:\-]?\s*(.*)/i],
  },
  {
    fieldKey: "screeningMode",
    label: "Screening methodology",
    critical: true,
    patterns: [/^screening(?:\s+mode|\s+methodology|\s+process)?\s*[:\-]?\s*(.*)/i],
  },
  {
    fieldKey: "qualityPlan",
    label: "Quality assessment plan",
    critical: true,
    patterns: [/^quality\s+(?:assessment|appraisal)(?:\s+plan)?\s*[:\-]?\s*(.*)/i, /^risk\s+of\s+bias\s*[:\-]?\s*(.*)/i],
  },
  {
    fieldKey: "synthesisPlan",
    label: "Synthesis approach",
    critical: true,
    patterns: [/^(?:data\s+)?synthesis(?:\s+plan|\s+approach|\s+methodology)?\s*[:\-]?\s*(.*)/i],
  },
  {
    fieldKey: "extractionPlan",
    label: "Data extraction plan",
    critical: true,
    patterns: [/^(?:data\s+)?extraction(?:\s+plan|\s+process)?\s*[:\-]?\s*(.*)/i],
  },
  // Routine metadata — eligible for bulk confirmation when unambiguously extracted
  {
    fieldKey: "title",
    label: "Working title",
    critical: false,
    patterns: [/^(?:working\s+|review\s+)?title\s*[:\-]\s*(.+)/i],
  },
  {
    fieldKey: "frameworkType",
    label: "Question framework",
    critical: false,
    patterns: [/^(?:question\s+)?framework\s*[:\-]\s*(.+)/i],
  },
  {
    fieldKey: "registryName",
    label: "Registry name",
    critical: false,
    patterns: [/^registry(?:\s+name)?\s*[:\-]\s*(.+)/i, /^(PROSPERO|OSF(?:\s+Registries)?)\b/i],
  },
  {
    fieldKey: "registryId",
    label: "Registration ID",
    critical: false,
    patterns: [/^registration\s*(?:id|number)\s*[:\-]\s*(.+)/i, /^(CRD\d{6,})/i],
  },
  {
    fieldKey: "registryUrl",
    label: "Registry URL",
    critical: false,
    patterns: [/^registry\s+url\s*[:\-]\s*(https?:\/\/\S+)/i],
  },
];

export type ProtocolDocumentPage = { page: number; text: string };

export function splitProtocolPages(rawText: string): ProtocolDocumentPage[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  if (normalized.includes("\f")) {
    return normalized
      .split("\f")
      .map((text, idx) => ({ page: idx + 1, text: text.trim() }))
      .filter((p) => p.text.length > 0);
  }

  const markerRegex = /^---\s*Page\s+(\d+)\s*---\s*$/gim;
  const markers = [...normalized.matchAll(markerRegex)];
  if (markers.length > 0) {
    const pages: ProtocolDocumentPage[] = [];
    for (let i = 0; i < markers.length; i++) {
      const m = markers[i];
      const pageNum = Number.parseInt(m[1], 10) || i + 1;
      const start = (m.index ?? 0) + m[0].length;
      const end = i + 1 < markers.length ? (markers[i + 1].index ?? normalized.length) : normalized.length;
      const text = normalized.slice(start, end).trim();
      if (text) pages.push({ page: pageNum, text });
    }
    if (pages.length > 0) return pages;
  }

  return [{ page: 1, text: normalized }];
}

const HEADING_LINE =
  /^(?:(?:working\s+|review\s+)?title|(?:research\s+)?topic|(?:core\s+)?problem(?:\s+statement)?|background|(?:review\s+)?objectives?|aims?(?:\s+and\s+objectives?)?|research\s+questions?|inclusion\s+criteria|exclusion\s+criteria|search\s+strategy|search\s+strings?|(?:planned\s+)?databases?(?:\s+and\s+sources)?|information\s+sources?|screening(?:\s+mode|\s+methodology|\s+process)?|quality\s+(?:assessment|appraisal)(?:\s+plan)?|risk\s+of\s+bias|(?:data\s+)?synthesis(?:\s+plan|\s+approach|\s+methodology)?|(?:data\s+)?extraction(?:\s+plan|\s+process)?|(?:question\s+)?framework|registry(?:\s+name|\s+url)?|registration\s*(?:id|number)?)\s*[:\-]/i;

const MULTI_LINE_FIELDS = new Set([
  "questions",
  "inclusionCriteria",
  "exclusionCriteria",
  "searchStrategyNotes",
  "plannedDatabases",
  "qualityPlan",
  "synthesisPlan",
  "extractionPlan",
]);

export function extractProtocolDraftFromText(rawText: string): {
  pages: ProtocolDocumentPage[];
  items: ProtocolImportItem[];
} {
  const pages = splitProtocolPages(rawText);
  const items: ProtocolImportItem[] = PROTOCOL_IMPORT_FIELD_SPECS.map((spec) => {
    const isMulti = MULTI_LINE_FIELDS.has(spec.fieldKey);
    const hits: { value: string; page: number; excerpt: string }[] = [];

    for (const p of pages) {
      const lines = p.text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const matchedPattern = spec.patterns.find((re) => re.test(line));
        if (!matchedPattern) continue;

        const m = matchedPattern.exec(line);
        let value = (m?.[1] ?? "").trim();

        // Collect following bullet / continuation lines for multi-line protocol sections
        if (isMulti && !/^(?:RQ|IC|EC)\s*\d+/i.test(line)) {
          const collected: string[] = value ? [value] : [];
          for (let j = i + 1; j < lines.length; j++) {
            const next = lines[j].trim();
            if (!next) {
              if (collected.length > 0) break;
              continue;
            }
            if (HEADING_LINE.test(next)) break;
            collected.push(next);
            if (collected.length >= 12) break;
          }
          value = collected.join("\n").trim();
        } else if (isMulti && /^(?:RQ|IC|EC)\s*\d+/i.test(line)) {
          value = line;
        }

        if (!value) continue;
        const excerpt = (value.length > 240 ? value.slice(0, 237) + "…" : value).replace(/\s+/g, " ");
        hits.push({ value, page: p.page, excerpt });
      }
    }

    if (hits.length === 0) {
      return {
        id: spec.fieldKey,
        fieldKey: spec.fieldKey,
        label: spec.label,
        critical: spec.critical,
        value: "",
        status: "missing" as ProtocolImportItemStatus,
        sourcePage: null,
        sourceExcerpt: null,
      };
    }

    let finalValue = hits[0].value;
    let status: ProtocolImportItemStatus = "suggested";
    const sourcePage = hits[0].page;
    let sourceExcerpt = hits[0].excerpt;

    if (["questions", "inclusionCriteria", "exclusionCriteria"].includes(spec.fieldKey) && hits.length > 1) {
      // Combine multiple RQ/IC/EC lines into one multi-line value
      const deduped = [...new Set(hits.map((h) => h.value))];
      finalValue = deduped.join("\n");
      sourceExcerpt = hits[0].excerpt;
    } else if (spec.fieldKey === "screeningMode") {
      const combined = hits.map((h) => h.value).join(" ").toLowerCase();
      const mentionsDual = /dual|two\s+reviewers?|independent|double/.test(combined);
      const mentionsSingle = /single\s+reviewer|one\s+reviewer|solo/.test(combined);
      if (mentionsDual && mentionsSingle) {
        status = "ambiguous";
      } else if (mentionsDual) {
        finalValue = "dual_blind";
      } else if (mentionsSingle) {
        finalValue = "single";
      } else {
        status = "ambiguous";
      }
    } else if (spec.fieldKey === "frameworkType") {
      const combined = hits.map((h) => h.value).join(" ").toUpperCase();
      const found = ["PICOC", "PICOS", "PICO", "PECO", "SPIDER", "PCC"].filter((f) =>
        new RegExp(`\\b${f}\\b`).test(combined),
      );
      if (found.length > 1) {
        status = "ambiguous";
      } else if (found.length === 1) {
        finalValue = found[0] === "PICOS" ? "picoc" : found[0].toLowerCase();
      } else {
        status = "ambiguous";
      }
    } else if (hits.length > 1) {
      const uniqueValues = [...new Set(hits.map((h) => h.value.toLowerCase()))];
      if (uniqueValues.length > 1) {
        status = "ambiguous";
      }
    }

    return {
      id: spec.fieldKey,
      fieldKey: spec.fieldKey,
      label: spec.label,
      critical: spec.critical,
      value: finalValue.slice(0, 2000),
      status,
      sourcePage,
      sourceExcerpt,
    };
  });

  return { pages, items };
}

export function parseMultilineProtocolItems(
  raw: string,
  prefix: "RQ" | "IC" | "EC",
): { code: string; text: string }[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•]\s*/, "").trim())
    .filter((l) => l.length >= 3);

  const out: { code: string; text: string }[] = [];
  const used = new Set<string>();
  let nextNum = 1;

  for (const line of lines) {
    const codeMatch = new RegExp(`^(${prefix}\\s*\\d+)\\s*[:\\.\\-–—]\\s*(.+)$`, "i").exec(line);
    let code = "";
    let text = line;
    if (codeMatch) {
      code = codeMatch[1].replace(/\s+/g, "").toUpperCase();
      text = codeMatch[2].trim();
    } else {
      while (used.has(`${prefix}${nextNum}`.toLowerCase())) nextNum++;
      code = `${prefix}${nextNum++}`;
    }
    if (used.has(code.toLowerCase())) {
      while (used.has(`${prefix}${nextNum}`.toLowerCase())) nextNum++;
      code = `${prefix}${nextNum++}`;
    }
    if (text.length < 3) continue;
    used.add(code.toLowerCase());
    out.push({ code, text: text.slice(0, 500) });
  }
  return out;
}

export function summarizeProtocolImport(items: ProtocolImportItem[]) {
  let criticalPending = 0;
  let routineSuggested = 0;
  let confirmed = 0;
  let manual = 0;
  let missing = 0;
  let rejected = 0;
  let ambiguous = 0;

  for (const item of items) {
    if (item.status === "confirmed") confirmed += 1;
    else if (item.status === "manual") manual += 1;
    else if (item.status === "missing") missing += 1;
    else if (item.status === "rejected") rejected += 1;
    else if (item.status === "ambiguous") ambiguous += 1;
    else if (item.status === "suggested" && !item.critical) routineSuggested += 1;

    // Every critical field that was extracted (suggested or ambiguous) MUST be individually verified or rejected.
    if (item.critical && (item.status === "suggested" || item.status === "ambiguous")) {
      criticalPending += 1;
    }
  }

  return {
    criticalPending,
    routineSuggested,
    confirmed,
    manual,
    missing,
    rejected,
    ambiguous,
    readyToApply: criticalPending === 0,
  };
}

export const IMPORT_STATUS_META: Record<
  ProtocolImportItemStatus,
  { label: string; badgeClass: string }
> = {
  suggested: { label: "Suggested", badgeClass: "bg-amber-50 text-amber-800 ring-amber-200" },
  confirmed: { label: "Confirmed", badgeClass: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  ambiguous: { label: "Ambiguous", badgeClass: "bg-rose-50 text-rose-700 ring-rose-200" },
  missing: { label: "Missing", badgeClass: "bg-slate-100 text-slate-600 ring-slate-200" },
  manual: { label: "Manually entered", badgeClass: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  rejected: { label: "Rejected", badgeClass: "bg-slate-100 text-slate-500 ring-slate-200 line-through" },
};

export type PdfTextItemLike = {
  str?: string;
  hasEOL?: boolean;
  transform?: readonly number[];
};

/**
 * Reconstructs line breaks from pdf.js text items using both `hasEOL` flags
 * and vertical baseline (`transform[5]`) shifts so multi-field protocol PDFs
 * parse identically to plain text instead of merging into one line.
 */
export function reconstructPdfPageLines(items: readonly PdfTextItemLike[]): string {
  const lines: string[] = [];
  let current = "";
  let prevY: number | null = null;
  let prevEndedLine = false;

  const flush = () => {
    const trimmed = current.replace(/[ \t]+/g, " ").trim();
    if (trimmed) lines.push(trimmed);
    current = "";
  };

  for (const item of items) {
    const str = typeof item.str === "string" ? item.str : "";
    const currY =
      Array.isArray(item.transform) && item.transform.length >= 6 && typeof item.transform[5] === "number"
        ? item.transform[5]
        : null;

    const yChanged = prevY !== null && currY !== null && Math.abs(currY - prevY) > 2.5;
    if ((prevEndedLine || yChanged) && current.length > 0) {
      flush();
    }

    if (str) {
      if (current.length > 0 && !/\s$/.test(current) && !/^\s/.test(str)) {
        current += " ";
      }
      current += str;
    }

    if (currY !== null) prevY = currY;
    prevEndedLine = Boolean(item.hasEOL);
    if (prevEndedLine && str.length === 0 && current.length > 0) {
      flush();
      prevEndedLine = false;
    }
  }
  flush();

  return lines.join("\n");
}
