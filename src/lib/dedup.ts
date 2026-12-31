// =============================================================
// CONSERVATIVE DEDUPLICATION, DRAFT IMPORT READINESS & SEARCH PLAN
// Browser-safe (no "server-only", no next/*, react, or @/db imports).
// =============================================================

import type { ImportBatchRecord, ImportRecordClassification, ImportRecordResolution } from "@/db/schema";
import { normalizeDoi } from "./bibtex";
import { normalizeTitleForDedup, type ImportedRecord } from "./ris";

export type ExistingStudySnapshot = {
  id: string;
  paperCode: string;
  pool: "exploratory" | "formal";
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  pdfFileName: string | null;
  sourceCount: number;
  reportGroup: string | null;
};

export function isPreprintSource(venue?: string | null, doi?: string | null): boolean {
  const v = (venue ?? "").toLowerCase();
  const d = (doi ?? "").toLowerCase();
  if (d.startsWith("10.48550/arxiv")) return true;
  if (/biorxiv|medrxiv|arxiv|ssrn|preprint|research square|techrxiv|engrxiv/.test(v)) return true;
  return /^10\.1101\/\d{4}\.\d{2}\.\d{2}/.test(d);
}

export function titleTokenSimilarity(a: string, b: string): number {
  const na = normalizeTitleForDedup(a);
  const nb = normalizeTitleForDedup(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const setA = new Set(na.split(" ").filter(Boolean));
  const setB = new Set(nb.split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap++;
  }
  return overlap / (setA.size + setB.size - overlap);
}

function firstAuthorSurname(authors?: string | null): string {
  const first = authors?.split(/\s+and\s+|;/i)[0]?.trim() ?? "";
  if (!first) return "";
  return normalizeTitleForDedup(first.includes(",") ? first.split(",")[0] : (first.split(/\s+/).at(-1) ?? ""));
}

export function validateImportRecordFields(entry: {
  title: string;
  year: number | null;
}): string[] {
  const errors: string[] = [];
  if (!entry.title || entry.title.trim().length < 2) {
    errors.push("Missing or invalid title (minimum 2 characters).");
  }
  if (entry.year !== null && (!Number.isInteger(entry.year) || entry.year < 1800 || entry.year > 2100)) {
    errors.push(`Year "${entry.year}" must be between 1800 and 2100.`);
  }
  return errors;
}

export function classifySingleRecord(
  entry: ImportedRecord,
  index: number,
  candidates: ExistingStudySnapshot[],
  targetPool: "exploratory" | "formal",
): ImportBatchRecord {
  const title = entry.title.trim();
  const normDoi = normalizeDoi(entry.doi)?.toLowerCase() ?? null;
  const normTitle = normalizeTitleForDedup(title);
  const validationErrors = validateImportRecordFields({ title, year: entry.year });

  const base: ImportBatchRecord = {
    index,
    title,
    authors: entry.authors,
    year: entry.year,
    venue: entry.venue,
    volume: entry.volume,
    pages: entry.pages,
    doi: normDoi,
    url: entry.url,
    abstract: entry.abstract,
    citationKey: entry.citationKey,
    entryType: entry.entryType,
    bibtexRaw: entry.bibtexRaw,
    classification: "new",
    matchedStudyId: null,
    matchedPaperCode: null,
    matchedPool: null,
    matchedTitle: null,
    matchedYear: null,
    matchedAuthors: null,
    matchedDoi: null,
    matchedVenue: null,
    matchedHasPdf: false,
    matchedSourceCount: 0,
    resolution: "auto_new",
    mergeMissing: true,
    validationErrors,
  };

  if (validationErrors.length > 0) {
    return {
      ...base,
      classification: "invalid_metadata",
      resolution: "decide_later",
    };
  }

  // Prefer matching a formal study over an exploratory study if both exist.
  const ordered = [...candidates].sort((a, b) => (a.pool === b.pool ? 0 : a.pool === "formal" ? -1 : 1));

  // 1. Check DOI matches first (only consistent DOI matches are auto-linked).
  if (normDoi) {
    const doiMatch = ordered.find((ex) => normalizeDoi(ex.doi)?.toLowerCase() === normDoi);
    if (doiMatch) {
      const sim = titleTokenSimilarity(title, doiMatch.title);
      const yearOk = !entry.year || !doiMatch.year || Math.abs(entry.year - doiMatch.year) <= 1;
      const yearWildlyOff = Boolean(entry.year && doiMatch.year && Math.abs(entry.year - doiMatch.year) > 2);
      const metadataAgrees = (normTitle === normalizeTitleForDedup(doiMatch.title) || sim >= 0.55) && yearOk && !yearWildlyOff;

      let classification: ImportRecordClassification;
      let resolution: ImportRecordResolution;

      if (metadataAgrees) {
        if (doiMatch.pool === "exploratory" && targetPool === "formal") {
          classification = "exploratory_match";
          resolution = "auto_promote_exploratory";
        } else {
          classification = "exact_formal_doi";
          resolution = "auto_link_formal";
        }
      } else {
        classification = "uncertain_duplicate";
        resolution = "decide_later";
      }

      return {
        ...base,
        classification,
        resolution,
        matchedStudyId: doiMatch.id,
        matchedPaperCode: doiMatch.paperCode,
        matchedPool: doiMatch.pool,
        matchedTitle: doiMatch.title,
        matchedYear: doiMatch.year,
        matchedAuthors: doiMatch.authors,
        matchedDoi: doiMatch.doi,
        matchedVenue: doiMatch.venue,
        matchedHasPdf: Boolean(doiMatch.pdfFileName),
        matchedSourceCount: doiMatch.sourceCount,
      };
    }
  }

  // 2. Check metadata-only matches (conservative: require researcher review unless exact exploratory title match).
  const entryFirstAuthor = firstAuthorSurname(entry.authors);
  const entryTokens = normTitle.split(" ").filter(Boolean);

  for (const ex of ordered) {
    const exNormTitle = normalizeTitleForDedup(ex.title);
    if (!exNormTitle) continue;
    const exactTitle = normTitle === exNormTitle;
    const sim = exactTitle ? 1 : titleTokenSimilarity(title, ex.title);
    const sameYear = Boolean(entry.year && ex.year && entry.year === ex.year);
    const closeYear = Boolean(!entry.year || !ex.year || Math.abs(entry.year - ex.year) <= 1);
    const exFirstAuthor = firstAuthorSurname(ex.authors);
    const sameAuthor = Boolean(entryFirstAuthor && exFirstAuthor && entryFirstAuthor === exFirstAuthor);

    const isExactMetaMatch = exactTitle && (!entry.year || !ex.year || sameYear);
    const isFuzzyMatch =
      !exactTitle &&
      normTitle.length >= 24 &&
      entryTokens.length >= 4 &&
      sim >= 0.78 &&
      (sameAuthor || closeYear);
    const isPreprintPair =
      isPreprintSource(entry.venue, normDoi) !== isPreprintSource(ex.venue, ex.doi) &&
      (exactTitle || (sim >= 0.65 && normTitle.length >= 20 && entryTokens.length >= 4));

    if (!isExactMetaMatch && !isFuzzyMatch && !isPreprintPair) continue;

    // Different DOIs on a similar title → always uncertain/related, never auto-linked.
    const exNormDoi = normalizeDoi(ex.doi)?.toLowerCase() ?? null;
    let classification: ImportRecordClassification;
    let resolution: ImportRecordResolution;

    if (isPreprintPair) {
      classification = "related_version_candidate";
      resolution = "decide_later";
    } else if (ex.pool === "exploratory" && targetPool === "formal" && isExactMetaMatch && (!normDoi || !exNormDoi || normDoi === exNormDoi)) {
      classification = "exploratory_match";
      resolution = "auto_promote_exploratory";
    } else {
      classification = "uncertain_duplicate";
      resolution = "decide_later";
    }

    return {
      ...base,
      classification,
      resolution,
      matchedStudyId: ex.id,
      matchedPaperCode: ex.paperCode,
      matchedPool: ex.pool,
      matchedTitle: ex.title,
      matchedYear: ex.year,
      matchedAuthors: ex.authors,
      matchedDoi: ex.doi,
      matchedVenue: ex.venue,
      matchedHasPdf: Boolean(ex.pdfFileName),
      matchedSourceCount: ex.sourceCount,
    };
  }

  return base;
}

export function classifyImportRecords(
  entries: ImportedRecord[],
  existing: ExistingStudySnapshot[],
  targetPool: "exploratory" | "formal",
): ImportBatchRecord[] {
  const poolCandidates: ExistingStudySnapshot[] = [...existing];
  const results: ImportBatchRecord[] = [];

  for (let i = 0; i < entries.length; i++) {
    const rec = classifySingleRecord(entries[i], i, poolCandidates, targetPool);
    results.push(rec);

    // Track fresh valid entries so duplicates within the same uploaded batch are detected too.
    if (rec.classification === "new") {
      poolCandidates.push({
        id: `__batch__:${i}`,
        paperCode: `BATCH-${i + 1}`,
        pool: targetPool,
        title: rec.title,
        authors: rec.authors,
        year: rec.year,
        venue: rec.venue,
        doi: rec.doi,
        pdfFileName: null,
        sourceCount: 1,
        reportGroup: null,
      });
    }
  }

  return results;
}

export type DraftBatchCounts = {
  total: number;
  newCount: number;
  exactFormalCount: number;
  exploratoryMatchCount: number;
  uncertainTotal: number;
  resolvedUncertainCount: number;
  unresolvedUncertainCount: number;
  invalidCount: number;
};

export function summarizeClassifiedRecords(records: ImportBatchRecord[]): DraftBatchCounts {
  let newCount = 0;
  let exactFormalCount = 0;
  let exploratoryMatchCount = 0;
  let uncertainTotal = 0;
  let resolvedUncertainCount = 0;
  let unresolvedUncertainCount = 0;
  let invalidCount = 0;

  for (const r of records) {
    if (r.classification === "invalid_metadata") {
      invalidCount++;
    } else if (r.classification === "new") {
      newCount++;
    } else if (r.classification === "exact_formal_doi") {
      exactFormalCount++;
    } else if (r.classification === "exploratory_match") {
      exploratoryMatchCount++;
    } else if (r.classification === "uncertain_duplicate" || r.classification === "related_version_candidate") {
      uncertainTotal++;
      if (r.resolution === "decide_later") unresolvedUncertainCount++;
      else resolvedUncertainCount++;
    }
  }

  return {
    total: records.length,
    newCount,
    exactFormalCount,
    exploratoryMatchCount,
    uncertainTotal,
    resolvedUncertainCount,
    unresolvedUncertainCount,
    invalidCount,
  };
}

export function evaluateDraftBatchReadiness(
  batch: {
    pool: "exploratory" | "formal";
    discoveryMethod: string;
    records: ImportBatchRecord[];
  },
  opts: {
    protocolLocked: boolean;
    hasLinkedFormalSearch: boolean;
  },
): { canRelease: boolean; blockers: string[]; counts: DraftBatchCounts } {
  const counts = summarizeClassifiedRecords(batch.records);
  const blockers: string[] = [];

  if (batch.records.length === 0) {
    blockers.push("This batch has no records left to release.");
  }
  if (batch.pool === "formal" && !opts.protocolLocked) {
    blockers.push("Lock the protocol before releasing records into formal screening.");
  }
  if (batch.pool === "formal" && batch.discoveryMethod === "database" && !opts.hasLinkedFormalSearch) {
    blockers.push("Link this batch to a documented formal search run before releasing.");
  }
  if (counts.invalidCount > 0) {
    blockers.push(
      `Fix or remove ${counts.invalidCount} record${counts.invalidCount === 1 ? "" : "s"} with invalid metadata.`,
    );
  }
  if (counts.unresolvedUncertainCount > 0) {
    blockers.push(
      `Review ${counts.unresolvedUncertainCount} uncertain duplicate or related-version match${counts.unresolvedUncertainCount === 1 ? "" : "es"} before releasing.`,
    );
  }

  return { canRelease: blockers.length === 0, blockers, counts };
}

export function parsePlannedDatabases(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
