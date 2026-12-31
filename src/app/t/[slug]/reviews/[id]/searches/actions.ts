// =============================================================
// SEARCH LOG, BATCH IMPORT & STUDY POOL ACTIONS (Phase 2)
// Every action checks tenant membership, review access, and
// cross-tenant/group foreign key validity on the server.
// =============================================================

"use server";

import { lookupDoi } from "@/lib/crossref";
import { revalidatePath } from "next/cache";
import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  reviewAnswers,
  reviewImportBatches,
  reviewScreeningVotes,
  reviewStudySources,
  REFERENCE_TYPES,
  REVIEW_DISCOVERY_METHODS,
  REVIEW_SEARCH_PHASES,
  REVIEW_STUDY_POOLS,
  libraryReferences,
  literatureReviews,
  reviewSearches,
  reviewStudies,
  studyPdfHistory,
  type ImportBatchRecord,
  type ImportRecordResolution,
  type ReviewSearchConcept,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { sha256 } from "@/lib/crypto";
import { buildSearchesConfirmationPayload } from "@/lib/review-progress";
import { computePrismaCounts } from "@/lib/prisma";
import { reconcilePrismaCounts } from "@/lib/reporting";
import { cleanCitationKey, makeCitationKey, normalizeDoi, toBibtexFile, type ReferenceType } from "@/lib/bibtex";
import { parseDateInput } from "@/lib/dates";
import {
  classifyImportRecords,
  evaluateDraftBatchReadiness,
  summarizeClassifiedRecords,
  validateImportRecordFields,
  type DraftBatchCounts,
  type ExistingStudySnapshot,
} from "@/lib/dedup";
import type { FormState } from "@/lib/form-state";
import { fetchOpenAlexCitations, type CitationDirection } from "@/lib/openalex";
import { rateLimit } from "@/lib/rate-limit";
import { requireReviewAccess } from "@/lib/review-access";
import { flagImpactedFindingsForStudy } from "@/lib/review-impact";
import { nextPaperCodes, validateReviewReferenceLink, validateReviewStudyLink } from "@/lib/reviews";
import {
  MAX_IMPORT_BYTES,
  parseImportLenient,
  parseImportText,
  planStudyDeduplication,
  type ImportFormat,
  type ImportedRecord,
} from "@/lib/ris";
import { denyAccess } from "@/lib/security-log";
import { deleteFile } from "@/lib/storage";

async function loadReview(formDataOrSlug: FormData | string, reviewIdOpt?: string) {
  return requireReviewAccess(formDataOrSlug, {
    reviewId: reviewIdOpt,
    actionLabel: "modify review searches and studies",
  });
}

function refreshAll(basePath: string, reviewId: string, groupId: string) {
  refreshReviewLayout(basePath, reviewId);
  revalidatePath(`${basePath}/groups/${groupId}/library`);
  revalidatePath(`${basePath}/library`);
}

// Allocate a unique citationKey within (tenantId, groupId) given an existing taken Set
function allocateLocalKey(takenKeys: Set<string>, wanted: string): string {
  const base = cleanCitationKey(wanted) || "ref";
  if (!takenKeys.has(base.toLowerCase())) {
    takenKeys.add(base.toLowerCase());
    return base;
  }
  for (const ch of "abcdefghijklmnopqrstuvwxyz") {
    const candidate = `${base}${ch}`;
    if (!takenKeys.has(candidate.toLowerCase())) {
      takenKeys.add(candidate.toLowerCase());
      return candidate;
    }
  }
  for (let i = 2; i < 9999; i++) {
    const candidate = `${base}${i}`;
    if (!takenKeys.has(candidate.toLowerCase())) {
      takenKeys.add(candidate.toLowerCase());
      return candidate;
    }
  }
  const fallback = `${base}-${Date.now().toString(36)}`;
  takenKeys.add(fallback.toLowerCase());
  return fallback;
}

// ---------------- LOG A SEARCH (§20–21) ----------------

const SearchSchema = z.object({
  phase: z.enum(REVIEW_SEARCH_PHASES),
  databaseName: z.string().trim().min(2, "Enter a database name").max(100),
  queryString: z.string().trim().min(2, "Enter the exact search string").max(4000),
  filtersNote: z.string().trim().max(1000),
  searchedAt: z.string().max(40),
  recordsRetrieved: z.coerce.number().int().min(0, "Must be 0 or more").max(1_000_000),
  duplicatesRemoved: z.coerce.number().int().min(0, "Must be 0 or more").max(1_000_000),
  pilotCheckNote: z.string().trim().max(1000),
});

export async function addReviewSearch(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    phase: String(formData.get("phase") ?? "formal"),
    databaseName: String(formData.get("databaseName") ?? ""),
    queryString: String(formData.get("queryString") ?? ""),
    filtersNote: String(formData.get("filtersNote") ?? ""),
    searchedAt: String(formData.get("searchedAt") ?? ""),
    recordsRetrieved: String(formData.get("recordsRetrieved") ?? "0"),
    duplicatesRemoved: String(formData.get("duplicatesRemoved") ?? "0"),
    pilotCheckNote: String(formData.get("pilotCheckNote") ?? ""),
  };
  const parsed = SearchSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;
  if (d.phase === "formal" && !review.protocolLockedAt)
    return { message: "Lock the protocol before logging formal searches.", values: raw };
  const automationRemoved = Number(formData.get("automationRemoved")),
    otherRemoved = Number(formData.get("otherRemoved"));
  const sourceType = formData.get("sourceType") === "register" ? "register" : "database";
  if (
    ![automationRemoved, otherRemoved].every((n) => Number.isInteger(n) && n >= 0) ||
    d.duplicatesRemoved + automationRemoved + otherRemoved > d.recordsRetrieved
  )
    return { message: "Pre-screen removals cannot exceed records retrieved.", values: raw };
  const optional = (key: string, max = 250) =>
    String(formData.get(key) ?? "")
      .trim()
      .slice(0, max) || null;
  const source = optional("searchId");
  const edit = source && formData.get("intent") === "edit";
  const [existing] = source
    ? await db
        .select()
        .from(reviewSearches)
        .where(
          and(
            eq(reviewSearches.id, source),
            eq(reviewSearches.reviewId, review.id),
            eq(reviewSearches.tenantId, ctx.tenant.id),
          ),
        )
    : [];
  if (source && !existing) return { message: "Search not found." };
  if (edit && existing?.phase !== d.phase) return { message: "Use a new search to change the phase." };
  const coverageFrom = optional("coverageFrom", 10),
    coverageTo = optional("coverageTo", 10);
  if (coverageFrom && coverageTo && coverageFrom > coverageTo)
    return { message: "Coverage end must follow its start.", values: raw };

  let concepts: ReviewSearchConcept[] = [];
  const conceptsRaw = String(formData.get("conceptsJson") ?? "").trim();
  if (conceptsRaw) {
    try {
      const json = JSON.parse(conceptsRaw);
      if (Array.isArray(json)) {
        concepts = json
          .slice(0, 20)
          .filter((c) => c && typeof c.concept === "string" && Array.isArray(c.synonyms))
          .map((c) => ({
            concept: String(c.concept).trim().slice(0, 80),
            synonyms: (c.synonyms as unknown[])
              .map((s) => String(s).trim().slice(0, 120))
              .filter(Boolean)
              .slice(0, 30),
          }))
          .filter((c) => c.concept || c.synonyms.length > 0);
      }
    } catch {
      concepts = [];
    }
  }

  const searchedDate = parseDateInput(d.searchedAt) ?? new Date();

  await db.transaction(async (tx) => {
    const fields = {
      automationRemoved,
      otherRemoved,
      sourceType,
      platform: optional("platform"),
      pressNote: optional("pressNote", 1000),
      coverageFrom,
      coverageTo,
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      phase: d.phase,
      databaseName: d.databaseName,
      queryString: d.queryString,
      concepts,
      filtersNote: d.filtersNote || null,
      searchedAt: searchedDate,
      recordsRetrieved: d.recordsRetrieved,
      duplicatesRemoved: d.duplicatesRemoved,
      pilotCheckNote: d.pilotCheckNote || null,
    };
    if (edit && existing)
      await tx
        .update(reviewSearches)
        .set(fields)
        .where(and(eq(reviewSearches.id, existing.id), eq(reviewSearches.reviewId, review.id)));
    else {
      const [{ maxRun }] = await tx
        .select({ maxRun: sql<number>`coalesce(max(${reviewSearches.runNumber}), 0)` })
        .from(reviewSearches)
        .where(
          and(
            eq(reviewSearches.tenantId, ctx.tenant.id),
            eq(reviewSearches.reviewId, review.id),
            sql`lower(${reviewSearches.databaseName}) = lower(${d.databaseName})`,
          ),
        );
      await tx
        .insert(reviewSearches)
        .values({ ...fields, runNumber: Number(maxRun) + 1, parentSearchId: source, createdById: ctx.user.id });
    }
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${edit ? "edited" : "logged"} ${d.phase} search on ${d.databaseName} (${d.recordsRetrieved} records)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `${edit ? "Updated" : "Logged"} ${d.databaseName} search` };
}

