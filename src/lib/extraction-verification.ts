// =============================================================
// EXTRACTION VERIFICATION, STUDY DESIGNS & IMPACT HELPERS
// Pure, browser-safe module (NO "server-only", next/*, or react).
// Shared by Client Components, Server Actions, API routes, and
// Node unit tests.
// =============================================================

export type StudyDesignType =
  | "experimental_flight"
  | "simulation"
  | "hardware_benchmark"
  | "comparative_empirical"
  | "case_study"
  | "theoretical_method"
  | "mixed_methods"
  | "other";

export type ExtractionVerificationStatus = "unverified" | "verified" | "needs_revision";
export type ExtractionReconciliationDisposition = "agreed" | "reconciled" | "kept_both_conditions";
export type ImpactReviewStatus = "current" | "needs_review";
export type FindingSourceStance = "supporting" | "contradictory" | "contextual";

export const STUDY_DESIGN_LABELS: Record<StudyDesignType, string> = {
  experimental_flight: "Experimental / field / flight",
  simulation: "Simulation",
  hardware_benchmark: "Hardware / embedded benchmark",
  comparative_empirical: "Comparative empirical / dataset",
  case_study: "Case study",
  theoretical_method: "Theoretical / analytical",
  mixed_methods: "Mixed methods",
  other: "Other",
};

export const EXTRACTION_VERIFICATION_STATUS_LABELS: Record<ExtractionVerificationStatus, string> = {
  unverified: "Awaiting verification",
  verified: "Verified",
  needs_revision: "Needs revision",
};

export const FINDING_SOURCE_STANCE_LABELS: Record<FindingSourceStance, string> = {
  supporting: "Supporting",
  contradictory: "Contradictory",
  contextual: "Contextual",
};

