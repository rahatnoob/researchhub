// =============================================================
// PROTOCOL READINESS & LEGACY UPGRADE ENGINE
// Browser-safe pure TS (no server-only, DB, or React imports).
// Enforces the identical 11-item Comprehensive Mandatory Core
// across both Beginner and Advanced experience modes.
// =============================================================

export type ReadinessSeverity = "required" | "recommended" | "optional";

export type ProtocolReadinessCheck = {
  key: string;
  section: string;
  label: string;
  severity: ReadinessSeverity;
  passed: boolean;
  detail: string;
  href: string;
};

export type ProtocolReadinessInput = {
  topic: string;
  objective?: string | null;
  objectivesCount: number;
  questions: { id: string; code: string; evidencePlan?: string | null }[];
  inclusionCount: number;
  exclusionCount: number;
  searchStrategyNotes?: string | null;
  plannedDatabases?: string | null;
  screeningMode?: string | null;
  qualityPlan?: string | null;
  qualityJustification?: string | null;
  synthesisPlan?: string | null;
  synthesisRationale?: string | null;
  extractionFieldsCount: number;
  searchesCount: number;
  topicApprovedAt?: Date | string | null;
  registryName?: string | null;
  registryId?: string | null;
  registryUrl?: string | null;
  unverifiedCriticalImportCount?: number;
};

export type ProtocolReadinessResult = {
  checks: ProtocolReadinessCheck[];
  required: ProtocolReadinessCheck[];
  recommended: ProtocolReadinessCheck[];
  optional: ProtocolReadinessCheck[];
  requiredPassed: number;
  requiredTotal: number;
  canLock: boolean;
  missingRequired: ProtocolReadinessCheck[];
  outstandingRecommended: ProtocolReadinessCheck[];
};

const nonEmpty = (val?: string | null) => Boolean(val && val.trim().length > 0);