export async function deleteReviewSearch(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const searchId = String(formData.get("searchId") ?? "");

  const [existing] = await db
    .select({ id: reviewSearches.id, phase: reviewSearches.phase, databaseName: reviewSearches.databaseName })
    .from(reviewSearches)
    .where(
      and(
        eq(reviewSearches.id, searchId),
        eq(reviewSearches.reviewId, review.id),
        eq(reviewSearches.tenantId, ctx.tenant.id),
      ),
    );
  if (!existing) return { message: "Search log entry not found." };

  if (existing.phase === "formal") {
    const [linked] = await db
      .select({ id: reviewStudies.id })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.sourceSearchId, existing.id),
        ),
      )
      .limit(1);
    if (linked) {
      return {
        message:
          "Cannot delete a formal search that still has linked studies. Remove those studies first so PRISMA identification counts stay accurate.",
      };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewSearches)
      .where(
        and(
          eq(reviewSearches.id, existing.id),
          eq(reviewSearches.reviewId, review.id),
          eq(reviewSearches.tenantId, ctx.tenant.id),
        ),
      );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted search log entry for ${existing.databaseName}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: "Search entry deleted" };
}

// ---------------- BATCH IMPORT, DRAFT QUEUE & CONSERVATIVE DEDUPLICATION ----------------

export type ReviewImportPreview = {
  error?: string;
  success?: string;
  batchId?: string;
  total?: number;
  freshCount?: number;
  duplicateCount?: number;
  summary?: DraftBatchCounts;
  classifiedRecords?: ImportBatchRecord[];
  entries?: {
    citationKey: string;
    title: string;
    year: number | null;
    authors: string | null;
    doi: string | null;
    duplicateReason: string | null;
    matchedTitle?: string;
  }[];
};

const FormatSchema = z.enum(["bibtex", "ris", "csv", "nbib", "wos"]);
const ResolutionSchema = z.enum([
  "auto_new",
  "auto_link_formal",
  "auto_promote_exploratory",
  "same_paper",
  "related_versions",
  "keep_separate",
  "decide_later",
]);

type DbOrTx = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

async function recordStudySource(
  tx: DbOrTx,
  input: {
    tenantId: string;
    reviewId: string;
    studyId: string;
    searchId?: string | null;
    importBatchId?: string | null;
    discoveryMethod: (typeof REVIEW_DISCOVERY_METHODS)[number];
    sourceLabel?: string | null;
    externalIdentifier?: string | null;
    matchKind: "initial" | "exact_doi_linked" | "confirmed_duplicate" | "exploratory_promoted" | "related_version";
    addedById: string;
  },
) {
  if (input.searchId) {
    const [existing] = await tx
      .select({ id: reviewStudySources.id })
      .from(reviewStudySources)
      .where(
        and(
          eq(reviewStudySources.tenantId, input.tenantId),
          eq(reviewStudySources.reviewId, input.reviewId),
          eq(reviewStudySources.studyId, input.studyId),
          eq(reviewStudySources.searchId, input.searchId),
        ),
      )
      .limit(1);
    if (existing) return;
  }
  await tx.insert(reviewStudySources).values({
    tenantId: input.tenantId,
    reviewId: input.reviewId,
    studyId: input.studyId,
    searchId: input.searchId ?? null,
    importBatchId: input.importBatchId ?? null,
    discoveryMethod: input.discoveryMethod,
    sourceLabel: input.sourceLabel?.slice(0, 160) ?? null,
    externalIdentifier: input.externalIdentifier?.slice(0, 200) ?? null,
    matchKind: input.matchKind,
    addedById: input.addedById,
  });
}

async function loadExistingStudySnapshots(
  tenantId: string,
  reviewId: string,
  executor: DbOrTx = db,
): Promise<ExistingStudySnapshot[]> {
  const [rows, sourceCounts] = await Promise.all([
    executor
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        title: libraryReferences.title,
        authors: libraryReferences.authors,
        year: libraryReferences.year,
        venue: libraryReferences.venue,
        doi: libraryReferences.doi,
        pdfFileName: reviewStudies.pdfFileName,
        reportGroup: reviewStudies.reportGroup,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, reviewId))),
    executor
      .select({ studyId: reviewStudySources.studyId, count: sql<number>`count(*)` })
      .from(reviewStudySources)
      .where(and(eq(reviewStudySources.tenantId, tenantId), eq(reviewStudySources.reviewId, reviewId)))
      .groupBy(reviewStudySources.studyId),
  ]);
  const countsMap = new Map(sourceCounts.map((s) => [s.studyId, Number(s.count)]));
  return rows.map((r) => ({
    ...r,
    sourceCount: Math.max(1, countsMap.get(r.id) ?? 0),
  }));
}

function legacyDuplicateReason(rec: ImportBatchRecord): string | null {
  if (rec.classification === "exact_formal_doi") return "Duplicate DOI";
  if (rec.classification === "exploratory_match") return "Exploratory match (will send to screening)";
  if (rec.classification === "related_version_candidate") return "Related version candidate";
  if (rec.classification === "uncertain_duplicate") return "Possible duplicate";
  if (rec.classification === "invalid_metadata") return "Invalid metadata";
  return null;
}

export async function previewReviewImport(
  tenantSlug: string,
  reviewId: string,
  formatRaw: string,
  text: string,
  targetPoolRaw?: string,
): Promise<ReviewImportPreview> {
  const { ctx, access } = await loadReview(tenantSlug, reviewId);
  const { review } = access;

  const formatParsed = FormatSchema.safeParse(formatRaw);
  if (!formatParsed.success) return { error: "Choose BibTeX, RIS, CSV, NBIB, or TSV format." };
  if (typeof text !== "string" || !text.trim()) return { error: "Paste or upload bibliographic records first." };
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) return { error: "The file is bigger than 4 MB." };

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };

  const parsed = parseImportLenient(formatParsed.data as ImportFormat, text);
  if (!parsed.ok) return { error: parsed.error };

  const targetPool: "formal" | "exploratory" =
    targetPoolRaw === "exploratory" ? "exploratory" : targetPoolRaw === "formal" ? "formal" : review.protocolLockedAt ? "formal" : "exploratory";

  const existing = await loadExistingStudySnapshots(ctx.tenant.id, review.id);
  const classifiedRecords = classifyImportRecords(parsed.entries, existing, targetPool);
  const summary = summarizeClassifiedRecords(classifiedRecords);

  return {
    total: classifiedRecords.length,
    freshCount: summary.newCount + summary.exploratoryMatchCount,
    duplicateCount: summary.exactFormalCount + summary.uncertainTotal,
    summary,
    classifiedRecords,
    entries: classifiedRecords.map((rec) => ({
      matchedTitle: rec.matchedTitle ?? undefined,
      citationKey: rec.citationKey,
      title: rec.title || "(missing title)",
      year: rec.year,
      authors: rec.authors,
      doi: rec.doi,
      duplicateReason: legacyDuplicateReason(rec),
    })),
  };
}

