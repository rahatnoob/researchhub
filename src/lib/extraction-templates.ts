// =============================================================
// EXTRACTION TEMPLATES, READING PASSES & GAP HELPERS
// Browser-safe (NO "server-only", next/*, or react imports) so
// client forms, seed-core.ts, and Node DAL tests can import it.
// =============================================================

export type ExtractionFieldType = "text" | "number_unit" | "select" | "multi_select" | "boolean";
export type ExtractionValueStatus = "empty" | "extracted" | "nr" | "na";
export type StudyRelevanceLevel = "high" | "medium" | "low";
export type ExistingReviewType =
  | "unverified"
  | "systematic_review"
  | "scoping_review"
  | "mapping_study"
  | "narrative_survey"
  | "bibliometric"
  | "other";
export type OverlapDecision =
  | "not_assessed"
  | "substantial_overlap"
  | "exact_duplicate"
  | "outdated_coverage"
  | "different_question"
  | "different_methodology"
  | "complementary_scope"
  | "excludes_population"
  | "omits_dimension"
  | "ongoing_registered"
  | "narrative_only"
  | "insufficient_information";
export type GapStatus =
  | "candidate"
  | "under_investigation"
  | "justified"
  | "formally_assessed"
  | "verified"
  | "addressed"
  | "out_of_scope";
export type GapValidationStage = "exploratory" | "formal";
export type GapFormalOutcome = "supported" | "partially_supported" | "inconclusive" | "refuted";
export type GapLinkStance = "supports" | "challenges" | "previous_review";

export type ExtractionFieldSpec = {
  key: string;
  label: string;
  readingPass: 1 | 2 | 3 | 4;
  fieldType: ExtractionFieldType;
  options?: string[];
  isStarter?: boolean;
  isComparisonContext?: boolean;
};

export type ExtractionTemplate = {
  id: "general_cs" | "uav_vio" | "ml_benchmarks" | "iot_security" | "blank";
  name: string;
  description: string;
  fields: ExtractionFieldSpec[];
};

