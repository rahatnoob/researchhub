// =============================================================
// SYSTEMATIC LITERATURE REVIEW (SLR) TEMPLATES & LABELS
// Browser-safe constants (no "server-only" or DB imports).
// Grounded in the SLR Beginner's Research Guide (Parts I, V, VII).
// =============================================================

import type {
  EXTRACTION_VERIFICATION_MODES,
  REVIEW_FEATURE_KEYS,
  REVIEW_FRAMEWORKS,
  REVIEW_PHASES,
  REVIEW_SCREENING_MODES,
  REVIEW_STARTING_POINTS,
  REVIEW_TITLE_STYLES,
  ReviewEnabledFeatures,
  ReviewFeatureKey,
} from "@/db/schema";

export type ReviewPhase = (typeof REVIEW_PHASES)[number];
export type ReviewTitleStyle = (typeof REVIEW_TITLE_STYLES)[number];
export type ReviewFramework = (typeof REVIEW_FRAMEWORKS)[number];
export type ReviewScreeningMode = (typeof REVIEW_SCREENING_MODES)[number];
export type ReviewStartingPoint = (typeof REVIEW_STARTING_POINTS)[number];
export type ExtractionVerificationMode = (typeof EXTRACTION_VERIFICATION_MODES)[number];
export type ResolvedReviewFeatures = Record<ReviewFeatureKey, boolean>;

export const LEAN_REVIEW_FEATURES: ResolvedReviewFeatures = {
  topicCoaching: false,
  landscapeGaps: false,
  prismaChecklist: false,
  advancedExtraction: false,
  qualityAppraisal: false,
  manuscriptWorkspace: false,
  recordManager: false,
};

export const BEGINNER_REVIEW_FEATURES: ResolvedReviewFeatures = {
  topicCoaching: true,
  landscapeGaps: true,
  prismaChecklist: false,
  advancedExtraction: false,
  qualityAppraisal: true,
  manuscriptWorkspace: false,
  recordManager: false,
};

export const FULL_REVIEW_FEATURES: ResolvedReviewFeatures = {
  topicCoaching: true,
  landscapeGaps: true,
  prismaChecklist: true,
  advancedExtraction: true,
  qualityAppraisal: true,
  manuscriptWorkspace: true,
  recordManager: true,
};

export type ReviewFeaturePresetKey = "lean" | "beginner" | "full";

export const REVIEW_FEATURE_PRESETS: Record<
  ReviewFeaturePresetKey,
  { label: string; description: string; features: ResolvedReviewFeatures }
> = {
  lean: {
    label: "Lean SLR (Recommended)",
    description: "Core workflow only: scope & RQs, IC/EC protocol, searches, screening + PRISMA diagram, extraction, taxonomy & exports.",
    features: LEAN_REVIEW_FEATURES,
  },
  beginner: {
    label: "Guided Beginner",
    description: "Adds topic coaching & checklists (§1–2, §31–32), existing-review & gap matrices, and quality appraisal for students.",
    features: BEGINNER_REVIEW_FEATURES,
  },
  full: {
    label: "Full Formal / Clinical",
    description: "Enables every module including 42-item PRISMA checklist, 4-pass/blinded extraction, manuscript editor, and record manager.",
    features: FULL_REVIEW_FEATURES,
  },
};

export const REVIEW_FEATURE_META: Record<
  ReviewFeatureKey,
  { label: string; group: "Coaching" | "Rigor" | "Publishing"; summary: string }