async function executeReleaseRecords(input: {
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0];
  tenantId: string;
  userId: string;
  canManage: boolean;
  reviewId: string;
  groupId: string;
  pool: "formal" | "exploratory";
  discoveryMethod: (typeof REVIEW_DISCOVERY_METHODS)[number];
  validSearch: { id: string; phase: "exploratory" | "formal"; databaseName: string; runNumber: number } | null;
  importBatchId?: string | null;
  isReview: boolean;
  isFoundational: boolean;
  isPrimary: boolean;
  records: ImportBatchRecord[];
}) {
  const { tx, tenantId, userId, canManage, reviewId, groupId, pool, discoveryMethod, validSearch, importBatchId, records } =
    input;
  const isReview = !!input.isReview;
  const isFoundational = !!input.isFoundational;
  const isPrimary = !!input.isPrimary || (!isReview && !isFoundational);
  const sourceLabel = validSearch ? `${validSearch.databaseName} · Run #${validSearch.runNumber}` : null;

  const groupRefs = await tx
    .select({ id: libraryReferences.id, key: libraryReferences.citationKey, doi: libraryReferences.doi })
    .from(libraryReferences)
    .where(and(eq(libraryReferences.tenantId, tenantId), eq(libraryReferences.groupId, groupId)));

  const takenKeys = new Set(groupRefs.map((r) => r.key.toLowerCase()));
  const existingStudyRefRows = await tx
    .select({ referenceId: reviewStudies.referenceId, doi: libraryReferences.doi, paperCode: reviewStudies.paperCode })
    .from(reviewStudies)
    .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
    .where(and(eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, reviewId)));
  const existingStudyRefIds = new Set(existingStudyRefRows.map((r) => r.referenceId));
  const refIdByDoi = new Map<string, string>();
  for (const r of groupRefs) {
    const d = normalizeDoi(r.doi)?.toLowerCase();
    if (d) refIdByDoi.set(d, r.id);
  }

  const newEntriesCount = records.filter(
    (r) =>
      r.classification !== "invalid_metadata" &&
      (r.resolution === "auto_new" || r.resolution === "keep_separate" || r.resolution === "related_versions"),
  ).length;
  const codes = newEntriesCount > 0 ? await nextPaperCodes(reviewId, newEntriesCount, tx) : [];
  let codeCursor = 0;

  let addedNew = 0;
  let linkedExisting = 0;
  let promotedExploratory = 0;
  let formalDuplicateCount = 0;
  let retrievedInBatch = 0;
  const createdStudyByBatchIdx = new Map<number, { id: string; paperCode: string; pool: "formal" | "exploratory" }>();

  for (const rec of records) {
    if (rec.classification === "invalid_metadata") continue;
    retrievedInBatch++;

    // Resolve batch-internal match IDs (e.g. "__batch__:0")
    let matchedId = rec.matchedStudyId;
    if (matchedId?.startsWith("__batch__:")) {
      const refIdx = Number.parseInt(matchedId.split(":")[1] ?? "-1", 10);
      matchedId = createdStudyByBatchIdx.get(refIdx)?.id ?? null;
    }

    const isSameOrLink =
      rec.resolution === "auto_link_formal" ||
      rec.resolution === "auto_promote_exploratory" ||
      rec.resolution === "same_paper";

    if (isSameOrLink && matchedId) {
      const [matchedStudy] = await tx
        .select()
        .from(reviewStudies)
        .where(
          and(
            eq(reviewStudies.id, matchedId),
            eq(reviewStudies.tenantId, tenantId),
            eq(reviewStudies.reviewId, reviewId),
          ),
        );
      if (matchedStudy) {
        if (rec.mergeMissing) {
          if (!matchedStudy.abstract && rec.abstract) {
            await tx.update(reviewStudies).set({ abstract: rec.abstract }).where(eq(reviewStudies.id, matchedStudy.id));
          }
          if (rec.doi && canManage) {
            await tx
              .update(libraryReferences)
              .set({ doi: rec.doi })
              .where(
                and(
                  eq(libraryReferences.id, matchedStudy.referenceId),
                  eq(libraryReferences.groupId, groupId),
                  eq(libraryReferences.tenantId, tenantId),
                  sql`${libraryReferences.doi} is null`,
                ),
              );
          }
        }

        if (matchedStudy.pool === "exploratory" && pool === "formal") {
          // Promote exploratory paper into formal screening queue while preserving id, paperCode, PDFs, notes!
          await tx
            .update(reviewStudies)
            .set({
              pool: "formal",
              sourceSearchId: validSearch?.id ?? matchedStudy.sourceSearchId,
              finalDecision: "pending",
              screeningStage: "title_abstract",
              readingStatus: "not_screened",
              fullTextStatus: "unknown",
              exclusionCriterionId: null,
              exclusionReason: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(reviewStudies.id, matchedStudy.id),
                eq(reviewStudies.tenantId, tenantId),
                eq(reviewStudies.reviewId, reviewId),
              ),
            );
          await recordStudySource(tx, {
            tenantId,
            reviewId,
            studyId: matchedStudy.id,
            searchId: validSearch?.id ?? null,
            importBatchId,
            discoveryMethod,
            sourceLabel,
            externalIdentifier: rec.doi,
            matchKind: "exploratory_promoted",
            addedById: userId,
          });
          promotedExploratory++;
        } else {
          await recordStudySource(tx, {
            tenantId,
            reviewId,
            studyId: matchedStudy.id,
            searchId: validSearch?.id ?? null,
            importBatchId,
            discoveryMethod,
            sourceLabel,
            externalIdentifier: rec.doi,
            matchKind: rec.classification === "exact_formal_doi" ? "exact_doi_linked" : "confirmed_duplicate",
            addedById: userId,
          });
          linkedExisting++;
          if (pool === "formal") formalDuplicateCount++;
        }
        continue;
      }
    }

    // Create new study (auto_new, keep_separate, or related_versions)
    let reportGroup: string | null = null;
    if (rec.resolution === "related_versions" && matchedId) {
      const [matchedStudy] = await tx
        .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, reportGroup: reviewStudies.reportGroup })
        .from(reviewStudies)
        .where(
          and(
            eq(reviewStudies.id, matchedId),
            eq(reviewStudies.tenantId, tenantId),
            eq(reviewStudies.reviewId, reviewId),
          ),
        );
      if (matchedStudy) {
        reportGroup = matchedStudy.reportGroup || `GRP-${matchedStudy.paperCode}`;
        if (!matchedStudy.reportGroup) {
          await tx
            .update(reviewStudies)
            .set({ reportGroup, updatedAt: new Date() })
            .where(eq(reviewStudies.id, matchedStudy.id));
        }
      }
    }

    const normDoi = normalizeDoi(rec.doi)?.toLowerCase() ?? null;
    const forceSeparateRef = rec.resolution === "keep_separate" || rec.resolution === "related_versions";
    const candidateRefId = normDoi ? refIdByDoi.get(normDoi) : undefined;
    let referenceId =
      candidateRefId && !(forceSeparateRef && existingStudyRefIds.has(candidateRefId))
        ? candidateRefId
        : undefined;
    if (!referenceId) {
      const key = allocateLocalKey(
        takenKeys,
        rec.citationKey || makeCitationKey(rec.authors, rec.year, rec.title),
      );
      const [newRef] = await tx
        .insert(libraryReferences)
        .values({
          tenantId,
          groupId,
          citationKey: key,
          entryType: rec.entryType,
          title: rec.title,
          authors: rec.authors,
          year: rec.year,
          venue: rec.venue,
          volume: rec.volume,
          pages: rec.pages,
          doi: rec.doi,
          url: rec.url,
          bibtexRaw: rec.bibtexRaw,
          addedById: userId,
        })
        .returning({ id: libraryReferences.id });
      referenceId = newRef.id;
      if (normDoi && !forceSeparateRef) refIdByDoi.set(normDoi, referenceId);
    }

    if (!forceSeparateRef) {
      const [existingLink] = await tx
        .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, pool: reviewStudies.pool })
        .from(reviewStudies)
        .where(and(eq(reviewStudies.reviewId, reviewId), eq(reviewStudies.referenceId, referenceId)));
      if (existingLink) {
        await recordStudySource(tx, {
          tenantId,
          reviewId,
          studyId: existingLink.id,
          searchId: validSearch?.id ?? null,
          importBatchId,
          discoveryMethod,
          sourceLabel,
          externalIdentifier: rec.doi,
          matchKind: "exact_doi_linked",
          addedById: userId,
        });
        linkedExisting++;
        if (pool === "formal") formalDuplicateCount++;
        continue;
      }
    }
    existingStudyRefIds.add(referenceId);

    const paperCode = codes[codeCursor++] ?? `P${Date.now().toString(36).slice(-4)}`;
    const [createdStudy] = await tx
      .insert(reviewStudies)
      .values({
        tenantId,
        reviewId,
        referenceId,
        paperCode,
        reportGroup,
        pool,
        sourceSearchId: validSearch?.id ?? null,
        discoveryMethod,
        isReview,
        isFoundational,
        isPrimary,
        abstract: rec.abstract,
        readingStatus: pool === "exploratory" ? "background_only" : "not_screened",
        screeningStage: "title_abstract",
        finalDecision: pool === "exploratory" ? "background_only" : "pending",
        fullTextStatus: "unknown",
        addedById: userId,
      })
      .returning({ id: reviewStudies.id });

    await recordStudySource(tx, {
      tenantId,
      reviewId,
      studyId: createdStudy.id,
      searchId: validSearch?.id ?? null,
      importBatchId,
      discoveryMethod,
      sourceLabel,
      externalIdentifier: rec.doi,
      matchKind: rec.resolution === "related_versions" ? "related_version" : "initial",
      addedById: userId,
    });
    createdStudyByBatchIdx.set(rec.index, { id: createdStudy.id, paperCode, pool });
    addedNew++;
  }

  if (validSearch && validSearch.phase === "formal" && pool === "formal" && discoveryMethod === "database") {
    const [{ linkedCount }] = await tx
      .select({ linkedCount: sql<number>`count(*)` })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.tenantId, tenantId),
          eq(reviewStudies.reviewId, reviewId),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.sourceSearchId, validSearch.id),
        ),
      );
    await tx
      .update(reviewSearches)
      .set({
        duplicatesRemoved: sql`${reviewSearches.duplicatesRemoved} + ${formalDuplicateCount}`,
        recordsRetrieved: sql`case when ${reviewSearches.recordsRetrieved} < (${Number(linkedCount)} + ${reviewSearches.duplicatesRemoved} + ${formalDuplicateCount} + ${reviewSearches.automationRemoved} + ${reviewSearches.otherRemoved}) then (${Number(linkedCount)} + ${reviewSearches.duplicatesRemoved} + ${formalDuplicateCount} + ${reviewSearches.automationRemoved} + ${reviewSearches.otherRemoved}) else (case when ${reviewSearches.recordsRetrieved} < ${retrievedInBatch} then ${retrievedInBatch} else ${reviewSearches.recordsRetrieved} end) end`,
      })
      .where(
        and(
          eq(reviewSearches.id, validSearch.id),
          eq(reviewSearches.reviewId, reviewId),
          eq(reviewSearches.tenantId, tenantId),
        ),
      );
  }

  return { addedNew, linkedExisting, promotedExploratory, formalDuplicateCount };
}