export const EXTRACTION_TEMPLATES: ExtractionTemplate[] = [
  {
    id: "general_cs",
    name: "General CS & Engineering",
    description: "Balanced default schema for empirical computing and engineering systematic reviews.",
    fields: [
      { key: "research_objective", label: "Research Objective", readingPass: 1, fieldType: "text", isStarter: true },
      { key: "research_problem", label: "Research Problem", readingPass: 1, fieldType: "text" },
      { key: "method_algorithm", label: "Method / Algorithm", readingPass: 2, fieldType: "text", isStarter: true },
      { key: "hardware_platform", label: "Hardware / Platform", readingPass: 2, fieldType: "text", isStarter: true, isComparisonContext: true },
      { key: "dataset_environment", label: "Dataset / Environment", readingPass: 2, fieldType: "text", isStarter: true, isComparisonContext: true },
      { key: "evaluation_metrics", label: "Evaluation Metrics", readingPass: 3, fieldType: "text", isComparisonContext: true },
      { key: "primary_result", label: "Primary Reported Result", readingPass: 3, fieldType: "number_unit" },
      { key: "computational_cost", label: "Computational Cost / Latency", readingPass: 3, fieldType: "number_unit" },
      { key: "baseline_comparison", label: "Baseline / Comparison", readingPass: 3, fieldType: "text" },
      { key: "main_findings", label: "Main Findings", readingPass: 3, fieldType: "text", isStarter: true },
    ],
  },
  {
    id: "uav_vio",
    name: "UAV / Robotics / VIO",
    description: "All 16 technical columns from Guide §14, with §17 starter mode flags and comparability tags.",
    fields: [
      { key: "research_objective", label: "Research Objective", readingPass: 1, fieldType: "text", isStarter: true },
      { key: "research_problem", label: "Research Problem", readingPass: 1, fieldType: "text" },
      { key: "method_algorithm", label: "Method / Algorithm", readingPass: 2, fieldType: "text", isStarter: true },
      {
        key: "vio_category",
        label: "VIO Category",
        readingPass: 2,
        fieldType: "select",
        options: ["Feature-based", "Direct", "Learning-based", "Hybrid", "Other"],
      },
      {
        key: "sensors",
        label: "Sensors",
        readingPass: 2,
        fieldType: "multi_select",
        options: ["Monocular camera", "Stereo camera", "RGB-D", "Event camera", "IMU", "LiDAR", "Other"],
      },
      {
        key: "hardware_platform",
        label: "Hardware / Platform",
        readingPass: 2,
        fieldType: "text",
        isStarter: true,
        isComparisonContext: true,
      },
      {
        key: "dataset_environment",
        label: "Dataset / Environment",
        readingPass: 2,
        fieldType: "text",
        isStarter: true,
        isComparisonContext: true,
      },
      {
        key: "uav_deployment",
        label: "UAV Deployment",
        readingPass: 2,
        fieldType: "select",
        options: ["Simulation", "Dataset benchmark", "General robot", "Real UAV flight test", "Other"],
        isComparisonContext: true,
      },
      {
        key: "evaluation_metrics",
        label: "Evaluation Metrics",
        readingPass: 3,
        fieldType: "multi_select",
        options: ["ATE", "RPE", "RMSE", "Drift", "Success rate", "Latency / FPS", "CPU / RAM", "Power / Energy"],
        isComparisonContext: true,
      },
      { key: "localization_accuracy", label: "Localization Accuracy", readingPass: 3, fieldType: "number_unit" },
      { key: "computational_efficiency", label: "Computational Efficiency", readingPass: 3, fieldType: "number_unit" },
      { key: "memory_usage", label: "Memory Usage", readingPass: 3, fieldType: "number_unit" },
      { key: "power_consumption", label: "Power Consumption", readingPass: 3, fieldType: "number_unit" },
      {
        key: "robustness_conditions",
        label: "Robustness Conditions",
        readingPass: 3,
        fieldType: "multi_select",
        options: ["Low light", "Motion blur", "Low texture", "Dynamic objects", "Aggressive flight", "Outdoor / weather"],
      },
      { key: "baseline_comparison", label: "Baseline / Comparison", readingPass: 3, fieldType: "text" },
      { key: "main_findings", label: "Main Findings", readingPass: 3, fieldType: "text", isStarter: true },
    ],
  },
  {
    id: "ml_benchmarks",
    name: "ML / AI & Benchmarks",
    description: "Tailored for machine learning model comparisons, datasets, compute cost, and ablations.",
    fields: [
      { key: "research_objective", label: "Research Objective", readingPass: 1, fieldType: "text", isStarter: true },
      { key: "research_problem", label: "Research Problem", readingPass: 1, fieldType: "text" },
      { key: "model_architecture", label: "Model / Architecture", readingPass: 2, fieldType: "text", isStarter: true },
      {
        key: "training_paradigm",
        label: "Training Paradigm",
        readingPass: 2,
        fieldType: "select",
        options: ["Supervised", "Self-supervised", "Reinforcement learning", "Zero/Few-shot", "Hybrid", "Other"],
      },
      { key: "datasets_benchmarks", label: "Datasets / Benchmarks", readingPass: 2, fieldType: "text", isStarter: true, isComparisonContext: true },
      { key: "hardware_compute", label: "Hardware / Compute", readingPass: 2, fieldType: "text", isStarter: true, isComparisonContext: true },
      { key: "evaluation_metrics", label: "Evaluation Metrics", readingPass: 3, fieldType: "text", isComparisonContext: true },
      { key: "primary_metric_score", label: "Primary Metric Score", readingPass: 3, fieldType: "number_unit" },
      { key: "inference_latency", label: "Inference Latency / Throughput", readingPass: 3, fieldType: "number_unit" },
      { key: "model_size_memory", label: "Model Size / Memory", readingPass: 3, fieldType: "number_unit" },
      { key: "baselines", label: "Baselines Compared", readingPass: 3, fieldType: "text" },
      { key: "main_findings", label: "Main Findings", readingPass: 3, fieldType: "text", isStarter: true },
    ],
  },
  {
    id: "iot_security",
    name: "IoT / Systems / Security",
    description: "Designed for embedded systems, IoT deployments, intrusion detection, and overhead analyses.",
    fields: [
      { key: "research_objective", label: "Research Objective", readingPass: 1, fieldType: "text", isStarter: true },
      { key: "research_problem", label: "Research Problem", readingPass: 1, fieldType: "text" },
      { key: "method_protocol", label: "Method / Protocol", readingPass: 2, fieldType: "text", isStarter: true },
      { key: "threat_system_model", label: "Threat / System Model", readingPass: 2, fieldType: "text" },
      { key: "target_hardware", label: "Target Hardware / Platform", readingPass: 2, fieldType: "text", isStarter: true, isComparisonContext: true },
      { key: "dataset_testbed", label: "Dataset / Testbed", readingPass: 2, fieldType: "text", isStarter: true, isComparisonContext: true },
      {
        key: "deployment_env",
        label: "Deployment Environment",
        readingPass: 2,
        fieldType: "select",
        options: ["Simulation", "Emulation / Testbed", "Lab prototype", "Real-world deployment", "Other"],
        isComparisonContext: true,
      },
      { key: "evaluation_metrics", label: "Evaluation Metrics", readingPass: 3, fieldType: "text", isComparisonContext: true },
      { key: "detection_accuracy", label: "Primary Accuracy / Detection", readingPass: 3, fieldType: "number_unit" },
      { key: "latency_overhead", label: "Latency / Overhead", readingPass: 3, fieldType: "number_unit" },
      { key: "energy_memory_footprint", label: "Energy / Memory Footprint", readingPass: 3, fieldType: "number_unit" },
      { key: "main_findings", label: "Main Findings", readingPass: 3, fieldType: "text", isStarter: true },
    ],
  },
  {
    id: "blank",
    name: "Blank / Custom",
    description: "Start empty and define your own extraction columns from scratch.",
    fields: [],
  },
];