> = {
  topicCoaching: {
    label: "Topic coaching & beginner checklists",
    group: "Coaching",
    summary: "Topic balance (§1), Grandma/Newspaper/Citation tests (§2), and 27 Preliminary & Topic-Selection checklist items (§31–32).",
  },
  landscapeGaps: {
    label: "Landscape & gap matrices",
    group: "Coaching",
    summary: "Adds the Landscape & Gaps tab (Existing-review matrix §8, Gap verification §7/§15) and Extraction Sheet 3.",
  },
  prismaChecklist: {
    label: "PRISMA 2020 checklist (42 items)",
    group: "Rigor",
    summary: "Adds the 42-item PRISMA 2020 reporting checklist below the live flow diagram (flow diagram is always enabled).",
  },
  advancedExtraction: {
    label: "4-pass reading & blinded extraction",
    group: "Rigor",
    summary: "Enables Starter mode, 4-pass reading tabs, Repeated outcomes/excerpts, and independent double-blind extraction/appraisal.",
  },
  qualityAppraisal: {
    label: "Quality appraisal & GRADE certainty",
    group: "Rigor",
    summary: "Adds Quality Appraisal rubrics (QA1–QA8 / RoB), appraisal matrix, sensitivity filter, and GRADE/CERQual RQ answers.",
  },
  manuscriptWorkspace: {
    label: "Manuscript editor & target venues",
    group: "Publishing",
    summary: "Adds the Manuscript & Venues tab with 7-section in-app drafting, version history, venue shortlist, submission checklist, and full exports.",
  },
  recordManager: {
    label: "Manage records tool",
    group: "Publishing",
    summary: "Adds the Manage records tab for bulk editing and reordering protocol, gap, quality, and taxonomy rows.",
  },
};

export function resolveReviewFeatures(raw?: ReviewEnabledFeatures | null): ResolvedReviewFeatures {
  if (!raw || typeof raw !== "object") return { ...LEAN_REVIEW_FEATURES };
  return {
    topicCoaching: Boolean(raw.topicCoaching),
    landscapeGaps: Boolean(raw.landscapeGaps),
    prismaChecklist: Boolean(raw.prismaChecklist),
    advancedExtraction: Boolean(raw.advancedExtraction),
    qualityAppraisal: Boolean(raw.qualityAppraisal),
    manuscriptWorkspace: Boolean(raw.manuscriptWorkspace),
    recordManager: Boolean(raw.recordManager),
  };
}

export function countEnabledReviewFeatures(features: ResolvedReviewFeatures): number {
  let n = 0;
  for (const val of Object.values(features)) {
    if (val) n += 1;
  }
  return n;
}

export function detectReviewFeaturePreset(features: ResolvedReviewFeatures): ReviewFeaturePresetKey | "custom" {
  const keys = Object.keys(LEAN_REVIEW_FEATURES) as (typeof REVIEW_FEATURE_KEYS)[number][];
  for (const [presetKey, preset] of Object.entries(REVIEW_FEATURE_PRESETS) as [
    ReviewFeaturePresetKey,
    (typeof REVIEW_FEATURE_PRESETS)[ReviewFeaturePresetKey],
  ][]) {
    if (keys.every((k) => features[k] === preset.features[k])) return presetKey;
  }
  return "custom";
}

export const REVIEW_PHASE_META: Record<
  ReviewPhase,
  { label: string; stageGroup: "exploratory" | "formal"; badgeClass: string; stepNote: string }
> = {
  exploratory: {
    label: "Exploratory",
    stageGroup: "exploratory",
    badgeClass: "bg-slate-100 text-slate-700 ring-slate-300",
    stepNote: "Investigate the field, test debates & gaps, refine scope",
  },
  protocol_draft: {
    label: "Protocol draft",
    stageGroup: "formal",
    badgeClass: "bg-amber-50 text-amber-800 ring-amber-200",
    stepNote: "Define RQs, IC/EC criteria, sources & synthesis plan",
  },
  protocol_locked: {
    label: "Protocol locked",
    stageGroup: "formal",
    badgeClass: "bg-indigo-50 text-indigo-700 ring-indigo-200",
    stepNote: "Predefined rules locked; changes require logged rationale",
  },
  searching: {
    label: "Searching",
    stageGroup: "formal",
    badgeClass: "bg-sky-50 text-sky-800 ring-sky-200",
    stepNote: "Run reproducible database searches & remove duplicates",
  },
  screening: {
    label: "Screening",
    stageGroup: "formal",
    badgeClass: "bg-cyan-50 text-cyan-800 ring-cyan-200",
    stepNote: "Title/abstract and full-text eligibility screening",
  },
  extraction: {
    label: "Extraction",
    stageGroup: "formal",
    badgeClass: "bg-violet-50 text-violet-800 ring-violet-200",
    stepNote: "Structured data extraction & quality appraisal",
  },
  synthesis: {
    label: "Synthesis",
    stageGroup: "formal",
    badgeClass: "bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200",
    stepNote: "Taxonomy, cross-study comparison & evidence synthesis",
  },
  manuscript: {
    label: "Manuscript",
    stageGroup: "formal",
    badgeClass: "bg-orange-50 text-orange-800 ring-orange-200",
    stepNote: "Write, review & prepare journal submission package",
  },
  completed: {
    label: "Completed",
    stageGroup: "formal",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    stepNote: "Systematic review completed",
  },
};