export async function saveImportBatchDraft(input: {
  tenantSlug: string;
  reviewId: string;
  format: string;
  fileName?: string;
  text: string;
  pool: string;
  sourceSearchId?: string;
  discoveryMethod: string;
  isReview: boolean;
  isFoundational: boolean;
  isPrimary: boolean;
}): Promise<ReviewImportPreview> {
  const { ctx, access } = await loadReview(input.tenantSlug, input.reviewId);
  const { review } = access;

  const formatParsed = FormatSchema.safeParse(input.format);
  const poolParsed = z.enum(REVIEW_STUDY_POOLS).safeParse(input.pool);
  const methodParsed = z.enum(REVIEW_DISCOVERY_METHODS).safeParse(input.discoveryMethod);
  if (!formatParsed.success || !poolParsed.success || !methodParsed.success) {
    return { error: "Invalid import options." };
  }
  if (typeof input.text !== "string" || !input.text.trim()) {
    return { error: "Paste or upload bibliographic records first." };
  }
  if (Buffer.byteLength(input.text, "utf8") > MAX_IMPORT_BYTES) {
    return { error: "The file is bigger than 4 MB." };
  }

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };

  let validSearchId: string | null = null;
  if (input.sourceSearchId) {
    const [searchRow] = await db
      .select({ id: reviewSearches.id })
      .from(reviewSearches)
      .where(
        and(
          eq(reviewSearches.id, input.sourceSearchId),
          eq(reviewSearches.reviewId, review.id),
          eq(reviewSearches.tenantId, ctx.tenant.id),
        ),
      );
    if (!searchRow) return { error: "The selected search log entry does not belong to this review." };
    validSearchId = searchRow.id;
  }

  const parsed = parseImportLenient(formatParsed.data, input.text);
  if (!parsed.ok) return { error: parsed.error };

  const existing = await loadExistingStudySnapshots(ctx.tenant.id, review.id);
  const records = classifyImportRecords(parsed.entries, existing, poolParsed.data);
  const summary = summarizeClassifiedRecords(records);

  const [batch] = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(reviewImportBatches)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        searchId: validSearchId,
        format: formatParsed.data,
        fileName: input.fileName?.trim().slice(0, 180) || null,
        pool: poolParsed.data,
        discoveryMethod: methodParsed.data,
        isReview: !!input.isReview,
        isFoundational: !!input.isFoundational,
        isPrimary: !!input.isPrimary || (!input.isReview && !input.isFoundational),
        status: "draft",
        records,
        totalCount: records.length,
        createdById: ctx.user.id,
      })
      .returning({ id: reviewImportBatches.id });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `saved draft import batch (${records.length} record${records.length === 1 ? "" : "s"})`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return inserted;
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return {
    batchId: batch.id,
    total: records.length,
    summary,
    success: `Saved ${records.length} record${records.length === 1 ? "" : "s"} to the draft import queue.`,
  };
}

export async function updateImportBatchDraft(input: {
  tenantSlug: string;
  reviewId: string;
  batchId: string;
  searchId?: string | null;
  pool?: string;
  discoveryMethod?: string;
  recordIndex?: number;
  resolution?: string;
  mergeMissing?: boolean;
  removeRecord?: boolean;
  editFields?: { title: string; year: string; authors: string; doi: string };
}): Promise<{ ok?: boolean; error?: string; success?: string }> {
  const { ctx, access } = await loadReview(input.tenantSlug, input.reviewId);
  const { review } = access;

  const [batch] = await db
    .select()
    .from(reviewImportBatches)
    .where(
      and(
        eq(reviewImportBatches.id, input.batchId),
        eq(reviewImportBatches.reviewId, review.id),
        eq(reviewImportBatches.tenantId, ctx.tenant.id),
        eq(reviewImportBatches.status, "draft"),
      ),
    );
  if (!batch) return { error: "Draft import batch not found." };

  let nextSearchId = batch.searchId;
  if (input.searchId !== undefined) {
    if (!input.searchId) {
      nextSearchId = null;
    } else {
      const [searchRow] = await db
        .select({ id: reviewSearches.id })
        .from(reviewSearches)
        .where(
          and(
            eq(reviewSearches.id, input.searchId),
            eq(reviewSearches.reviewId, review.id),
            eq(reviewSearches.tenantId, ctx.tenant.id),
          ),
        );
      if (!searchRow) return { error: "Selected search run does not belong to this review." };
      nextSearchId = searchRow.id;
    }
  }

  let nextPool = batch.pool;
  if (input.pool) {
    const parsed = z.enum(REVIEW_STUDY_POOLS).safeParse(input.pool);
    if (parsed.success) nextPool = parsed.data;
  }

  let nextMethod = batch.discoveryMethod;
  if (input.discoveryMethod) {
    const parsed = z.enum(REVIEW_DISCOVERY_METHODS).safeParse(input.discoveryMethod);
    if (parsed.success) nextMethod = parsed.data;
  }

  const nextRecords = [...batch.records];
  if (typeof input.recordIndex === "number") {
    const idx = nextRecords.findIndex((r) => r.index === input.recordIndex);
    if (idx === -1) return { error: "Record not found in draft batch." };

    if (input.removeRecord) {
      nextRecords.splice(idx, 1);
    } else {
      const current = { ...nextRecords[idx] };
      if (input.resolution) {
        const resParsed = ResolutionSchema.safeParse(input.resolution);
        if (!resParsed.success) return { error: "Invalid resolution choice." };
        current.resolution = resParsed.data as ImportRecordResolution;
      }
      if (typeof input.mergeMissing === "boolean") {
        current.mergeMissing = input.mergeMissing;
      }
      if (input.editFields) {
        const title = input.editFields.title.trim().slice(0, 500);
        const yearStr = input.editFields.year.trim();
        const year = yearStr ? Number.parseInt(yearStr, 10) : null;
        const authors = input.editFields.authors.trim().slice(0, 2000) || null;
        const doi = normalizeDoi(input.editFields.doi) ?? null;
        const validationErrors = validateImportRecordFields({
          title,
          year: Number.isNaN(year) ? 0 : year,
        });
        current.title = title;
        current.year = Number.isNaN(year) ? null : year;
        current.authors = authors;
        current.doi = doi;
        current.validationErrors = validationErrors;
        nextRecords[idx] = current;

        // Reclassify the edited record against current review studies so fixed DOIs/titles
        // update their duplicate/invalid status immediately instead of keeping stale flags.
        const existingStudies = await loadExistingStudySnapshots(ctx.tenant.id, review.id);
        const reclassified = classifyImportRecords(
          nextRecords.map((r) => ({
            citationKey: r.citationKey,
            entryType: r.entryType as ReferenceType,
            title: r.title,
            authors: r.authors,
            year: r.year,
            venue: r.venue,
            volume: r.volume,
            pages: r.pages,
            doi: r.doi,
            url: r.url,
            abstract: r.abstract,
            bibtexRaw: r.bibtexRaw,
          })),
          existingStudies,
          nextPool,
        )[idx];
        if (reclassified) {
          const mergedErrors = [...new Set([...(reclassified.validationErrors ?? []), ...(current.validationErrors ?? [])])];
          nextRecords[idx] = {
            ...current,
            classification: reclassified.classification,
            matchedStudyId: reclassified.matchedStudyId,
            matchedPaperCode: reclassified.matchedPaperCode,
            matchedTitle: reclassified.matchedTitle,
            matchedPool: reclassified.matchedPool,
            matchedYear: reclassified.matchedYear,
            matchedAuthors: reclassified.matchedAuthors,
            matchedDoi: reclassified.matchedDoi,
            matchedVenue: reclassified.matchedVenue,
            matchedHasPdf: reclassified.matchedHasPdf,
            matchedSourceCount: reclassified.matchedSourceCount,
            validationErrors: mergedErrors,
            resolution:
              reclassified.classification === "invalid_metadata"
                ? "decide_later"
                : current.resolution === "keep_separate" && reclassified.classification !== "new"
                  ? "keep_separate"
                  : reclassified.resolution,
          };
        }
      } else {
        nextRecords[idx] = current;
      }
    }
  }

  await db
    .update(reviewImportBatches)
    .set({
      searchId: nextSearchId,
      pool: nextPool,
      discoveryMethod: nextMethod,
      records: nextRecords,
      totalCount: nextRecords.length,
      updatedAt: new Date(),
    })
    .where(and(eq(reviewImportBatches.id, batch.id), eq(reviewImportBatches.tenantId, ctx.tenant.id)));

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { ok: true, success: "Draft batch updated" };
}