function normText(v: string | null | undefined): string {
  return (v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export type DualObservationLike = {
  value: string;
  unit?: string | null;
  conditionNote?: string | null;
};

export type DualObservationComparison = {
  kind: "agreed" | "distinct_conditions" | "discrepancy";
  reason: string;
};

/**
 * Compares two independent extraction observations for the same (study, field).
 * Checks experimental/test conditions BEFORE treating differing values as a conflict
 * so measurements from different experiments can be kept separately.
 */
export function compareDualExtractionObservations(
  a: DualObservationLike,
  b: DualObservationLike,
): DualObservationComparison {
  const condA = normText(a.conditionNote);
  const condB = normText(b.conditionNote);

  if (condA && condB && condA !== condB) {
    return {
      kind: "distinct_conditions",
      reason: "Experimental conditions differ — keep both measurements separately or reconcile.",
    };
  }

  const valA = normText(a.value);
  const valB = normText(b.value);
  const unitA = normText(a.unit);
  const unitB = normText(b.unit);

  if (valA === valB && unitA === unitB) {
    return {
      kind: "agreed",
      reason: "Both reviewers recorded matching values and units.",
    };
  }

  return {
    kind: "discrepancy",
    reason: "Values or units differ under matching or unspecified conditions.",
  };
}

/**
 * Returns true if a quality criterion applies to a study with the given design.
 * Empty applicableDesigns means the criterion is shared across all study designs.
 */
export function isQualityCriterionApplicable(
  applicableDesigns: readonly string[] | null | undefined,
  studyDesign: string | null | undefined,
): boolean {
  if (!applicableDesigns || applicableDesigns.length === 0) return true;
  if (!studyDesign) return false;
  return applicableDesigns.includes(studyDesign);
}

export type StudyVerificationSummary = {
  nonEmptyCount: number;
  pilotCount: number;
  verifiedCount: number;
  needsRevisionCount: number;
  unverifiedCount: number;
  dualAwaitingSecondCount: number;
  dualDiscrepancyCount: number;
  dualDistinctConditionsCount: number;
  dualAgreedCount: number;
  outstandingCount: number;
};

export function summarizeStudyExtractionVerification(
  mode: "single" | "second_reviewer" | "dual_independent",
  values: readonly {
    status: string;
    isPilot?: boolean | null;
    verificationStatus?: string | null;
    supersededAt?: Date | string | number | null;
  }[],
  observations: readonly {
    fieldId?: string | null;
    value: string;
    unit?: string | null;
    conditionNote?: string | null;
    reconciledAt?: Date | string | number | null;
  }[],
): StudyVerificationSummary {
  let nonEmptyCount = 0;
  let pilotCount = 0;
  let verifiedCount = 0;
  let needsRevisionCount = 0;
  let unverifiedCount = 0;

  for (const v of values) {
    if (v.status === "empty" || v.supersededAt) continue;
    nonEmptyCount += 1;
    if (v.isPilot) pilotCount += 1;
    const vs = v.verificationStatus ?? "unverified";
    if (vs === "verified") verifiedCount += 1;
    else if (vs === "needs_revision") needsRevisionCount += 1;
    else unverifiedCount += 1;
  }

  // Group extraction observations (those with fieldId) by fieldId
  const obsByField = new Map<string, (typeof observations)[number][]>();
  for (const o of observations) {
    if (!o.fieldId) continue;
    const list = obsByField.get(o.fieldId) ?? [];
    list.push(o);
    obsByField.set(o.fieldId, list);
  }

  let dualAwaitingSecondCount = 0;
  let dualDiscrepancyCount = 0;
  let dualDistinctConditionsCount = 0;
  let dualAgreedCount = 0;

  for (const list of obsByField.values()) {
    // Only count unreconciled pairs toward outstanding dual verification checks
    const allReconciled = list.length >= 2 && list.every((o) => Boolean(o.reconciledAt));
    if (allReconciled) continue;
    if (list.length < 2) {
      dualAwaitingSecondCount += 1;
    } else {
      const cmp = compareDualExtractionObservations(list[0], list[1]);
      if (cmp.kind === "agreed") dualAgreedCount += 1;
      else if (cmp.kind === "distinct_conditions") dualDistinctConditionsCount += 1;
      else dualDiscrepancyCount += 1;
    }
  }

  const outstandingCount =
    mode === "single"
      ? 0
      : mode === "second_reviewer"
        ? unverifiedCount + needsRevisionCount
        : dualAwaitingSecondCount + dualDiscrepancyCount;

  return {
    nonEmptyCount,
    pilotCount,
    verifiedCount,
    needsRevisionCount,
    unverifiedCount,
    dualAwaitingSecondCount,
    dualDiscrepancyCount,
    dualDistinctConditionsCount,
    dualAgreedCount,
    outstandingCount,
  };
}

export type MaterialExtractionShape = {
  status: string;
  value?: string | null;
  unit?: string | null;
  conditionNote?: string | null;
  sourceLocation?: string | null;
  pdfVersionId?: string | null;
};

/**
 * Checks whether any material extraction field changed between prior and next rows.
 * Ignores pure isPilot graduation so graduating pilot data never triggers false impact flags.
 */
export function hasExtractionValueChanged(prior: MaterialExtractionShape, next: MaterialExtractionShape): boolean {
  return (
    prior.status !== next.status ||
    (prior.value ?? null) !== (next.value ?? null) ||
    (prior.unit ?? null) !== (next.unit ?? null) ||
    (prior.conditionNote ?? null) !== (next.conditionNote ?? null) ||
    (prior.sourceLocation ?? null) !== (next.sourceLocation ?? null) ||
    (prior.pdfVersionId ?? null) !== (next.pdfVersionId ?? null)
  );
}

export type FinalExportBlocker = {
  code: "impact_findings" | "impact_answers";
  count: number;
  message: string;
  href: string;
};

export function evaluateFinalExportReadiness({
  unresolvedImpactFindings,
  unresolvedImpactAnswers,
}: {
  unresolvedImpactFindings: number;
  unresolvedImpactAnswers: number;
}): { canExportFinal: boolean; blockers: FinalExportBlocker[] } {
  const blockers: FinalExportBlocker[] = [];
  if (unresolvedImpactFindings > 0) {
    blockers.push({
      code: "impact_findings",
      count: unresolvedImpactFindings,
      message: `${unresolvedImpactFindings} structured finding${unresolvedImpactFindings === 1 ? "" : "s"} require${unresolvedImpactFindings === 1 ? "s" : ""} impact review after upstream changes.`,
      href: "/synthesis?view=answers#impact-review",
    });
  }
  if (unresolvedImpactAnswers > 0) {
    blockers.push({
      code: "impact_answers",
      count: unresolvedImpactAnswers,
      message: `${unresolvedImpactAnswers} overall RQ answer${unresolvedImpactAnswers === 1 ? "" : "s"} require${unresolvedImpactAnswers === 1 ? "s" : ""} impact review after upstream changes.`,
      href: "/synthesis?view=answers#impact-review",
    });
  }
  return {
    canExportFinal: blockers.length === 0,
    blockers,
  };
}

export type ExtractionEvidenceEligibilityResult = {
  eligible: boolean;
  reason?: string;
};

export type DualExtractionFieldState = {
  hasReconciledPair: boolean;
};

/**
 * Returns true only when at least 2 distinct reviewers submitted non-pilot
 * independent observations for a (study, field) and all are reconciled.
 */
export function isDualObservationPairReconciled(
  observations: readonly {
    reviewerId: string;
    reconciledAt: Date | string | null;
    isPilot?: boolean | null;
  }[],
): boolean {
  if (observations.length < 2) return false;
  const distinctReviewers = new Set(observations.map((o) => o.reviewerId));
  if (distinctReviewers.size < 2) return false;
  return observations.every((o) => Boolean(o.reconciledAt) && !o.isPilot);
}

/**
 * Returns true when a (study, field) has been resolved by keeping two distinct,
 * non-pilot independent observations as separate condition-specific outcomes.
 */
export function isDualFieldSupersededByConditionOutcomes(
  observations: readonly {
    reviewerId: string;
    reconciledAt: Date | string | null;
    isPilot?: boolean | null;
    reconciliationDisposition?: string | null;
  }[],
): boolean {
  return (
    isDualObservationPairReconciled(observations) &&
    observations.every((o) => o.reconciliationDisposition === "kept_both_conditions")
  );
}

/**
 * Single shared eligibility rule for synthesis options, finding creation/linking,
 * final export filtering, and final-export readiness gates.
 */
export function evaluateExtractionEvidenceEligibility(
  mode: "single" | "second_reviewer" | "dual_independent",
  study: { pool: string; finalDecision: string },
  ev: {
    status: string;
    isPilot?: boolean | null;
    verificationStatus?: string | null;
    supersededAt?: Date | string | null;
  },
  dualState: DualExtractionFieldState = { hasReconciledPair: false },
): ExtractionEvidenceEligibilityResult {
  if (study.pool !== "formal" || study.finalDecision !== "included") {
    return { eligible: false, reason: "Only formally included studies can be cited in final synthesis." };
  }
  if (ev.status === "empty") {
    return { eligible: false, reason: "Empty extraction cells cannot be cited." };
  }
  if (ev.supersededAt) {
    return {
      eligible: false,
      reason: "This extraction value was superseded by condition-specific measurements and cannot enter synthesis or final exports.",
    };
  }
  if (ev.isPilot) {
    return { eligible: false, reason: "Pilot extraction values must be graduated to formal before entering synthesis." };
  }
  if (ev.verificationStatus === "needs_revision") {
    return { eligible: false, reason: "Extraction values flagged as needing revision cannot enter synthesis." };
  }
  if (mode === "second_reviewer" && ev.verificationStatus !== "verified") {
    return {
      eligible: false,
      reason: "Second-reviewer verification is required before this value can enter synthesis.",
    };
  }
  if (mode === "dual_independent") {
    if (!dualState.hasReconciledPair) {
      return {
        eligible: false,
        reason: "Dual-independent mode requires two distinct, non-pilot, reconciled independent observations for this field.",
      };
    }
    if (ev.verificationStatus !== "verified") {
      return {
        eligible: false,
        reason: "Dual-independent verification must be reconciled and verified before entering synthesis.",
      };
    }
  }
  return { eligible: true };
}

/**
 * Mode-independent eligibility check for a condition-specific outcome row.
 * Derived outcomes retain a link to their source observation so pilot origin
 * blocks final synthesis/export even after switching to single or second-reviewer mode.
 */
export function isOutcomeEligibleForFinalEvidence(
  study: { pool: string; finalDecision: string },
  outcome: { sourceObservationId?: string | null },
  sourceObservation?: { isPilot?: boolean | null } | null,
): ExtractionEvidenceEligibilityResult {
  if (study.pool !== "formal" || study.finalDecision !== "included") {
    return { eligible: false, reason: "Only formally included studies can be cited in final synthesis." };
  }
  if (outcome.sourceObservationId) {
    if (!sourceObservation) {
      return {
        eligible: false,
        reason: "The source observation for this derived measurement was deleted. Remove or re-record this measurement before final export.",
      };
    }
    if (sourceObservation.isPilot) {
      return {
        eligible: false,
        reason: "This measurement came from a pilot observation and must be graduated to formal before entering synthesis or final exports.",
      };
    }
  }
  return { eligible: true };
}

/**
 * Returns true when a finding source originally cited a specific extraction value
 * or condition-specific outcome (snapshot/revision recorded), and the target row
 * was subsequently deleted (ON DELETE SET NULL cleared the foreign key).
 * Distinct from an intentional whole-study citation, which has neither snapshot nor revision.
 */
export function isOrphanedMeasurementCitation(src: {
  extractionValueId?: string | null;
  outcomeId?: string | null;
  citedRevision?: number | null;
  citedValueSnapshot?: string | null;
}): boolean {
  return (
    !src.extractionValueId &&
    !src.outcomeId &&
    ((src.citedRevision !== null && src.citedRevision !== undefined) || Boolean(src.citedValueSnapshot))
  );
}

export type BlindableDualObservation = {
  id: string;
  fieldId: string | null;
  reviewerId: string;
  value: string;
  unit: string | null;
  conditionNote: string | null;
  sourceLocation: string | null;
  note: string | null;
  isPilot: boolean;
  reconciledAt: string | null;
  reconciliationDisposition: string | null;
};

/**
 * Redacts peer independent extraction observations on the SERVER before they
 * reach the browser whenever fewer than 2 distinct reviewers have submitted
 * for a given fieldId.
 */
export function redactBlindedDualObservations<T extends BlindableDualObservation>(
  observations: readonly T[],
  currentUserId: string,
): {
  observations: (T & { blinded?: boolean })[];
  visibleReviewerIds: string[];
} {
  const reviewersByField = new Map<string, Set<string>>();
  for (const o of observations) {
    if (!o.fieldId) continue;
    const set = reviewersByField.get(o.fieldId) ?? new Set<string>();
    set.add(o.reviewerId);
    reviewersByField.set(o.fieldId, set);
  }

  const visibleReviewerIds = new Set<string>();
  const redacted = observations.map((o): T & { blinded?: boolean } => {
    const distinctReviewers = o.fieldId ? (reviewersByField.get(o.fieldId)?.size ?? 0) : 0;
    const isBlindedPeer = distinctReviewers < 2 && o.reviewerId !== currentUserId;
    if (isBlindedPeer) {
      return {
        ...o,
        reviewerId: "__blinded__",
        value: "",
        unit: null,
        conditionNote: null,
        sourceLocation: null,
        note: null,
        isPilot: false,
        blinded: true,
      };
    }
    visibleReviewerIds.add(o.reviewerId);
    return { ...o, blinded: false };
  });

  return {
    observations: redacted,
    visibleReviewerIds: [...visibleReviewerIds],
  };
}