export const FORMAL_POST_LOCK_PHASES: readonly ReviewPhase[] = [
  "searching",
  "screening",
  "extraction",
  "synthesis",
  "manuscript",
  "completed",
];

export const TITLE_STYLE_LABELS: Record<ReviewTitleStyle, { label: string; hint: string }> = {
  descriptive: {
    label: "Descriptive",
    hint: "e.g. Visual-Inertial Odometry for UAV Autonomous Navigation: A Systematic Review",
  },
  question: {
    label: "Question-based",
    hint: "e.g. How Robust and Efficient Are VIO Systems for UAVs? A Systematic Review",
  },
  comparative: {
    label: "Comparative",
    hint: "e.g. Which VIO Approaches Best Balance Accuracy and Efficiency? A Systematic Review",
  },
};

export const FRAMEWORK_LABELS: Record<ReviewFramework, { label: string; summary: string }> = {
  pico: {label:"PICO",summary:"Population, intervention, comparison and outcome"},
  peco: {label:"PECO",summary:"Population, exposure, comparison and outcome"},
  spider: {label:"SPIDER",summary:"Sample, phenomenon of interest, design, evaluation and research type"},
  picoc: {
    label: "PICOC",
    summary: "Population, Intervention, Comparison, Outcome, Context (best for comparative reviews)",
  },
  pcc: {
    label: "PCC",
    summary: "Population, Concept, Context (best for broad mapping or scoping questions)",
  },
  custom: {
    label: "Custom",
    summary: "Flexible scope dimensions tailored to your review type",
  },
};

export const SCREENING_MODE_LABELS: Record<ReviewScreeningMode, { label: string; hint: string }> = {
  single: {
    label: "Single reviewer",
    hint: "Acknowledge this limitation transparently in Methodology (§22) and document every decision.",
  },
  dual_blind: {
    label: "Dual-blind screening",
    hint: "Two reviewers screen independently before resolving disagreements via a predefined process.",
  },
};

export const EXTRACTION_VERIFICATION_LABELS: Record<
  ExtractionVerificationMode,
  { label: string; hint: string }
> = {
  single: {
    label: "Single-researcher extraction",
    hint: "One researcher extracts each study; note this transparently in reporting.",
  },
  second_reviewer: {
    label: "Second-reviewer verification",
    hint: "One researcher extracts and a second checks values against the source paper.",
  },
  dual_independent: {
    label: "Independent dual extraction",
    hint: "Two reviewers extract independently and resolve discrepancies by consensus.",
  },
};

export const STARTING_POINT_META: Record<
  ReviewStartingPoint,
  { num: string; title: string; summary: string; nextActivity: string }
> = {
  idea: {
    num: "01",
    title: "I have a research idea",
    summary: "Start from a problem or topic and explore literature, directions, and gaps before defining RQs.",
    nextActivity: "Explore literature",
  },
  questions: {
    num: "02",
    title: "I have defined my research questions",
    summary: "Enter your working research questions now and move straight into protocol development.",
    nextActivity: "Develop protocol",
  },
  existing_protocol: {
    num: "03",
    title: "I have an existing protocol",
    summary: "Bring an existing protocol via file upload, structured entry, or manual input and verify each field.",
    nextActivity: "Verify protocol",
  },
};