export function evaluateProtocolReadiness(input: ProtocolReadinessInput): ProtocolReadinessResult {
  const missingPlanRqs = input.questions.filter((q) => !nonEmpty(q.evidencePlan));
  const hasObjective = nonEmpty(input.objective) || input.objectivesCount > 0;
  const hasQualityPlan = nonEmpty(input.qualityPlan) || nonEmpty(input.qualityJustification);
  const hasSynthesisPlan = nonEmpty(input.synthesisPlan) || nonEmpty(input.synthesisRationale);
  const hasRegistration =
    nonEmpty(input.registryName) || nonEmpty(input.registryId) || nonEmpty(input.registryUrl);
  const unverifiedCritical = input.unverifiedCriticalImportCount ?? 0;

  const checks: ProtocolReadinessCheck[] = [
    {
      key: "primary_topic",
      section: "01",
      label: "Primary research topic",
      severity: "required",
      passed: input.topic.trim().length >= 5,
      detail:
        input.topic.trim().length >= 5
          ? "Core research problem / topic is defined."
          : "Describe the primary research topic (at least 5 characters).",
      href: "/protocol#section-01",
    },
    {
      key: "review_objective",
      section: "01",
      label: "Review objective",
      severity: "required",
      passed: hasObjective,
      detail: hasObjective
        ? "Overall objective or specific ROs recorded."
        : "Add a review objective or at least one research objective (RO).",
      href: "/protocol#section-01",
    },
    {
      key: "research_questions",
      section: "02",
      label: "Research questions",
      severity: "required",
      passed: input.questions.length >= 1,
      detail:
        input.questions.length >= 1
          ? `${input.questions.length} research question${input.questions.length === 1 ? "" : "s"} defined.`
          : "Add at least 1 research question (RQ).",
      href: "/protocol#section-02",
    },
    {
      key: "rq_evidence_plans",
      section: "02",
      label: "Evidence plan per question",
      severity: "required",
      passed: input.questions.length > 0 && missingPlanRqs.length === 0,
      detail:
        input.questions.length === 0
          ? "Add research questions first, then record what evidence will answer each RQ."
          : missingPlanRqs.length === 0
            ? "Every research question has an evidence plan."
            : `Missing evidence plan for: ${missingPlanRqs.map((q) => q.code).join(", ")}.`,
      href: "/protocol#section-02",
    },
    {
      key: "eligibility_criteria",
      section: "03",
      label: "Inclusion and exclusion criteria",
      severity: "required",
      passed: input.inclusionCount >= 1 && input.exclusionCount >= 1,
      detail:
        input.inclusionCount >= 1 && input.exclusionCount >= 1
          ? `${input.inclusionCount} IC and ${input.exclusionCount} EC defined.`
          : input.inclusionCount === 0 && input.exclusionCount === 0
            ? "Add at least 1 inclusion criterion (IC) and at least 1 exclusion criterion (EC)."
            : input.inclusionCount === 0
              ? "Add at least 1 inclusion criterion (IC)."
              : "Add at least 1 exclusion criterion (EC).",
      href: "/protocol#section-03",
    },
    {
      key: "search_strategy",
      section: "04",
      label: "Search strategy",
      severity: "required",
      passed: nonEmpty(input.searchStrategyNotes),
      detail: nonEmpty(input.searchStrategyNotes)
        ? "Search strategy notes documented."
        : "Document concept terms, Boolean approach, or search strategy notes.",
      href: "/protocol#section-04",
    },
    {
      key: "planned_databases",
      section: "05",
      label: "Planned databases and sources",
      severity: "required",
      passed: nonEmpty(input.plannedDatabases),
      detail: nonEmpty(input.plannedDatabases)
        ? "Planned databases and supplementary sources listed."
        : "Specify which databases and sources you will search (e.g. Scopus, IEEE Xplore, Web of Science).",
      href: "/protocol#section-05",
    },
    {
      key: "screening_methodology",
      section: "06",
      label: "Confirmed screening methodology",
      severity: "required",
      passed: nonEmpty(input.screeningMode),
      detail: nonEmpty(input.screeningMode)
        ? `Screening mode set (${input.screeningMode === "dual_blind" ? "dual-blind" : "single reviewer"}).`
        : "Confirm single-reviewer or dual-blind screening methodology.",
      href: "/protocol#section-06",
    },
    {
      key: "quality_plan",
      section: "08",
      label: "Quality assessment plan or justification",
      severity: "required",
      passed: hasQualityPlan,
      detail: hasQualityPlan
        ? nonEmpty(input.qualityPlan)
          ? "Quality appraisal plan documented."
          : "Justification for omitting formal quality appraisal documented."
        : "Add a quality assessment plan or document why formal appraisal is not applied.",
      href: "/protocol#section-08",
    },
    {
      key: "synthesis_approach",
      section: "09",
      label: "Synthesis approach",
      severity: "required",
      passed: hasSynthesisPlan,
      detail: hasSynthesisPlan
        ? "Synthesis approach and plan documented."
        : "Document how included studies will be synthesized (narrative, thematic, quantitative, or meta-analysis).",
      href: "/protocol#section-09",
    },
  ];

  // Include import verification requirement whenever an active draft import has unverified critical fields.
  if (unverifiedCritical > 0) {
    checks.push({
      key: "protocol_import_verification",
      section: "1A",
      label: "Critical imported field verification",
      severity: "required",
      passed: false,
      detail: `${unverifiedCritical} critical imported protocol field${unverifiedCritical === 1 ? "" : "s"} awaiting individual verification.`,
      href: "/protocol/import",
    });
  }

  checks.push(
    {
      key: "extraction_template",
      section: "07",
      label: "Detailed extraction template",
      severity: "recommended",
      passed: input.extractionFieldsCount > 0,
      detail:
        input.extractionFieldsCount > 0
          ? `${input.extractionFieldsCount} extraction field${input.extractionFieldsCount === 1 ? "" : "s"} configured.`
          : "Configure extraction fields before extraction begins (can be refined via amendments).",
      href: "/studies?sheet=extraction",
    },
    {
      key: "pilot_search",
      section: "04",
      label: "Preliminary search testing",
      severity: "recommended",
      passed: input.searchesCount > 0,
      detail:
        input.searchesCount > 0
          ? `${input.searchesCount} search log${input.searchesCount === 1 ? "" : "s"} recorded.`
          : "Run an exploratory or pilot search to check query sensitivity and workload.",
      href: "/searches?pool=exploratory",
    },
    {
      key: "supervisor_approval",
      section: "01",
      label: "Supervisor approval",
      severity: "recommended",
      passed: Boolean(input.topicApprovedAt),
      detail: input.topicApprovedAt
        ? "Topic approved by supervisor."
        : "Request supervisor topic sign-off before committing to formal screening.",
      href: "/#workflow",
    },
    {
      key: "protocol_registration",
      section: "10",
      label: "Protocol registration",
      severity: "optional",
      passed: hasRegistration,
      detail: hasRegistration
        ? "Registry details recorded."
        : "Optional: register your protocol on OSF Registries, PROSPERO, or a similar repository.",
      href: "/protocol#section-10",
    },
  );

  const required = checks.filter((c) => c.severity === "required");
  const recommended = checks.filter((c) => c.severity === "recommended");
  const optional = checks.filter((c) => c.severity === "optional");
  const missingRequired = required.filter((c) => !c.passed);
  const outstandingRecommended = recommended.filter((c) => !c.passed);

  return {
    checks,
    required,
    recommended,
    optional,
    requiredPassed: required.length - missingRequired.length,
    requiredTotal: required.length,
    canLock: missingRequired.length === 0,
    missingRequired,
    outstandingRecommended,
  };
}

export function formatProtocolLockError(result: ProtocolReadinessResult): string | null {
  if (result.canLock) return null;
  const rqMissing = result.missingRequired.some((c) => c.key === "research_questions");
  const icMissing = result.missingRequired.some(
    (c) => c.key === "eligibility_criteria" && c.detail.includes("inclusion criterion (IC)"),
  );
  if (rqMissing || icMissing) {
    const others = result.missingRequired
      .filter((c) => c.key !== "research_questions" && c.key !== "eligibility_criteria")
      .map((c) => c.label.toLowerCase());
    const extra = others.length > 0 ? ` Also complete: ${others.join(", ")}.` : "";
    return `Before locking, add at least 1 research question (RQ) and at least 1 inclusion criterion (IC).${extra}`;
  }
  const labels = result.missingRequired.map((c) => c.label);
  return `Before locking, complete ${result.missingRequired.length} required protocol check${
    result.missingRequired.length === 1 ? "" : "s"
  }: ${labels.join(", ")}.`;
}

export function evaluateLegacyProtocolUpgrade(input: ProtocolReadinessInput): {
  isLegacyGap: boolean;
  missingItems: ProtocolReadinessCheck[];
} {
  const readiness = evaluateProtocolReadiness({ ...input, unverifiedCriticalImportCount: 0 });
  return {
    isLegacyGap: readiness.missingRequired.length > 0,
    missingItems: readiness.missingRequired,
  };
}