export async function releaseImportBatch(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const batchId = String(formData.get("batchId") ?? "");

  const outcome = await db.transaction(async (tx): Promise<{ ok: true; msg: string } | { ok: false; err: string }> => {
    const [batch] = await tx
      .select()
      .from(reviewImportBatches)
      .where(
        and(
          eq(reviewImportBatches.id, batchId),
          eq(reviewImportBatches.reviewId, review.id),
          eq(reviewImportBatches.tenantId, ctx.tenant.id),
          eq(reviewImportBatches.status, "draft"),
        ),
      );
    if (!batch) return { ok: false, err: "Draft import batch not found or already released." };

    let validSearch: { id: string; phase: "exploratory" | "formal"; databaseName: string; runNumber: number } | null =
      null;
    if (batch.searchId) {
      const [s] = await tx
        .select({
          id: reviewSearches.id,
          phase: reviewSearches.phase,
          databaseName: reviewSearches.databaseName,
          runNumber: reviewSearches.runNumber,
        })
        .from(reviewSearches)
        .where(
          and(
            eq(reviewSearches.id, batch.searchId),
            eq(reviewSearches.reviewId, review.id),
            eq(reviewSearches.tenantId, ctx.tenant.id),
          ),
        );
      validSearch = s ?? null;
    }

    const readiness = evaluateDraftBatchReadiness(
      { pool: batch.pool, discoveryMethod: batch.discoveryMethod, records: batch.records },
      {
        protocolLocked: !!review.protocolLockedAt,
        hasLinkedFormalSearch: validSearch?.phase === "formal",
      },
    );
    if (!readiness.canRelease) return { ok: false, err: readiness.blockers[0] };

    // Prevent "Keep separate" records from sharing an existing study's DOI in this review
    const existingSnapshots = await loadExistingStudySnapshots(ctx.tenant.id, review.id, tx);
    const existingByDoi = new Map<string, string>();
    for (const s of existingSnapshots) {
      const nd = normalizeDoi(s.doi)?.toLowerCase();
      if (nd) existingByDoi.set(nd, s.paperCode);
    }
    for (const rec of batch.records) {
      if (rec.classification === "invalid_metadata") continue;
      if (rec.resolution === "keep_separate") {
        const nd = normalizeDoi(rec.doi)?.toLowerCase();
        if (nd && existingByDoi.has(nd)) {
          return {
            ok: false,
            err: `Record #${rec.index + 1} shares DOI ${rec.doi} with existing study ${existingByDoi.get(nd)}. Correct or clear the DOI before keeping separate, or choose Confirm duplicate.`,
          };
        }
      }
    }

    const result = await executeReleaseRecords({
      tx,
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      canManage: access.canManage,
      reviewId: review.id,
      groupId: review.groupId,
      pool: batch.pool,
      discoveryMethod: batch.discoveryMethod,
      validSearch,
      importBatchId: batch.id,
      isReview: batch.isReview,
      isFoundational: batch.isFoundational,
      isPrimary: batch.isPrimary,
      records: batch.records,
    });

    await tx
      .update(reviewImportBatches)
      .set({
        status: "released",
        releasedNewCount: result.addedNew,
        releasedLinkedCount: result.linkedExisting,
        releasedPromotedCount: result.promotedExploratory,
        releasedById: ctx.user.id,
        releasedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(reviewImportBatches.id, batch.id), eq(reviewImportBatches.tenantId, ctx.tenant.id)));

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    const msg = `Released batch: ${result.addedNew} new${result.promotedExploratory ? `, ${result.promotedExploratory} exploratory sent to screening` : ""}${result.linkedExisting ? `, ${result.linkedExisting} duplicate source${result.linkedExisting === 1 ? "" : "s"} linked` : ""}.`;
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: msg.toLowerCase(),
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true, msg };
  });

  if (!outcome.ok) return { message: outcome.err };
  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: outcome.msg };
}

export async function discardImportBatch(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const batchId = String(formData.get("batchId") ?? "");

  await db
    .update(reviewImportBatches)
    .set({ status: "discarded", updatedAt: new Date() })
    .where(
      and(
        eq(reviewImportBatches.id, batchId),
        eq(reviewImportBatches.reviewId, review.id),
        eq(reviewImportBatches.tenantId, ctx.tenant.id),
        eq(reviewImportBatches.status, "draft"),
      ),
    );

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: "Draft import batch discarded." };
}