export const EXPLORATION_STEPS = [
  { num: "01", key: "problemUnderstanding", label: "Understand the problem", tip: "State clearly what real or scientific problem exists and who faces it." },
  { num: "02", key: "importance", label: "Investigate its importance", tip: "Check whether the problem matters enough to justify a systematic review." },
  { num: "03", key: "existingResearchNotes", label: "Explore existing research", tip: "Map foundational papers, debates, and prior systematic reviews." },
  { num: "04", key: "feasibility", label: "Assess feasibility", tip: "Confirm access to evidence, time budget, and team skills." },
  { num: "05", key: "contributionSummary", label: "Define your contribution", tip: "Articulate what this review would add beyond existing surveys." },
] as const;

export const DIRECTION_DIMENSION_META = [
  {
    key: "importance",
    label: "Importance",
    prompt: "Why does this problem matter?",
    guidance: "Consider practical impact, scientific urgency, and stakeholder relevance.",
  },
  {
    key: "researchability",
    label: "Evidence access",
    prompt: "Can relevant evidence be obtained?",
    guidance: "Check whether primary studies exist and are accessible to your team.",
  },
  {
    key: "feasibility",
    label: "Feasibility",
    prompt: "Can the review be completed with available resources?",
    guidance: "Account for schedule, technical expertise, and expected screening workload.",
  },
  {
    key: "scope",
    label: "Scope",
    prompt: "Is the topic sufficiently focused?",
    guidance: "Neither too broad to synthesize cleanly nor too narrow to yield evidence.",
  },
  {
    key: "contribution",
    label: "Potential contribution",
    prompt: "What would this review add?",
    guidance: "Compare against existing reviews in your matrix — avoid claiming novelty prematurely.",
  },
  {
    key: "interest",
    label: "Personal interest",
    prompt: "Is the researcher motivated to investigate it?",
    guidance: "Sustained curiosity helps carry a multi-month systematic review to completion.",
  },
] as const;

export const CONTRIBUTION_TYPE_OPTIONS = [
  { key: "taxonomy", label: "Taxonomy of methods" },
  { key: "comparison", label: "Cross-dimension comparison" },
  { key: "deployment", label: "Hardware & deployment coverage" },
  { key: "evaluation_audit", label: "Evaluation consistency audit" },
  { key: "tradeoffs", label: "Accuracy–efficiency trade-off synthesis" },
  { key: "research_priorities", label: "Evidence-supported research priorities" },
] as const;

export const DEBATE_SIGNAL_OPTIONS = [
  { key: "conflicting_findings", label: "Conflicting findings across comparable settings" },
  { key: "competing_methods", label: "Competing methods with clear trade-offs" },
  { key: "repeated_limitations", label: "Repeated limitations across independent studies" },
  { key: "inconsistent_evaluation", label: "Inconsistent datasets, metrics, or protocols" },
  { key: "emerging_technology", label: "Emerging methods changing older conclusions" },
  { key: "missing_deployment", label: "Missing real-world deployment evidence" },
] as const;

// Guide §31 — Preliminary investigation assignment (12 items)
export const PRELIMINARY_CHECKLIST_ITEMS: readonly { key: string; label: string }[] = [
  { key: "prelim_1", label: "Find 5 foundational or influential papers." },
  { key: "prelim_2", label: "Find 5 relevant review papers, if available." },
  { key: "prelim_3", label: "Read the abstracts and conclusions of the reviews." },
  { key: "prelim_4", label: "Inspect the methods and coverage dates of the closest reviews." },
  { key: "prelim_5", label: "Find 10 primary research papers through database and citation searches." },
  { key: "prelim_6", label: "Record methods, datasets, hardware, findings, and limitations." },
  { key: "prelim_7", label: "Create a debate and research-gap evidence matrix." },
  { key: "prelim_8", label: "Create an existing-review comparison matrix." },
  { key: "prelim_9", label: "Write 2–3 candidate research gaps." },
  { key: "prelim_10", label: "Search for evidence that challenges each candidate gap." },
  { key: "prelim_11", label: "Formulate draft research questions." },
  { key: "prelim_12", label: "Discuss the proposed scope and contribution with the supervisor." },
];

