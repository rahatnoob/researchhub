// =============================================================
// GET /api/t/[slug]/reviews/[id]/export?format=...
//   • prisma-svg:           standalone PRISMA 2020 two-arm SVG flow diagram
//   • bib / ris:            export review studies (?pool=included|formal|exploratory|all)
//   • csv-inventory:        Sheet 1 — Paper Inventory (formula-safe CSV)
//   • csv-extraction:       Sheet 2 — Technical Data Extraction (?starter=1 optional)
//   • csv-gaps:             Sheet 3 — Research Gap Analysis
//   • csv-existing-reviews: Review-of-Reviews comparison matrix + Proposed Review row
//   • quality-svg:          stacked bar chart of quality appraisal judgments
//   • synthesis-svg:        two-panel SVG (studies by year & taxonomy)
//   • markdown / latex:     structured §27 manuscript outline exports
//   • vosviewer-csv:        Scopus-compatible VOSviewer CSV export
// Strictly tenant- and group-permission-checked + rate-limited.
// =============================================================

import { archive, workbook, wordDocument, type Workbook } from "@/lib/review-office";
import { PRISMA_2020_ITEMS } from "@/lib/prisma";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  reviewAnswers,
  reviewOutcomes,
  reviewChecklists,
  reviewEvidencePackages,
  reviewTargetVenues,
  reviewProtocolChanges,
  reviewManuscriptVersions,
  reviewCriteria,
  reviewExistingReviews,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewGapLinks,
  reviewGaps,
  reviewObjectives,
  reviewObservations,
  reviewQualityAssessments,
  reviewQualityCriteria,
  reviewQuestions,
  reviewSearches,
  reviewStudies,
  reviewStudyTaxonomy,
  reviewTaxonomyNodes,
} from "@/db/schema";
import { toBibtexFile } from "@/lib/bibtex";
import { toCsv } from "@/lib/csv";
import {
  DEFAULT_EXISTING_REVIEW_DIMENSIONS,
  DISCOVERY_METHOD_LABELS,
  EXISTING_REVIEW_TYPE_LABELS,
  OVERLAP_DECISION_META,
  READING_STATUS_LABELS,
  RELEVANCE_LABELS,
  formatExtractionCell,
  summarizeGapVerification,
} from "@/lib/extraction-templates";
import {
  evaluateExtractionEvidenceEligibility,
  isDualObservationPairReconciled,
  isOutcomeEligibleForFinalEvidence,
  isQualityCriterionApplicable,
} from "@/lib/extraction-verification";
import { loadReviewFinalExportReadiness } from "@/lib/export-readiness";
import { computePrismaCounts, renderPrismaSvg } from "@/lib/prisma";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import {
  buildVosviewerCsv,
  computeSynthesisCharts,
  renderQualitySvg,
  synthesisScope,
  renderReviewLatex,
  renderReviewMarkdown,
  renderSynthesisSvg,
  summarizeQualityAssessments,
} from "@/lib/review-synthesis";
import { getTenantReviewAccess } from "@/lib/reviews";
import { toRisFile } from "@/lib/ris";
import { logSecurityEvent } from "@/lib/security-log";
import { getTenantApiAccess } from "@/lib/tenant";