export async function commitReviewImport(input: {
  tenantSlug: string;
  reviewId: string;
  keep?: number[];
  merge?: boolean;
  resolutions?: Record<number, ImportRecordResolution>;
  format: string;
  fileName?: string;
  text: string;
  pool: string;
  sourceSearchId?: string;
  discoveryMethod: string;
  isReview: boolean;
  isFoundational: boolean;
  isPrimary: boolean;
}): Promise<ReviewImportPreview> {
  const { ctx, access } = await loadReview(input.tenantSlug, input.reviewId);
  const { review } = access;

  const formatParsed = FormatSchema.safeParse(input.format);
  const poolParsed = z.enum(REVIEW_STUDY_POOLS).safeParse(input.pool);
  const methodParsed = z.enum(REVIEW_DISCOVERY_METHODS).safeParse(input.discoveryMethod);
  if (!formatParsed.success || !poolParsed.success || !methodParsed.success) {
    return { error: "Invalid import options." };
  }
  if (poolParsed.data === "formal" && !review.protocolLockedAt)
    return { error: "Lock the protocol before importing formal studies." };
  if (typeof input.text !== "string" || !input.text.trim()) {
    return { error: "Paste or upload bibliographic records first." };
  }
  if (Buffer.byteLength(input.text, "utf8") > MAX_IMPORT_BYTES) {
    return { error: "The file is bigger than 4 MB." };
  }

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };

  let validSearch: { id: string; phase: "exploratory" | "formal"; databaseName: string; runNumber: number } | null =
    null;
  if (input.sourceSearchId) {
    const [searchRow] = await db
      .select({
        id: reviewSearches.id,
        phase: reviewSearches.phase,
        databaseName: reviewSearches.databaseName,
        runNumber: reviewSearches.runNumber,
      })
      .from(reviewSearches)
      .where(
        and(
          eq(reviewSearches.id, input.sourceSearchId),
          eq(reviewSearches.reviewId, review.id),
          eq(reviewSearches.tenantId, ctx.tenant.id),
        ),
      );
    if (!searchRow) return { error: "The selected search log entry does not belong to this review." };
    validSearch = searchRow;
  }

  if (poolParsed.data === "formal" && methodParsed.data === "database" && validSearch?.phase !== "formal") {
    return {
      error:
        "Link this formal database import to a documented formal search run first, or save it to the draft import queue.",
    };
  }

  const parsed = parseImportText(formatParsed.data, input.text);
  if (!parsed.ok) return { error: parsed.error };

  const existingSnapshots = await loadExistingStudySnapshots(ctx.tenant.id, review.id);
  const keepSet = new Set(Array.isArray(input.keep) ? input.keep : []);
  const classified = classifyImportRecords(parsed.entries, existingSnapshots, poolParsed.data).map((rec) => {
    const next = { ...rec, mergeMissing: input.merge === true };
    const override = input.resolutions?.[rec.index];
    if (override) {
      const ok = ResolutionSchema.safeParse(override);
      if (ok.success) next.resolution = ok.data as ImportRecordResolution;
    } else if (keepSet.has(rec.index) && rec.classification !== "exact_formal_doi" && rec.classification !== "invalid_metadata") {
      next.resolution = "keep_separate";
    } else if (rec.resolution === "decide_later" && rec.classification !== "invalid_metadata") {
      // Direct commit without explicit draft review defaults uncertain matches conservatively to same_paper only if explicitly merged; otherwise require review via draft queue.
      return next;
    }
    return next;
  });

  const unresolved = classified.filter(
    (r) =>
      (r.classification === "uncertain_duplicate" || r.classification === "related_version_candidate") &&
      r.resolution === "decide_later",
  );
  if (unresolved.length > 0) {
    return {
      error: `Review ${unresolved.length} uncertain duplicate or related-version match${unresolved.length === 1 ? "" : "es"} before importing, or save to the draft import queue.`,
    };
  }

  const result = await db.transaction(async (tx) => {
    const outcome = await executeReleaseRecords({
      tx,
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      canManage: access.canManage,
      reviewId: review.id,
      groupId: review.groupId,
      pool: poolParsed.data,
      discoveryMethod: methodParsed.data,
      validSearch,
      isReview: input.isReview,
      isFoundational: input.isFoundational,
      isPrimary: input.isPrimary,
      records: classified,
    });

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `imported ${outcome.addedNew} ${poolParsed.data} stud${outcome.addedNew === 1 ? "y" : "ies"}${outcome.promotedExploratory ? ` (${outcome.promotedExploratory} exploratory sent to screening)` : ""} (${outcome.linkedExisting} duplicate${outcome.linkedExisting === 1 ? "" : "s"} linked)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return outcome;
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  const parts = [`Imported ${result.addedNew} stud${result.addedNew === 1 ? "y" : "ies"}`];
  if (result.promotedExploratory > 0) {
    parts.push(`${result.promotedExploratory} exploratory sent to screening`);
  }
  if (result.linkedExisting > 0) {
    parts.push(`skipped ${result.linkedExisting} duplicate${result.linkedExisting === 1 ? "" : "s"}`);
  }
  return {
    total: classified.length,
    freshCount: result.addedNew + result.promotedExploratory,
    duplicateCount: result.linkedExisting,
    success: `${parts.join(", ")}.`,
  };
}

// ---------------- ADD FROM GROUP LIBRARY ----------------

export async function addStudyFromLibrary(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const referenceIds = [...new Set(formData.getAll("referenceId").map(String))];
  if (referenceIds.length > 50) return { message: "Select up to 50 references at once." };
  const referenceId = referenceIds[0];
  const poolParsed = z.enum(REVIEW_STUDY_POOLS).safeParse(String(formData.get("pool") ?? "formal"));
  const methodParsed = z.enum(REVIEW_DISCOVERY_METHODS).safeParse(String(formData.get("discoveryMethod") ?? "manual"));
  if (!referenceId || !poolParsed.success || !methodParsed.success) {
    return { message: "Choose a valid reference, pool, and discovery method." };
  }

  if (poolParsed.data === "formal" && !review.protocolLockedAt)
    return { message: "Lock the protocol before adding formal studies." };
  for (const referenceId of referenceIds) {
    const validRef = await validateReviewReferenceLink(ctx.tenant.id, review.groupId, referenceId);
    if (!validRef) {
      return denyAccess(ctx.user, "link cross-group or cross-tenant reference to review", ctx.tenant.id);
    }

    const [dup] = await db
      .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.referenceId, referenceId)));
    if (dup) return { message: `That reference is already in this review (${dup.paperCode}).` };
  }
  const isReview = formData.get("isReview") === "on";
  const isFoundational = formData.get("isFoundational") === "on";
  const isPrimary = formData.get("isPrimary") === "on" || (!isReview && !isFoundational);

  const code = await db.transaction(async (tx) => {
    const codes = await nextPaperCodes(review.id, referenceIds.length, tx);
    for (const [index, referenceId] of referenceIds.entries()) {
      const paperCode = codes[index];
      const [inserted] = await tx
        .insert(reviewStudies)
        .values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          referenceId,
          paperCode,
          pool: poolParsed.data,
          discoveryMethod: methodParsed.data,
          isReview,
          isFoundational,
          isPrimary,
          readingStatus: poolParsed.data === "exploratory" ? "background_only" : "not_screened",
          finalDecision: poolParsed.data === "exploratory" ? "background_only" : "pending",
          addedById: ctx.user.id,
        })
        .returning({ id: reviewStudies.id });
      await recordStudySource(tx, {
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId: inserted.id,
        discoveryMethod: methodParsed.data,
        sourceLabel: "Group reference library",
        matchKind: "initial",
        addedById: ctx.user.id,
      });
    }
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added studies ${codes.join(", ")} from group library`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return codes.join(", ");
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `Added ${code} to ${poolParsed.data} pool` };
}

// ---------------- STUDY POOL MANAGEMENT ----------------