// Guide §32 — Topic-selection checklist (15 items)
export const TOPIC_SELECTION_CHECKLIST_ITEMS: readonly { key: string; label: string }[] = [
  { key: "topic_1", label: "I am genuinely interested in the topic." },
  { key: "topic_2", label: "It addresses a meaningful scientific or engineering problem." },
  { key: "topic_3", label: "I can explain the problem simply." },
  { key: "topic_4", label: "It has real-world or scientific relevance." },
  { key: "topic_5", label: "I have identified competing approaches or unresolved questions." },
  { key: "topic_6", label: "Citation searching reveals meaningful research discussions." },
  { key: "topic_7", label: "There are sufficient relevant primary studies for the intended question." },
  { key: "topic_8", label: "The scope is manageable within my available time." },
  { key: "topic_9", label: "I have searched for existing reviews and surveys." },
  { key: "topic_10", label: "I can explain how my review differs from previous reviews." },
  { key: "topic_11", label: "I can define the scope using PICOC, PCC, or another suitable framework." },
  { key: "topic_12", label: "I can define meaningful outcomes and comparisons." },
  { key: "topic_13", label: "I can access the necessary databases and full texts." },
  { key: "topic_14", label: "I can formulate clear objectives and research questions." },
  { key: "topic_15", label: "My supervisor agrees that the scope and proposed contribution are worthwhile." },
];

// Initial 27 checklist rows from Guide §31 (Preliminary) and §32 (Topic selection)
export function initialChecklistRows(reviewId: string) {
  return [
    ...PRELIMINARY_CHECKLIST_ITEMS.map((item, position) => ({
      reviewId,
      kind: "preliminary" as const,
      itemKey: item.key,
      label: item.label,
      done: false,
      position,
    })),
    ...TOPIC_SELECTION_CHECKLIST_ITEMS.map((item, position) => ({
      reviewId,
      kind: "topic_selection" as const,
      itemKey: item.key,
      label: item.label,
      done: false,
      position,
    })),
  ];
}

export function nextSequenceCode(prefix: string, existing: { code: string; position: number }[]): string {
  const nextPos = existing.reduce((max, item) => Math.max(max, item.position + 1), 0);
  const taken = new Set(existing.map((item) => item.code.toLowerCase()));
  let n = nextPos + 1;
  while (taken.has((prefix + n).toLowerCase())) n++;
  return prefix + n;
}

// Starter milestones & tasks when creating a linked ResearchHub project from a review
export const SLR_PROJECT_MILESTONES: readonly { title: string; tasks: readonly string[] }[] = [
  {
    title: "Exploratory investigation & topic approval",
    tasks: [
      "Find 5–10 existing reviews and foundational papers",
      "Run Grandma, Newspaper, and Citation-search tests",
      "Get supervisor sign-off on topic and contribution",
    ],
  },
  {
    title: "Protocol & search strategy",
    tasks: [
      "Finalize RQs and inclusion/exclusion criteria (IC/EC)",
      "Pilot Boolean search strings across target databases",
      "Review and lock formal review protocol",
    ],
  },
  {
    title: "Database search, deduplication & screening",
    tasks: [
      "Run formal searches and archive raw export records",
      "Deduplicate records and run title/abstract screening",
      "Retrieve and screen full texts with exclusion reasons",
    ],
  },
  {
    title: "Data extraction & quality assessment",
    tasks: [
      "Pilot extraction form and extract included studies (NR/NA honest)",
      "Complete quality appraisal for all included studies",
    ],
  },
  {
    title: "Evidence synthesis & manuscript drafting",
    tasks: [
      "Build method taxonomy and PRISMA 2020 flow diagram",
      "Synthesize Results, Discussion, and Future Directions",
      "Prepare target journal submission package",
    ],
  },
];