export function getExtractionTemplate(templateId: string): ExtractionTemplate | undefined {
  return EXTRACTION_TEMPLATES.find((t) => t.id === templateId);
}

export function templateFieldRows(tenantId: string, reviewId: string, templateId: string) {
  const tpl = getExtractionTemplate(templateId);
  if (!tpl) return [];
  return tpl.fields.map((f, idx) => ({
    tenantId,
    reviewId,
    key: f.key,
    label: f.label,
    readingPass: f.readingPass,
    fieldType: f.fieldType,
    options: f.options ?? [],
    isStarter: f.isStarter ?? false,
    isComparisonContext: f.isComparisonContext ?? false,
    position: idx,
  }));
}

export function slugifyFieldKey(label: string, existingKeys: Iterable<string>): string {
  const taken = new Set([...existingKeys].map((k) => k.toLowerCase()));
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 44) || "field";
  if (!taken.has(base)) return base;
  for (let i = 2; i < 999; i++) {
    const candidate = `${base}_${i}`.slice(0, 50);
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}_${Date.now().toString(36)}`.slice(0, 50);
}

export type ExtractableValueShape = {
  status: ExtractionValueStatus;
  value?: string | null;
  unit?: string | null;
  conditionNote?: string | null;
  sourceLocation?: string | null;
};

export function formatExtractionCell(v: ExtractableValueShape | undefined): string {
  if (!v || v.status === "empty") return "";
  if (v.status === "nr") return "NR";
  if (v.status === "na") return "NA";
  const parts: string[] = [];
  const main = [v.value?.trim(), v.unit?.trim()].filter(Boolean).join(" ");
  if (main) parts.push(main);
  if (v.conditionNote?.trim()) parts.push(`[${v.conditionNote.trim()}]`);
  if (v.sourceLocation?.trim()) parts.push(`(${v.sourceLocation.trim()})`);
  return parts.join(" ");
}

export const READING_PASS_META: Record<
  1 | 2 | 3 | 4,
  { title: string; sections: string; tip: string }
> = {
  1: {
    title: "Pass 1 · Abstract & Intro",
    sections: "Abstract, Introduction, Related Work",
    tip: "Capture the problem, research objective, claimed contribution, and initial relevance. Do not rely on the abstract alone for quantitative claims.",
  },
  2: {
    title: "Pass 2 · Methodology",
    sections: "Methodology, Experimental Setup",
    tip: "Record assumptions, algorithm/method, sensors/hardware, dataset, environment, and citation-chasing provenance (seeded from parent paper).",
  },
  3: {
    title: "Pass 3 · Results & Discussion",
    sections: "Results, Tables/Figures, Discussion, Limitations",
    tip: "Record exact reported values and units alongside experimental conditions and source location (page/table/figure). Use NR for Not Reported and NA for Not Applicable.",
  },
  4: {
    title: "Pass 4 · Critical Analysis",
    sections: "Limitations, Conclusion, Future Work",
    tip: "Separate what the authors acknowledge from your own critical observation. Look for debate evidence and check multiple papers before calling something a gap.",
  },
};

export const READING_STATUS_LABELS: Record<string, string> = {
  not_screened: "Not screened",
  title_screened: "Title screened",
  abstract_screened: "Abstract screened",
  full_text_needed: "Full text needed",
  full_text_read: "Full text read",
  included: "Included",
  excluded: "Excluded",
  background_only: "Background only",
};

export const DISCOVERY_METHOD_LABELS: Record<string, string> = {
  database: "Database search",
  backward_citation: "Backward citation",
  forward_citation: "Forward citation",
  related: "Related paper",
  manual: "Manual / seed",
};

export const RELEVANCE_LABELS: Record<StudyRelevanceLevel, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export const EXTRACTION_FIELD_TYPE_LABELS: Record<ExtractionFieldType, string> = {
  text: "Text",
  number_unit: "Number + unit",
  select: "Single select",
  multi_select: "Multi-select",
  boolean: "Yes / No",
};

export const EXTRACTION_VALUE_STATUS_LABELS: Record<ExtractionValueStatus, string> = {
  empty: "Empty",
  extracted: "Extracted",
  nr: "NR (Not Reported)",
  na: "NA (Not Applicable)",
};

export const EXISTING_REVIEW_TYPE_LABELS: Record<ExistingReviewType, string> = {
  unverified: "Unverified",
  systematic_review: "Systematic review",
  scoping_review: "Scoping review",
  mapping_study: "Mapping study",
  narrative_survey: "Narrative survey",
  bibliometric: "Bibliometric review",
  other: "Other",
};

export const OVERLAP_DECISION_META: Record<OverlapDecision, { label: string; guidance: string }> = {
  not_assessed: {
    label: "Not assessed",
    guidance: "Inspect scope, dates, and dimensions before judging overlap.",
  },
  substantial_overlap: {
    label: "Substantial overlap",
    guidance: "Verify whether your scope, methods, or time window adds distinct value.",
  },
  exact_duplicate: {
    label: "Exact duplicate / recent",
    guidance: "Consider a different question or narrower topic.",
  },
  outdated_coverage: {
    label: "Outdated coverage",
    guidance: "An updated review may be justified if substantial new evidence exists.",
  },
  different_question: {
    label: "Different question",
    guidance: "Same domain, different question — focus your scope clearly.",
  },
  different_methodology: {
    label: "Different methodology",
    guidance: "Document how your systematic synthesis improves methodological rigor.",
  },
  complementary_scope: {
    label: "Complementary scope",
    guidance: "Explain clearly how the two reviews complement each other.",
  },
  excludes_population: {
    label: "Excludes population",
    guidance: "Verify whether covering your narrower population is justified.",
  },
  omits_dimension: {
    label: "Omits key dimension",
    guidance: "Test whether the omitted evaluation dimension has sufficient primary evidence.",
  },
  ongoing_registered: {
    label: "Ongoing / registered",
    guidance: "Discuss overlap, timing, and differentiation with your supervisor.",
  },
  narrative_only: {
    label: "Narrative survey only",
    guidance: "A systematic review may be justified if rigorous synthesis is needed.",
  },
  insufficient_information: {
    label: "Insufficient information",
    guidance: "Obtain full text or search appendix before declaring a gap.",
  },
};

export const GAP_STATUS_LABELS: Record<GapStatus, string> = {
  candidate: "Candidate",
  under_investigation: "Under investigation",
  justified: "Justified for research",
  formally_assessed: "Formally assessed",
  verified: "Verified",
  addressed: "Already addressed",
  out_of_scope: "Out of scope",
};

export const GAP_FORMAL_OUTCOME_LABELS: Record<GapFormalOutcome, string> = {
  supported: "Supported",
  partially_supported: "Partially supported",
  inconclusive: "Inconclusive",
  refuted: "Refuted",
};

export const GAP_VALIDATION_STAGE_LABELS: Record<GapValidationStage, string> = {
  exploratory: "Exploratory",
  formal: "Formal",
};

export const GAP_LINK_STANCE_LABELS: Record<GapLinkStance, string> = {
  supports: "Supports gap",
  challenges: "Challenges / counter-evidence",
  previous_review: "Previous review checked",
};

export const DEFAULT_EXISTING_REVIEW_DIMENSIONS = [
  "Target population?",
  "Hardware / deployment?",
  "Primary outcome compared?",
  "Resource / energy analysis?",
];

export const DEBATE_SIGNAL_OPTIONS = [
  "Conflicting findings",
  "Competing methods",
  "Repeated limitations",
  "Inconsistent evaluation",
  "Emerging technology",
  "Missing deployment evidence",
];

export function summarizeGapVerification(
  links: { stance: GapLinkStance; studyId?: string }[],
  studiesById?: Map<string, { pool: string; finalDecision: string }>,
) {
  let supportsCount = 0;
  let challengesCount = 0;
  let previousReviewsCount = 0;
  let exploratorySupportsCount = 0;
  let formalIncludedSupportsCount = 0;
  let exploratoryChallengesCount = 0;
  let formalIncludedChallengesCount = 0;

  for (const l of links) {
    const study = l.studyId && studiesById ? studiesById.get(l.studyId) : undefined;
    const isFormalIncluded = study?.pool === "formal" && study.finalDecision === "included";
    const isExploratory = study?.pool === "exploratory";

    if (l.stance === "supports") {
      supportsCount += 1;
      if (isFormalIncluded) formalIncludedSupportsCount += 1;
      else if (isExploratory) exploratorySupportsCount += 1;
    } else if (l.stance === "challenges") {
      challengesCount += 1;
      if (isFormalIncluded) formalIncludedChallengesCount += 1;
      else if (isExploratory) exploratoryChallengesCount += 1;
    } else if (l.stance === "previous_review") {
      previousReviewsCount += 1;
    }
  }

  let nextSuggestedAction: string;
  if (supportsCount === 0) {
    nextSuggestedAction = "Link supporting evidence from exploratory or formal reading.";
  } else if (supportsCount < 2) {
    nextSuggestedAction = "Corroborate with at least one additional supporting paper.";
  } else if (challengesCount === 0) {
    nextSuggestedAction = "Actively search for counter-evidence that challenges this gap.";
  } else if (previousReviewsCount === 0) {
    nextSuggestedAction = "Link an existing systematic review or survey you checked.";
  } else if (formalIncludedSupportsCount < 2) {
    nextSuggestedAction = "Ready for exploratory justification; verify later with formally included studies.";
  } else {
    nextSuggestedAction = "Ready for formal gap assessment based on included evidence.";
  }

  return {
    supportsCount,
    challengesCount,
    previousReviewsCount,
    exploratorySupportsCount,
    formalIncludedSupportsCount,
    exploratoryChallengesCount,
    formalIncludedChallengesCount,
    needsCorroboration: supportsCount < 2,
    nextSuggestedAction,
  };
}