export async function promoteExploratoryToFormal(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before promoting studies." };
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, pool: reviewStudies.pool })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };
  if (study.pool === "formal") return { message: "Study is already in the formal pool." };

  // Guide §11 guardrail: promoted exploratory studies MUST go through formal screening
  await db.transaction(async (tx) => {
    await tx
      .update(reviewStudies)
      .set({
        pool: "formal",
        finalDecision: "pending",
        screeningStage: "title_abstract",
        readingStatus: "not_screened",
        fullTextStatus: "unknown",
        exclusionCriterionId: null,
        exclusionReason: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    await recordStudySource(tx, {
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      discoveryMethod: "manual",
      sourceLabel: "Promoted from exploratory pool",
      matchKind: "exploratory_promoted",
      addedById: ctx.user.id,
    });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `moved ${study.paperCode} from exploratory to formal pool (reset to pending screening)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `${study.paperCode} moved to formal pool (pending screening)` };
}

export async function updateStudyCategories(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const isReview = formData.get("isReview") === "on";
  const isFoundational = formData.get("isFoundational") === "on";
  const isPrimary = formData.get("isPrimary") === "on";
  if (!isReview && !isFoundational && !isPrimary) {
    return { message: "Select at least one category (Review, Foundational, or Primary)." };
  }

  await db
    .update(reviewStudies)
    .set({
      isReview,
      isFoundational,
      isPrimary,
      reportGroup:
        String(formData.get("reportGroup") ?? "")
          .trim()
          .slice(0, 80) || null,
      updatedAt: new Date(),
    })
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: "Categories updated" };
}

export async function removeStudy(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, pdfFilePath: reviewStudies.pdfFilePath })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };

  const history = await db.select().from(studyPdfHistory).where(eq(studyPdfHistory.studyId, study.id));
  await db.transaction(async (tx) => {
    const impact = await flagImpactedFindingsForStudy(tx, {
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      reason: `Study ${study.paperCode} was removed from the review`,
    });
    const answerRows = await tx
      .select({ id: reviewAnswers.id, studyIds: reviewAnswers.studyIds })
      .from(reviewAnswers)
      .where(eq(reviewAnswers.reviewId, review.id));
    for (const ans of answerRows) {
      if (ans.studyIds.includes(study.id)) {
        await tx
          .update(reviewAnswers)
          .set({ studyIds: ans.studyIds.filter((sid) => sid !== study.id) })
          .where(eq(reviewAnswers.id, ans.id));
      }
    }
    await tx
      .delete(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed study ${study.paperCode} from review${impact.flaggedFindingIds.length > 0 ? ` (${impact.flaggedFindingIds.length} finding${impact.flaggedFindingIds.length === 1 ? "" : "s"} flagged for review)` : ""}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  await Promise.allSettled(history.map(v=>deleteFile(v.path)));
  if (study.pdfFilePath) {
    await deleteFile(study.pdfFilePath);
  }

  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `Removed ${study.paperCode}` };
}

export async function confirmSearchesComplete(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) {
    return { message: "Lock the formal protocol before confirming formal searches complete." };
  }
  const [searches, draftBatches, studiesRows] = await Promise.all([
    db
      .select({
        id: reviewSearches.id,
        phase: reviewSearches.phase,
        databaseName: reviewSearches.databaseName,
        queryString: reviewSearches.queryString,
        filtersNote: reviewSearches.filtersNote,
        platform: reviewSearches.platform,
        coverageFrom: reviewSearches.coverageFrom,
        coverageTo: reviewSearches.coverageTo,
        sourceType: reviewSearches.sourceType,
        searchedAt: reviewSearches.searchedAt,
        recordsRetrieved: reviewSearches.recordsRetrieved,
        duplicatesRemoved: reviewSearches.duplicatesRemoved,
        automationRemoved: reviewSearches.automationRemoved,
        otherRemoved: reviewSearches.otherRemoved,
      })
      .from(reviewSearches)
      .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, review.id))),
    db
      .select({ id: reviewImportBatches.id })
      .from(reviewImportBatches)
      .where(
        and(
          eq(reviewImportBatches.tenantId, ctx.tenant.id),
          eq(reviewImportBatches.reviewId, review.id),
          eq(reviewImportBatches.status, "draft"),
        ),
      ),
    db
      .select({
        id: reviewStudies.id,
        reportGroup: reviewStudies.reportGroup,
        pool: reviewStudies.pool,
        discoveryMethod: reviewStudies.discoveryMethod,
        screeningStage: reviewStudies.screeningStage,
        finalDecision: reviewStudies.finalDecision,
        fullTextStatus: reviewStudies.fullTextStatus,
        exclusionCriterionId: reviewStudies.exclusionCriterionId,
        exclusionReason: reviewStudies.exclusionReason,
      })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id))),
  ]);
  const formalSearches = searches.filter((s) => s.phase === "formal");
  if (formalSearches.length === 0) {
    return { message: "Log at least one formal search run (including 0-hit searches if applicable) before confirming." };
  }
  if (draftBatches.length > 0) {
    return {
      message: `Release or discard ${draftBatches.length} draft import batch${draftBatches.length === 1 ? "" : "es"} before confirming searches complete.`,
    };
  }
  const totalRetrieved = formalSearches.reduce((sum, s) => sum + Math.max(0, s.recordsRetrieved), 0);
  const prismaCounts = computePrismaCounts(searches, studiesRows, new Map());
  const prismaReconciliation = reconcilePrismaCounts(prismaCounts, formalSearches);
  const dbBalance = prismaReconciliation.checks.find((c) => c.key === "db_identification_balance");
  const dbRemovedPreScreening =
    prismaCounts.dbDuplicatesRemoved + prismaCounts.automationRemoved + prismaCounts.otherRemoved;
  const expectedDbScreened = Math.max(0, prismaCounts.dbRecordsIdentified - dbRemovedPreScreening);
  if (dbBalance && !dbBalance.passed) {
    return {
      message: `Cannot confirm searches complete: ${dbBalance.detail}. Import missing records or reconcile pre-screening removal counts.`,
    };
  }
  const signature = sha256(
    buildSearchesConfirmationPayload({
      plannedDatabases: review.plannedDatabases,
      formalSearches,
      draftImportBatchesCount: 0,
    }),
  );
  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        searchesConfirmedAt: new Date(),
        searchesConfirmedById: ctx.user.id,
        searchesConfirmedSignature: signature,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action:
          totalRetrieved === 0
            ? `confirmed formal searches complete (0 hits across ${formalSearches.length} run${formalSearches.length === 1 ? "" : "s"})`
            : expectedDbScreened === 0
              ? `confirmed formal searches complete (${formalSearches.length} run${formalSearches.length === 1 ? "" : "s"}, ${totalRetrieved} retrieved, ${dbRemovedPreScreening} removed pre-screening, 0 to screen)`
              : `confirmed formal searches complete (${formalSearches.length} run${formalSearches.length === 1 ? "" : "s"}, ${totalRetrieved} retrieved)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });
  refreshAll(ctx.basePath, review.id, review.groupId);
  return {
    success:
      totalRetrieved === 0
        ? "Searches confirmed complete (0 retrieved records documented)"
        : expectedDbScreened === 0
          ? "Searches confirmed complete (all retrieved records removed pre-screening)"
          : "Planned searches confirmed complete",
  };
}

// ---------------- OPENALEX CITATION DISCOVERY (Phase 5) ----------------

export type OpenAlexPreviewState =
  | {
      message?: string;
      success?: string;
      direction?: CitationDirection;
      seedStudyId?: string;
      seedDoi?: string;
      page?: number;
      total?: number;
      items?: (ImportedRecord & { duplicateReason: string | null })[];
    }
  | undefined;

export async function discoverOpenAlexCitations(
  _prev: OpenAlexPreviewState,
  formData: FormData,
): Promise<OpenAlexPreviewState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const limit = await rateLimit("openalexLookup", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };

  const direction: CitationDirection =
    String(formData.get("direction") ?? "backward") === "forward" ? "forward" : "backward";
  const seedStudyId = String(formData.get("seedStudyId") ?? "").trim();
  const manualDoi = String(formData.get("doi") ?? "").trim();

  let targetDoi = manualDoi;
  let validatedSeedId = "";
  if (seedStudyId) {
    if (!(await validateReviewStudyLink(ctx.tenant.id, review.id, seedStudyId))) {
      return { message: "Selected seed study does not belong to this review." };
    }
    const [seed] = await db
      .select({ doi: libraryReferences.doi })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.id, seedStudyId), eq(reviewStudies.tenantId, ctx.tenant.id)));
    if (!seed?.doi) return { message: "Selected seed study does not have a DOI. Enter one manually." };
    targetDoi = seed.doi;
    validatedSeedId = seedStudyId;
  }

  const page = Math.max(1, Math.min(666, Math.floor(Number(formData.get("page"))) || 1));
  const newest = formData.get("sort") === "newest";
  const found = await fetchOpenAlexCitations(targetDoi, direction, 15, page, newest);
  if (!found.ok) return { message: found.error };

  const existing = await db
    .select({
      doi: libraryReferences.doi,
      title: libraryReferences.title,
      year: libraryReferences.year,
    })
    .from(reviewStudies)
    .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
    .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));

  await logActivity({
    tenantId: ctx.tenant.id,
    actorId: ctx.user.id,
    entityType: "review",
    entityId: review.id,
    groupId: review.groupId,
    action: `searched OpenAlex ${direction} citations for ${found.doi}, page ${page}, ${newest ? "newest" : "most cited"}, ${found.total} results`,
  });
  const dedup = planStudyDeduplication(found.records, existing);
  return {
    direction,
    seedStudyId: validatedSeedId,
    seedDoi: found.doi,
    page,
    total: found.total,
    items: dedup.items.map((item) => ({
      ...item.entry,
      duplicateReason: item.duplicateReason,
    })),
    success:
      found.records.length === 0
        ? "No citations found for that DOI."
        : `Found ${found.records.length} (${dedup.fresh.length} new, ${dedup.duplicateCount} duplicate).`,
  };
}