export async function GET(req: Request, routeCtx: RouteContext<"/api/t/[slug]/reviews/[id]/export">) {
  const { slug, id } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) return apiAccess.response;
  const { ctx } = apiAccess;

  const access = await getTenantReviewAccess(ctx, id);
  if (!access) return Response.json({ error: "Not found" }, { status: 404 });
  if (!access.canView) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: `export review ${id}`,
    });
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  const limit = await rateLimit("reviewExport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const params = new URL(req.url).searchParams;
  const format = params.get("format") ?? "prisma-svg";
  const poolParam = params.get("pool") ?? "included";
  const purposeParam = params.get("purpose");

  const prefix =
    access.review.title.replace(/[^a-z0-9]+/gi, "-").slice(0, 52) +
    "-" +
    access.review.id.slice(0, 8).replace(/[^a-z0-9]/gi, "");

  // Authorized historical immutable package download (always permitted for review viewers)
  if (format === "package-json") {
    const packageId = params.get("packageId") ?? "";
    if (!packageId) return Response.json({ error: "Missing packageId" }, { status: 400 });
    const [pkg] = await db
      .select()
      .from(reviewEvidencePackages)
      .where(
        and(
          eq(reviewEvidencePackages.id, packageId),
          eq(reviewEvidencePackages.tenantId, ctx.tenant.id),
          eq(reviewEvidencePackages.reviewId, access.review.id),
        ),
      );
    if (!pkg) return Response.json({ error: "Evidence package not found" }, { status: 404 });
    return new Response(
      JSON.stringify(
        {
          packageNumber: pkg.packageNumber,
          kind: pkg.kind,
          label: pkg.label,
          digest: pkg.digest,
          protocolRevision: pkg.protocolRevision,
          createdAt: pkg.createdAt.toISOString(),
          manifest: pkg.manifest,
        },
        null,
        2,
      ),
      {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="${prefix}-package-${pkg.packageNumber}-${pkg.kind}.json"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Export-Purpose": "historical-package",
        },
      },
    );
  }

  // Comprehensive server-side final export gate (Release 7)
  const isFinalRequested = purposeParam === "final";
  const evalReadiness = await loadReviewFinalExportReadiness(ctx.tenant.id, access.review);
  if (isFinalRequested && !evalReadiness.readiness.canExportFinal) {
    return Response.json(
      {
        error: "Final export is blocked until all reporting readiness checks pass.",
        blockers: evalReadiness.readiness.blockers,
      },
      { status: 409 },
    );
  }
  if (isFinalRequested && params.get("scope") === "all") {
    return Response.json(
      {
        error: "Final exports cannot use scope=all preview. Remove scope=all or request purpose=draft.",
      },
      { status: 400 },
    );
  }

  const exportPurposeHeader = isFinalRequested ? "final" : "draft";
  const draftFileSuffix = isFinalRequested ? "" : "-draft";
  const draftBadgeLabel = isFinalRequested
    ? "Final · Included studies"
    : evalReadiness.readiness.canExportFinal
      ? "Draft · Working export"
      : "Draft · Incomplete review";

  const headers = (contentType: string, filename: string) => ({
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="${prefix}-${filename}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Export-Purpose": exportPurposeHeader,
  });

  if (format === "prisma-svg") {
    const [searches, studies, criteria] = await Promise.all([
      db
        .select({
          phase: reviewSearches.phase,
          sourceType: reviewSearches.sourceType,
          automationRemoved: reviewSearches.automationRemoved,
          otherRemoved: reviewSearches.otherRemoved,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, access.review.id))),
      db
        .select({
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          screeningStage: reviewStudies.screeningStage,
          reportGroup: reviewStudies.reportGroup,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
        })
        .from(reviewStudies)
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id))),
      db
        .select({ id: reviewCriteria.id, code: reviewCriteria.code, description: reviewCriteria.description })
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, access.review.id)),
    ]);

    const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
    const counts = computePrismaCounts(searches, studies, criteriaById);
    return new Response(renderPrismaSvg(counts, draftBadgeLabel), {
      headers: headers("image/svg+xml; charset=utf-8", `prisma-2020${draftFileSuffix}.svg`),
    });
  }

  if (format === "csv-inventory" || format === "csv-extraction" || format === "csv-gaps") {
    const rawPoolParam = params.get("pool");
    if (isFinalRequested && (format === "csv-extraction" || format === "csv-gaps") && rawPoolParam && rawPoolParam !== "included") {
      return Response.json(
        {
          error: "Final synthesis CSV exports only support pool=included. Use purpose=draft for other pools.",
        },
        { status: 400 },
      );
    }
    const csvPool = rawPoolParam ?? (isFinalRequested && (format === "csv-extraction" || format === "csv-gaps") ? "included" : "all");
    const starterOnly = params.get("starter") === "1";

    const [studies, criteria, rqs] = await Promise.all([
      db
        .select({
          id: reviewStudies.id,
          paperCode: reviewStudies.paperCode,
          pool: reviewStudies.pool,
          studyDesign: reviewStudies.studyDesign,
          discoveryMethod: reviewStudies.discoveryMethod,
          seededFromStudyId: reviewStudies.seededFromStudyId,
          isReview: reviewStudies.isReview,
          isFoundational: reviewStudies.isFoundational,
          isPrimary: reviewStudies.isPrimary,
          readingStatus: reviewStudies.readingStatus,
          finalDecision: reviewStudies.finalDecision,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
          rqIds: reviewStudies.rqIds,
          passCompleted: reviewStudies.passCompleted,
          relevance: reviewStudies.relevance,
          relevanceReason: reviewStudies.relevanceReason,
          authorsLimitations: reviewStudies.authorsLimitations,
          futureWork: reviewStudies.futureWork,
          criticalObservation: reviewStudies.criticalObservation,
          debateEvidence: reviewStudies.debateEvidence,
          potentialGap: reviewStudies.potentialGap,
          supportingPapersNote: reviewStudies.supportingPapersNote,
          title: libraryReferences.title,
          authors: libraryReferences.authors,
          year: libraryReferences.year,
          venue: libraryReferences.venue,
          doi: libraryReferences.doi,
          url: libraryReferences.url,
        })
        .from(reviewStudies)
        .innerJoin(
          libraryReferences,
          and(
            eq(reviewStudies.referenceId, libraryReferences.id),
            eq(libraryReferences.groupId, access.review.groupId),
            eq(libraryReferences.tenantId, ctx.tenant.id),
          ),
        )
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id)))
        .orderBy(sql`length(${reviewStudies.paperCode})`, asc(reviewStudies.paperCode)),
      db
        .select({ id: reviewCriteria.id, code: reviewCriteria.code, description: reviewCriteria.description })
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, access.review.id)),
      db
        .select({ id: reviewQuestions.id, code: reviewQuestions.code })
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, access.review.id)),
    ]);

    const filteredStudies = studies.filter((r) => {
      if (csvPool === "included") return r.pool === "formal" && r.finalDecision === "included";
      if (csvPool === "formal") return r.pool === "formal";
      if (csvPool === "exploratory") return r.pool === "exploratory";
      return true;
    });

    if (format === "csv-inventory") {
      const codeById = new Map(studies.map((s) => [s.id, s.paperCode]));
      const ecById = new Map(criteria.map((c) => [c.id, `${c.code}: ${c.description}`]));
      const rqById = new Map(rqs.map((q) => [q.id, q.code]));
      const header = [
        "Paper ID",
        "Title",
        "Authors",
        "Year",
        "Venue",
        "DOI / URL",
        "Paper Types",
        "Pool",
        "Discovery Method",
        "Seeded From",
        "Reading Status",
        "Pass Completed",
        "Screening Decision",
        "Exclusion Reason",
        "RQs",
      ];
      const csvRows = filteredStudies.map((s) => {
        const types = [
          s.isPrimary ? "Primary" : null,
          s.isReview ? "Review" : null,
          s.isFoundational ? "Foundational" : null,
        ].filter(Boolean);
        const exclusion = [s.exclusionCriterionId ? ecById.get(s.exclusionCriterionId) : null, s.exclusionReason]
          .filter(Boolean)
          .join(" — ");
        return [
          s.paperCode,
          s.title,
          s.authors ?? "",
          s.year ?? "",
          s.venue ?? "",
          s.doi ? `https://doi.org/${s.doi}` : (s.url ?? ""),
          types.join("; "),
          s.pool,
          DISCOVERY_METHOD_LABELS[s.discoveryMethod] ?? s.discoveryMethod,
          s.seededFromStudyId ? (codeById.get(s.seededFromStudyId) ?? "") : "",
          READING_STATUS_LABELS[s.readingStatus] ?? s.readingStatus,
          `${s.passCompleted}/4`,
          s.finalDecision,
          exclusion,
          s.rqIds
            .map((qid) => rqById.get(qid))
            .filter(Boolean)
            .join("; "),
        ];
      });
      return new Response(toCsv(header, csvRows), {
        headers: headers("text/csv; charset=utf-8", `review-sheet1-inventory${draftFileSuffix}.csv`),
      });
    }

    if (format === "csv-extraction") {
      const [fields, values, obsRows] = await Promise.all([
        db
          .select()
          .from(reviewExtractionFields)
          .where(
            and(eq(reviewExtractionFields.tenantId, ctx.tenant.id), eq(reviewExtractionFields.reviewId, access.review.id)),
          )
          .orderBy(asc(reviewExtractionFields.position)),
        db
          .select()
          .from(reviewExtractionValues)
          .where(
            and(eq(reviewExtractionValues.tenantId, ctx.tenant.id), eq(reviewExtractionValues.reviewId, access.review.id)),
          ),
        isFinalRequested
          ? db
              .select({
                studyId: reviewObservations.studyId,
                fieldId: reviewObservations.fieldId,
                reviewerId: reviewObservations.reviewerId,
                isPilot: reviewObservations.isPilot,
                reconciledAt: reviewObservations.reconciledAt,
              })
              .from(reviewObservations)
              .where(eq(reviewObservations.reviewId, access.review.id))
          : Promise.resolve([]),
      ]);
      const obsByKey = new Map<
        string,
        { reviewerId: string; isPilot: boolean; reconciledAt: Date | null }[]
      >();
      for (const o of obsRows) {
        if (!o.fieldId) continue;
        const k = `${o.studyId}:${o.fieldId}`;
        const list = obsByKey.get(k) ?? [];
        list.push(o);
        obsByKey.set(k, list);
      }
      const studyById = new Map(filteredStudies.map((s) => [s.id, s]));
      const eligibleValues = isFinalRequested
        ? values.filter((v) => {
            const st = studyById.get(v.studyId);
            if (!st) return false;
            return evaluateExtractionEvidenceEligibility(
              access.review.extractionVerificationMode,
              st,
              v,
              { hasReconciledPair: isDualObservationPairReconciled(obsByKey.get(`${v.studyId}:${v.fieldId}`) ?? []) },
            ).eligible;
          })
        : values;
      const visibleFields = starterOnly ? fields.filter((f) => f.isStarter) : fields;
      const valMap = new Map(eligibleValues.map((v) => [`${v.studyId}:${v.fieldId}`, v]));
      const header = ["Paper ID", "Title", "Year", ...visibleFields.map((f) => f.label)];
      const csvRows = filteredStudies.map((s) => [
        s.paperCode,
        s.title,
        s.year ?? "",
        ...visibleFields.map((f) => formatExtractionCell(valMap.get(`${s.id}:${f.id}`))),
      ]);
      return new Response(toCsv(header, csvRows), {
        headers: headers("text/csv; charset=utf-8", `review-sheet2-extraction${draftFileSuffix}.csv`),
      });
    }

    // csv-gaps
    const header = [
      "Paper ID",
      "Title",
      "Year",
      "Authors' Limitations",
      "Future Work",
      "Critical Observation",
      "Debate Evidence",
      "Potential Research Gap",
      "Supporting Papers",
      "Relevance",
      "Relevance Reason",
    ];
    const csvRows = filteredStudies.map((s) => [
      s.paperCode,
      s.title,
      s.year ?? "",
      s.authorsLimitations ?? "",
      s.futureWork ?? "",
      s.criticalObservation ?? "",
      s.debateEvidence ?? "",
      s.potentialGap ?? "",
      s.supportingPapersNote ?? "",
      s.relevance ? RELEVANCE_LABELS[s.relevance] : "",
      s.relevanceReason ?? "",
    ]);
    return new Response(toCsv(header, csvRows), {
      headers: headers("text/csv; charset=utf-8", `review-sheet3-gaps${draftFileSuffix}.csv`),
    });
  }

  if (format === "csv-existing-reviews") {
    const existingRows = await db
      .select()
      .from(reviewExistingReviews)
      .where(and(eq(reviewExistingReviews.tenantId, ctx.tenant.id), eq(reviewExistingReviews.reviewId, access.review.id)))
      .orderBy(asc(reviewExistingReviews.createdAt));
    const dimensions =
      access.review.existingReviewDimensions.length > 0
        ? access.review.existingReviewDimensions
        : DEFAULT_EXISTING_REVIEW_DIMENSIONS;

    const header = [
      "Existing Review",
      "Authors & Year",
      "Type",
      "Pub. Year",
      "Literature Coverage",
      ...dimensions,
      "Databases Searched",
      "Criteria Summary",
      "Limitations",
      "Overlap Decision",
    ];
    const csvRows = existingRows.map((er) => [
      er.title,
      er.authorsYear,
      EXISTING_REVIEW_TYPE_LABELS[er.reviewType] ?? er.reviewType,
      er.publicationYear ?? "",
      [er.coverageStartYear, er.coverageEndYear].filter(Boolean).join("–"),
      ...dimensions.map((d) => er.matrixCells?.[d] ?? ""),
      er.databasesSearched ?? "",
      er.criteriaSummary ?? "",
      er.limitations ?? "",
      OVERLAP_DECISION_META[er.overlapDecision]?.label ?? er.overlapDecision,
    ]);
    csvRows.push([
      `Proposed Review: ${access.review.title}`,
      "This review",
      "Systematic review",
      "",
      access.review.proposedCoverageNote || "To be defined",
      ...dimensions.map((d) => access.review.proposedDimensionCells?.[d] ?? "Undecided"),
      access.review.searchStrategyNotes ?? "",
      "",
      "",
      "Proposed scope",
    ]);
    return new Response(toCsv(header, csvRows), {
      headers: headers("text/csv; charset=utf-8", `review-existing-reviews-matrix${draftFileSuffix}.csv`),
    });
  }

  if (
    [
      "docx",
      "xlsx",
      "bundle",
      "json",
      "csv-quality",
      "csv-prisma",
      "csv-exclusions",
      "csv-verified-gaps",
      "csv-values",
    ].includes(format) ||
    format === "quality-svg" ||
    format === "synthesis-svg" ||
    format === "markdown" ||
    format === "latex" ||
    format === "vosviewer-csv"
  ) {
    const [studies, qCriteria, qAssessments, taxNodes, taxLinks, extFields, extValues, extObs] = await Promise.all([
      db
        .select({
          id: reviewStudies.id,
          volume: libraryReferences.volume,
          pages: libraryReferences.pages,
          url: libraryReferences.url,
          paperCode: reviewStudies.paperCode,
          pool: reviewStudies.pool,
          studyDesign: reviewStudies.studyDesign,
          discoveryMethod: reviewStudies.discoveryMethod,
          screeningStage: reviewStudies.screeningStage,
          reportGroup: reviewStudies.reportGroup,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
          abstract: reviewStudies.abstract,
          citationKey: libraryReferences.citationKey,
          entryType: libraryReferences.entryType,
          title: libraryReferences.title,
          authors: libraryReferences.authors,
          year: libraryReferences.year,
          venue: libraryReferences.venue,
          doi: libraryReferences.doi,
        })
        .from(reviewStudies)
        .innerJoin(
          libraryReferences,
          and(
            eq(reviewStudies.referenceId, libraryReferences.id),
            eq(libraryReferences.groupId, access.review.groupId),
            eq(libraryReferences.tenantId, ctx.tenant.id),
          ),
        )
        .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id)))
        .orderBy(sql`length(${reviewStudies.paperCode})`, asc(reviewStudies.paperCode)),
      db
        .select({
          id: reviewQualityCriteria.id,
          code: reviewQualityCriteria.code,
          question: reviewQualityCriteria.question,
          applicableDesigns: reviewQualityCriteria.applicableDesigns,
        })
        .from(reviewQualityCriteria)
        .where(and(eq(reviewQualityCriteria.tenantId, ctx.tenant.id), eq(reviewQualityCriteria.reviewId, access.review.id)))
        .orderBy(asc(reviewQualityCriteria.position)),
      db
        .select({
          studyId: reviewQualityAssessments.studyId,
          criterionId: reviewQualityAssessments.criterionId,
          judgment: reviewQualityAssessments.judgment,
          note: reviewQualityAssessments.note,
        })
        .from(reviewQualityAssessments)
        .where(
          and(eq(reviewQualityAssessments.tenantId, ctx.tenant.id), eq(reviewQualityAssessments.reviewId, access.review.id)),
        ),
      db
        .select({ id: reviewTaxonomyNodes.id, name: reviewTaxonomyNodes.name, parentId: reviewTaxonomyNodes.parentId })
        .from(reviewTaxonomyNodes)
        .where(and(eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id), eq(reviewTaxonomyNodes.reviewId, access.review.id)))
        .orderBy(asc(reviewTaxonomyNodes.position)),
      db
        .select({ studyId: reviewStudyTaxonomy.studyId, nodeId: reviewStudyTaxonomy.nodeId })
        .from(reviewStudyTaxonomy)
        .where(and(eq(reviewStudyTaxonomy.tenantId, ctx.tenant.id), eq(reviewStudyTaxonomy.reviewId, access.review.id))),
      db
        .select({ id: reviewExtractionFields.id, label: reviewExtractionFields.label })
        .from(reviewExtractionFields)
        .where(
          and(eq(reviewExtractionFields.tenantId, ctx.tenant.id), eq(reviewExtractionFields.reviewId, access.review.id)),
        )
        .orderBy(asc(reviewExtractionFields.position)),
      db
        .select({
          studyId: reviewExtractionValues.studyId,
          fieldId: reviewExtractionValues.fieldId,
          status: reviewExtractionValues.status,
          value: reviewExtractionValues.value,
          unit: reviewExtractionValues.unit,
          condition: reviewExtractionValues.conditionNote,
          source: reviewExtractionValues.sourceLocation,
          pilot: reviewExtractionValues.isPilot,
          verificationStatus: reviewExtractionValues.verificationStatus,
          supersededAt: reviewExtractionValues.supersededAt,
        })
        .from(reviewExtractionValues)
        .where(
          and(eq(reviewExtractionValues.tenantId, ctx.tenant.id), eq(reviewExtractionValues.reviewId, access.review.id)),
        ),
      db
        .select({
          id: reviewObservations.id,
          studyId: reviewObservations.studyId,
          fieldId: reviewObservations.fieldId,
          reviewerId: reviewObservations.reviewerId,
          isPilot: reviewObservations.isPilot,
          reconciledAt: reviewObservations.reconciledAt,
        })
        .from(reviewObservations)
        .where(eq(reviewObservations.reviewId, access.review.id)),
    ]);

    const includedStudies = studies.filter((s) => s.pool === "formal" && s.finalDecision === "included");
    // Preview scope is only supported by the three explicitly labeled downloads.
    const previewAll = params.get("scope") === "all" && ["quality-svg", "synthesis-svg", "vosviewer-csv"].includes(format);
    const scope = synthesisScope(previewAll, studies);
    const targetStudies = previewAll ? studies : includedStudies;
    const targetIds = targetStudies.map((s) => s.id);
    const obsByKey = new Map<
      string,
      { reviewerId: string; isPilot: boolean; reconciledAt: Date | null }[]
    >();
    for (const o of extObs) {
      if (!o.fieldId) continue;
      const k = `${o.studyId}:${o.fieldId}`;
      const list = obsByKey.get(k) ?? [];
      list.push(o);
      obsByKey.set(k, list);
    }
    const targetStudyById = new Map(targetStudies.map((s) => [s.id, s]));
    const obsById = new Map(extObs.map((o) => [o.id, o]));
    const eligibleExtValues = isFinalRequested
      ? extValues.filter((v) => {
          const st = targetStudyById.get(v.studyId);
          if (!st) return false;
          return evaluateExtractionEvidenceEligibility(
            access.review.extractionVerificationMode,
            st,
            {
              status: v.status,
              isPilot: v.pilot,
              verificationStatus: v.verificationStatus,
              supersededAt: v.supersededAt,
            },
            { hasReconciledPair: isDualObservationPairReconciled(obsByKey.get(`${v.studyId}:${v.fieldId}`) ?? []) },
          ).eligible;
        })
      : extValues;
    const studyDesignsById = new Map<string, string | null>(targetStudies.map((s) => [s.id, s.studyDesign]));
    const qualitySummary = summarizeQualityAssessments(qCriteria, targetIds, qAssessments, studyDesignsById);

    const outSuffix = scope.suffix || draftFileSuffix;
    const outLabel = scope.suffix ? `${scope.label} · ${isFinalRequested ? "Final" : "Draft"}` : draftBadgeLabel;

    if (format === "quality-svg") {
      return new Response(renderQualitySvg(qualitySummary, outLabel), {
        headers: headers("image/svg+xml; charset=utf-8", `review-quality-appraisal${outSuffix}.svg`),
      });
    }

    const nodesById = new Map(taxNodes.map((node) => [node.id, node]));
    const paths = taxNodes.map((node) => {
      const names = [node.name];
      const visited = new Set([node.id]);
      let parent = node.parentId;
      while (parent && !visited.has(parent)) {
        visited.add(parent);
        const ancestor = nodesById.get(parent);
        if (!ancestor) break;
        names.unshift(ancestor.name);
        parent = ancestor.parentId;
      }
      return { ...node, name: names.join(" / ") };
    });
    const chartsData = computeSynthesisCharts(targetStudies, paths, taxLinks, extFields, eligibleExtValues);
    if (format === "synthesis-svg") {
      return new Response(renderSynthesisSvg(chartsData, outLabel), {
        headers: headers("image/svg+xml; charset=utf-8", `review-synthesis-charts${outSuffix}.svg`),
      });
    }

    if (format === "vosviewer-csv") {
      const nodeNameById = new Map(paths.map((n) => [n.id, n.name]));
      const namesByStudy = new Map<string, string[]>();
      for (const link of taxLinks) {
        const name = nodeNameById.get(link.nodeId);
        if (!name) continue;
        const arr = namesByStudy.get(link.studyId) ?? [];
        arr.push(name);
        namesByStudy.set(link.studyId, arr);
      }
      return new Response(buildVosviewerCsv(targetStudies, namesByStudy), {
        headers: headers("text/csv; charset=utf-8", `review-vosviewer-scopus${outSuffix}.csv`),
      });
    }

    // markdown or latex
    const [objectives, rqs, criteria, searches, gaps, gapLinks] = await Promise.all([
      db
        .select({ id: reviewObjectives.id, code: reviewObjectives.code, objective: reviewObjectives.objective })
        .from(reviewObjectives)
        .where(eq(reviewObjectives.reviewId, access.review.id))
        .orderBy(asc(reviewObjectives.position)),
      db
        .select({ id: reviewQuestions.id, code: reviewQuestions.code, question: reviewQuestions.question })
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, access.review.id))
        .orderBy(asc(reviewQuestions.position)),
      db
        .select({
          id: reviewCriteria.id,
          kind: reviewCriteria.kind,
          code: reviewCriteria.code,
          description: reviewCriteria.description,
        })
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, access.review.id))
        .orderBy(asc(reviewCriteria.position)),
      db
        .select({
          phase: reviewSearches.phase,
          sourceType: reviewSearches.sourceType,
          automationRemoved: reviewSearches.automationRemoved,
          otherRemoved: reviewSearches.otherRemoved,
          databaseName: reviewSearches.databaseName,
          queryString: reviewSearches.queryString,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, access.review.id))),
      db
        .select({
          id: reviewGaps.id,
          title: reviewGaps.title,
          status: reviewGaps.status,
          cautiousFormulation: reviewGaps.cautiousFormulation,
        })
        .from(reviewGaps)
        .where(and(eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, access.review.id))),
      db
        .select({ gapId: reviewGapLinks.gapId, stance: reviewGapLinks.stance })
        .from(reviewGapLinks)
        .where(and(eq(reviewGapLinks.tenantId, ctx.tenant.id), eq(reviewGapLinks.reviewId, access.review.id))),
    ]);

    const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
    const prisma = computePrismaCounts(searches, studies, criteriaById);
    const bundle = {
      title: access.review.title,
      topic: access.review.topic,
      objective: access.review.objective,
      phase: access.review.phase,
      frameworkType: access.review.frameworkType,
      frameworkData: access.review.frameworkData as Record<string, string | undefined>,
      synthesisApproach: access.review.synthesisApproach,
      synthesisRationale: access.review.synthesisRationale,
      draft: access.review.manuscriptDraft,
      objectives,
      rqs,
      criteria: criteria.map((c) => ({ kind: c.kind, code: c.code, description: c.description })),
      searches: searches
        .filter((s) => s.phase === "formal")
        .map((s) => ({
          databaseName: s.databaseName,
          queryString: s.queryString,
          recordsRetrieved: s.recordsRetrieved,
          duplicatesRemoved: s.duplicatesRemoved,
        })),
      prisma,
      qualitySummary,
      taxonomy: chartsData.byTaxonomy.map((t) => ({ name: t.name, count: t.count })),
      gaps: gaps.map((g) => {
        const stats = summarizeGapVerification(gapLinks.filter((l) => l.gapId === g.id));
        return {
          title: g.title,
          status: g.status,
          cautiousFormulation: g.cautiousFormulation,
          supportsCount: stats.supportsCount,
          challengesCount: stats.challengesCount,
        };
      }),
      studies: targetStudies.map((s) => ({
        paperCode: s.paperCode,
        citationKey: s.citationKey,
        title: s.title,
        authors: s.authors,
        year: s.year,
        venue: s.venue,
      })),
    };

    const rid = access.review.id;
    const [items, existing, answers, outcomes, findingsRows, findingSourceRows] = await Promise.all([
      db.select().from(reviewChecklists).where(eq(reviewChecklists.reviewId, rid)),
      db.select().from(reviewExistingReviews).where(eq(reviewExistingReviews.reviewId, rid)),
      db.select().from(reviewAnswers).where(eq(reviewAnswers.reviewId, rid)),
      db.select().from(reviewOutcomes).where(eq(reviewOutcomes.reviewId, rid)),
      db.select().from(reviewFindings).where(and(eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, rid))),
      db
        .select()
        .from(reviewFindingSources)
        .where(and(eq(reviewFindingSources.tenantId, ctx.tenant.id), eq(reviewFindingSources.reviewId, rid))),
    ]);
    const code = new Map(studies.map((s) => [s.id, s.paperCode]));
    const fields = new Map(extFields.map((f) => [f.id, f.label]));
    const questions = new Map(rqs.map((q) => [q.id, q.code]));
    const judgments = new Map(qAssessments.map((row) => [row.studyId + ":" + row.criterionId, row]));
    const selected = new Set(targetIds);
    const eligibleOutcomes = isFinalRequested
      ? outcomes.filter((o) => {
          const st = targetStudyById.get(o.studyId);
          if (!st) return false;
          return isOutcomeEligibleForFinalEvidence(
            st,
            o,
            o.sourceObservationId ? obsById.get(o.sourceObservationId) : null,
          ).eligible;
        })
      : outcomes.filter((o) => selected.has(o.studyId));
    const tables = {
      "Search log": [
        ["Source", "Query", "Retrieved", "Duplicates"],
        ...bundle.searches.map((s) => [s.databaseName, s.queryString, s.recordsRetrieved, s.duplicatesRemoved]),
      ],
      "Existing reviews": [
        ["Title", "Authors", "Databases", "Eligibility"],
        ...existing.map((r) => [r.title, r.authorsYear, r.databasesSearched, r.criteriaSummary]),
      ],
      Quality: [
        ["Study", "Criterion", "Judgment", "Note"],
        ...targetStudies.flatMap((study) =>
          qCriteria.map((c) => {
            if (!isQualityCriterionApplicable(c.applicableDesigns, study.studyDesign)) {
              return [study.paperCode, c.code, "N/A (by design)", ""];
            }
            const record = judgments.get(study.id + ":" + c.id);
            return [study.paperCode, c.code, record?.judgment ?? "Unassessed", record?.note];
          }),
        ),
      ],
      "Verified gaps": [
        ["Gap", "Formulation", "Supporting", "Challenging"],
        ...bundle.gaps
          .filter((g) => g.status === "verified")
          .map((g) => [g.title, g.cautiousFormulation, g.supportsCount, g.challengesCount]),
      ],
      Answers: [
        ["RQ", "Conclusion Status", "Synthesis", "Certainty", "Rationale", "Studies", "Impact Status"],
        ...answers.map((r) => [
          questions.get(r.questionId),
          r.conclusionStatus,
          r.answer,
          r.certainty || "—",
          r.rationale,
          r.studyIds.map((id) => code.get(id)).join(", "),
          r.impactStatus,
        ]),
      ],
      Findings: [
        ["RQ", "Title", "Statement", "Conditions", "Quality Concerns", "Confidence", "Impact Status", "Sources"],
        ...findingsRows.map((f) => [
          questions.get(f.questionId),
          f.title,
          f.statement,
          f.conditionsNote,
          f.qualityConcernsNote,
          f.confidenceLevel,
          f.impactStatus,
          findingSourceRows
            .filter((s) => s.findingId === f.id)
            .map((s) => `${code.get(s.studyId) ?? s.studyId}${s.citedRevision ? ` (rev ${s.citedRevision})` : ""}`)
            .join(", "),
        ]),
      ],
      Outcomes: [
        ["Study", "Metric", "Value", "Unit", "Conditions", "Quote", "Page"],
        ...eligibleOutcomes.map((o) => [code.get(o.studyId), o.metric, o.value, o.unit, o.conditionNote, o.quote, o.page]),
      ],
      Extraction: [
        ["Study", "Field", "Status", "Value", "Unit", "Condition", "Source", "Pilot"],
        ...eligibleExtValues
          .filter((v) => selected.has(v.studyId))
          .map((v) => [
            code.get(v.studyId),
            fields.get(v.fieldId),
            v.status,
            v.value,
            v.unit,
            v.condition,
            v.source,
            v.pilot ? "Yes" : "No",
          ]),
      ],
      Exclusions: [
        ["Study", "Title", "DOI", "Criterion", "Reason"],
        ...studies
          .filter((s) => s.finalDecision === "excluded_ft")
          .map((s) => [
            s.paperCode,
            s.title,
            s.doi,
            criteriaById.get(s.exclusionCriterionId ?? "")?.code,
            s.exclusionReason,
          ]),
      ],
      PRISMA: [
        ["Section", "Item", "Reported", "Location"],
        ...PRISMA_2020_ITEMS.map((i) => {
          const saved = items.find((row) => row.kind === "prisma_2020" && row.itemKey === i.key);
          return [i.section, i.label, saved?.done ? "Yes" : "No", saved?.note];
        }),
      ],
    } satisfies Workbook;
    const sheets: Workbook = {
      Inventory: [
        ["Study", "Title", "Authors", "Year", "Venue", "DOI", "Pool", "Decision"],
        ...studies.map((s) => [s.paperCode, s.title, s.authors, s.year, s.venue, s.doi, s.pool, s.finalDecision]),
      ],
      ...tables,
    };
    const csv = (rows: unknown[][]) => toCsv(rows[0].map(String), rows.slice(1));
    const name: Record<string, string> = {
      "csv-quality": "Quality",
      "csv-prisma": "PRISMA",
      "csv-verified-gaps": "Verified gaps",
      "csv-values": "Extraction",
      "csv-exclusions": "Exclusions",
    };
    if (Object.hasOwn(name, format))
      return new Response(csv(sheets[name[format]]), {
        headers: headers("text/csv; charset=utf-8", `${format}${draftFileSuffix}.csv`),
      });
    const binary = (data: Uint8Array, type: string, file: string) =>
      new Response(new Uint8Array(data), { headers: headers(type, file) });
    if (format === "xlsx")
      return binary(
        workbook(sheets),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        `evidence${outSuffix}.xlsx`,
      );
    if (format === "json") {
      // Intentionally omit individual ballots, private observations and file storage paths.
      const [venues, changes, history, records, logs, definitions, fullGaps, links, qualityCriteria] = await Promise.all([
        db.select().from(reviewTargetVenues).where(eq(reviewTargetVenues.reviewId, rid)),
        db.select().from(reviewProtocolChanges).where(eq(reviewProtocolChanges.reviewId, rid)),
        db.select().from(reviewManuscriptVersions).where(eq(reviewManuscriptVersions.reviewId, rid)),
        db
          .select()
          .from(reviewStudies)
          .where(and(eq(reviewStudies.reviewId, rid), eq(reviewStudies.tenantId, ctx.tenant.id))),
        db.select().from(reviewSearches).where(eq(reviewSearches.reviewId, rid)),
        db.select().from(reviewExtractionFields).where(eq(reviewExtractionFields.reviewId, rid)),
        db.select().from(reviewGaps).where(eq(reviewGaps.reviewId, rid)),
        db.select().from(reviewGapLinks).where(eq(reviewGapLinks.reviewId, rid)),
        db.select().from(reviewQualityCriteria).where(eq(reviewQualityCriteria.reviewId, rid)),
      ]);
      return new Response(
        JSON.stringify(
          {
            schema: 1,
            exportPurpose: exportPurposeHeader,
            exportLabel: outLabel,
            review: access.review,
            rqs,
            criteria,
            logs,
            studies,
            records: records.map((r) => ({ ...r, pdfFilePath: undefined })),
            items,
            existing,
            answers,
            findings: findingsRows,
            findingSources: findingSourceRows,
            outcomes: isFinalRequested ? eligibleOutcomes : outcomes,
            venues,
            changes,
            history,
            definitions,
            extValues: eligibleExtValues,
            fullGaps,
            links,
            qualityCriteria,
            qAssessments: isFinalRequested ? qAssessments.filter((q) => selected.has(q.studyId)) : qAssessments,
            taxNodes,
            taxLinks: isFinalRequested ? taxLinks.filter((l) => selected.has(l.studyId)) : taxLinks,
          },
          null,
          2,
        ),
        { headers: headers("application/json", `review${draftFileSuffix}.json`) },
      );
    }
    const publication = {
      ...bundle,
      title: scope.suffix || !isFinalRequested ? `${outLabel} — ${bundle.title}` : bundle.title,
      tables,
    };
    const md = renderReviewMarkdown(publication);
    if (format === "markdown")
      return new Response(md, { headers: headers("text/markdown; charset=utf-8", `review-manuscript${outSuffix}.md`) });
    if (format === "docx")
      return binary(
        wordDocument(md),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        `manuscript${outSuffix}.docx`,
      );
    const latex = renderReviewLatex(publication, params.get("publisher"), prefix + "-review-studies");
    if (format === "bundle")
      return binary(
        archive({
          "manuscript.md": md,
          "manuscript.tex": latex,
          "manuscript.docx": wordDocument(md),
          [prefix + "-review-studies.bib"]: toBibtexFile(targetStudies),
          "evidence.xlsx": workbook(sheets),
          "prisma.svg": renderPrismaSvg(prisma, outLabel),
          "quality.svg": renderQualitySvg(qualitySummary, outLabel),
          "synthesis.svg": renderSynthesisSvg(chartsData, outLabel),
          ...Object.fromEntries(Object.entries(sheets).map(([name, rows]) => [name + ".csv", csv(rows)])),
        }),
        "application/zip",
        `submission${outSuffix}.zip`,
      );
    return new Response(latex, { headers: headers("application/x-tex; charset=utf-8", `review-manuscript${outSuffix}.tex`) });
  }

  if (format !== "bib" && format !== "ris") {
    return Response.json(
      {
        error:
          "Unsupported format. Use prisma-svg, bib, ris, csv-inventory, csv-extraction, csv-gaps, csv-existing-reviews, quality-svg, synthesis-svg, markdown, latex, or vosviewer-csv.",
      },
      { status: 400 },
    );
  }

  const rows = await db
    .select({
      pool: reviewStudies.pool,
      finalDecision: reviewStudies.finalDecision,
      abstract: reviewStudies.abstract,
      citationKey: libraryReferences.citationKey,
      entryType: libraryReferences.entryType,
      title: libraryReferences.title,
      authors: libraryReferences.authors,
      year: libraryReferences.year,
      venue: libraryReferences.venue,
      volume: libraryReferences.volume,
      pages: libraryReferences.pages,
      doi: libraryReferences.doi,
      url: libraryReferences.url,
    })
    .from(reviewStudies)
    .innerJoin(
      libraryReferences,
      and(
        eq(reviewStudies.referenceId, libraryReferences.id),
        eq(libraryReferences.groupId, access.review.groupId),
        eq(libraryReferences.tenantId, ctx.tenant.id),
      ),
    )
    .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, access.review.id)))
    .orderBy(sql`length(${reviewStudies.paperCode})`, asc(reviewStudies.paperCode));

  const filtered = rows.filter((r) => {
    if (poolParam === "all") return true;
    if (poolParam === "formal") return r.pool === "formal";
    if (poolParam === "exploratory") return r.pool === "exploratory";
    return r.pool === "formal" && r.finalDecision === "included";
  });

  if (format === "bib") {
    return new Response(toBibtexFile(filtered), {
      headers: headers("application/x-bibtex; charset=utf-8", `review-studies${draftFileSuffix}.bib`),
    });
  }
  return new Response(toRisFile(filtered), {
    headers: headers("application/x-research-info-systems; charset=utf-8", `review-studies${draftFileSuffix}.ris`),
  });
}