export async function importOpenAlexCitations(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const limit = await rateLimit("reviewImport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };

  const direction: CitationDirection =
    String(formData.get("direction") ?? "backward") === "forward" ? "forward" : "backward";
  const pool = String(formData.get("pool") ?? "formal") === "exploratory" ? "exploratory" : "formal";
  if (pool === "formal" && !review.protocolLockedAt) return { message: "Lock the protocol before formal import." };
  const rawSeedId = String(formData.get("seedStudyId") ?? "").trim();
  let seededFromStudyId: string | null = null;
  if (rawSeedId) {
    if (!(await validateReviewStudyLink(ctx.tenant.id, review.id, rawSeedId))) {
      return { message: "Seed study does not belong to this review." };
    }
    seededFromStudyId = rawSeedId;
  }

  const OpenAlexRecordSchema = z.object({
    citationKey: z.string().max(120).optional(),
    entryType: z.string().max(40).optional(),
    title: z.string().trim().min(1).max(500),
    authors: z.string().max(2000).nullable().optional(),
    year: z.number().int().min(1000).max(2100).nullable().optional(),
    venue: z.string().max(500).nullable().optional(),
    volume: z.string().max(50).nullable().optional(),
    pages: z.string().max(50).nullable().optional(),
    doi: z.string().max(250).nullable().optional(),
    url: z.string().max(1000).nullable().optional(),
    abstract: z.string().max(5000).nullable().optional(),
  });

  let parsedEntries: ImportedRecord[] = [];
  try {
    const rawJson = String(formData.get("recordsJson") ?? "[]");
    if (rawJson.length > MAX_IMPORT_BYTES) return { message: "Payload too large." };
    const arr = JSON.parse(rawJson);
    if (!Array.isArray(arr)) return { message: "Invalid citation payload." };
    const validated: ImportedRecord[] = [];
    for (const rawItem of arr.slice(0, 25)) {
      const parsed = OpenAlexRecordSchema.safeParse(rawItem);
      if (!parsed.success) continue;
      const item = parsed.data;
      const entryType: ReferenceType = (REFERENCE_TYPES as readonly string[]).includes(item.entryType ?? "")
        ? (item.entryType as ReferenceType)
        : "article";
      const safeDoi = normalizeDoi(item.doi);
      const rawUrl = item.url?.trim() ?? "";
      const safeUrl = /^https?:\/\/\S+$/i.test(rawUrl) ? rawUrl : safeDoi ? `https://doi.org/${safeDoi}` : null;
      const citationKey =
        cleanCitationKey(item.citationKey ?? "") || makeCitationKey(item.authors ?? null, item.year ?? null, item.title);
      const rec: ImportedRecord = {
        citationKey,
        entryType,
        title: item.title,
        authors: item.authors?.trim() || null,
        year: item.year ?? null,
        venue: item.venue?.trim() || null,
        volume: item.volume?.trim() || null,
        pages: item.pages?.trim() || null,
        doi: safeDoi,
        url: safeUrl,
        abstract: item.abstract?.trim() || null,
        bibtexRaw: "",
      };
      rec.bibtexRaw = toBibtexFile([rec]).slice(0, 20_000);
      validated.push(rec);
    }
    parsedEntries = validated;
  } catch {
    return { message: "Invalid citation payload." };
  }

  const selectedIndexes = formData
    .getAll("selectedIndexes")
    .map((v) => Number.parseInt(String(v), 10))
    .filter((n) => Number.isInteger(n) && n >= 0 && n < parsedEntries.length);

  const chosen = [...new Set(selectedIndexes)].map((i) => parsedEntries[i]).filter((r) => r && r.title);
  if (chosen.length === 0) return { message: "Select at least one new citation to import." };

  const importedCount = await db.transaction(async (tx) => {
    const existingRefs = await tx
      .select({
        id: libraryReferences.id,
        citationKey: libraryReferences.citationKey,
        doi: libraryReferences.doi,
        title: libraryReferences.title,
        year: libraryReferences.year,
      })
      .from(libraryReferences)
      .where(and(eq(libraryReferences.tenantId, ctx.tenant.id), eq(libraryReferences.groupId, review.groupId)));

    const existingStudies = await tx
      .select({
        doi: libraryReferences.doi,
        title: libraryReferences.title,
        year: libraryReferences.year,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));

    const dedup = planStudyDeduplication(chosen, existingStudies);
    if (dedup.fresh.length === 0) return 0;

    const takenKeys = new Set(existingRefs.map((r) => r.citationKey.toLowerCase()));
    const refByDoi = new Map<string, string>();
    for (const r of existingRefs) {
      const nd = normalizeDoi(r.doi)?.toLowerCase();
      if (nd) refByDoi.set(nd, r.id);
    }
    const codes = await nextPaperCodes(review.id, dedup.fresh.length, tx);

    let inserted = 0;
    for (let i = 0; i < dedup.fresh.length; i++) {
      const rec = dedup.fresh[i];
      const normDoi = rec.doi ? normalizeDoi(rec.doi) : null;
      let refId = normDoi ? refByDoi.get(normDoi.toLowerCase()) : undefined;

      if (!refId) {
        const key = allocateLocalKey(takenKeys, rec.citationKey || makeCitationKey(rec.authors, rec.year, rec.title));
        const bibtexRaw = toBibtexFile([{ ...rec, citationKey: key, doi: normDoi }]).slice(0, 20_000);
        const [newRef] = await tx
          .insert(libraryReferences)
          .values({
            tenantId: ctx.tenant.id,
            groupId: review.groupId,
            citationKey: key,
            entryType: rec.entryType,
            title: rec.title,
            authors: rec.authors,
            year: rec.year,
            venue: rec.venue,
            volume: rec.volume,
            pages: rec.pages,
            doi: normDoi,
            url: rec.url,
            bibtexRaw,
            addedById: ctx.user.id,
          })
          .returning({ id: libraryReferences.id });
        refId = newRef.id;
        if (normDoi) refByDoi.set(normDoi.toLowerCase(), refId);
      }

      const [created] = await tx
        .insert(reviewStudies)
        .values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          referenceId: refId,
          paperCode: codes[i],
          pool,
          discoveryMethod: direction === "backward" ? "backward_citation" : "forward_citation",
          seededFromStudyId,
          isPrimary: true,
          isReview: false,
          isFoundational: false,
          abstract: rec.abstract?.slice(0, 4000) ?? null,
          readingStatus: pool === "exploratory" ? "background_only" : "not_screened",
          finalDecision: pool === "exploratory" ? "background_only" : "pending",
          addedById: ctx.user.id,
        })
        .onConflictDoNothing()
        .returning({ id: reviewStudies.id });
      if (created) {
        await recordStudySource(tx, {
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          studyId: created.id,
          discoveryMethod: direction === "backward" ? "backward_citation" : "forward_citation",
          sourceLabel: `OpenAlex ${direction} citation`,
          externalIdentifier: normDoi,
          matchKind: "initial",
          addedById: ctx.user.id,
        });
        inserted += 1;
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `imported ${inserted} OpenAlex ${direction} citation${inserted === 1 ? "" : "s"}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return inserted;
  });

  refreshAll(ctx.basePath, review.id, review.groupId);
  return {
    success:
      importedCount > 0
        ? `Imported ${importedCount} citation${importedCount === 1 ? "" : "s"} via OpenAlex.`
        : "All selected citations were already in this review.",
  };
}

export async function editSearch(fd: FormData): Promise<FormState> {
  const result = await addReviewSearch(undefined, fd);
  if (result?.errors) return { message: Object.values(result.errors).flat().join(" ") };
  return result;
}
export async function findDoi(tenantSlug: string, reviewId: string, doi: string) {
  const { ctx } = await loadReview(tenantSlug, reviewId);
  const limit = await rateLimit("doiLookup", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };
  const res = await lookupDoi(doi);
  if (!res.ok) return { error: res.error };
  return { text: toBibtexFile([res.result]) };
}

export async function changePool(fd: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(fd, { requireManager: true });
  const ids = new Set(fd.getAll("poolStudy").map(String));
  if (!ids.size || ids.size > 50) return { message: "Select 1–50 studies." };
  const formal = fd.get("targetPool") === "formal";
  if (formal && !review.protocolLockedAt) return { message: "Lock the protocol before promotion." };
  const count = await db.transaction(async (tx) => {
    let changed = 0;
    for (const id of ids) {
      const guard = and(
        eq(reviewStudies.id, id),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
        eq(reviewStudies.pool, formal ? "exploratory" : "formal"),
        eq(reviewStudies.screeningStage, "title_abstract"),
        eq(reviewStudies.finalDecision, formal ? "background_only" : "pending"),
      );
      const [vote] = await tx
        .select({ id: reviewScreeningVotes.id })
        .from(reviewScreeningVotes)
        .where(and(eq(reviewScreeningVotes.studyId, id), eq(reviewScreeningVotes.reviewId, review.id)))
        .limit(1);
      if (vote) continue;
      const rows = await tx
        .update(reviewStudies)
        .set({
          pool: formal ? "formal" : "exploratory",
          finalDecision: formal ? "pending" : "background_only",
          readingStatus: formal ? "not_screened" : "background_only",
        })
        .where(guard)
        .returning({ id: reviewStudies.id });
      changed += rows.length;
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
        action: `moved ${changed} studies to the ${formal ? "formal" : "exploratory"} pool`,
      },
      tx,
    );
    return changed;
  });
  refreshAll(ctx.basePath, review.id, review.groupId);
  return { success: `Moved ${count} of ${ids.size} studies. Screened or unchanged studies were skipped.` };
}
