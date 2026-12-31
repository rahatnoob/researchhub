// =============================================================
// PRISMA 2020 CHECKLIST, FLOW COUNTS, SVG RENDERER,
// BOOLEAN QUERY BUILDER, DUAL-BLIND & COHEN'S KAPPA
// Browser-safe (no "server-only", no next/* or react imports).
// =============================================================

import type { ReviewSearchConcept } from "@/db/schema";

export const DATABASE_PRESETS = [
  "IEEE Xplore",
  "Scopus",
  "Web of Science",
  "ScienceDirect",
  "ACM Digital Library",
  "Google Scholar",
  "PubMed",
  "ClinicalTrials.gov",
  "Cochrane CENTRAL",
  "Embase",
  "arXiv",
  "bioRxiv",
  "medRxiv",
  "DBLP",
  "Other",
] as const;

export const DISCOVERY_METHOD_LABELS = {
  database: "Database search",
  backward_citation: "Backward citation",
  forward_citation: "Forward citation",
  related: "Related paper",
  manual: "Manual / seed",
} as const;

export const READING_STATUS_LABELS = {
  not_screened: "Not screened",
  title_screened: "Title screened",
  abstract_screened: "Abstract screened",
  full_text_needed: "Full text needed",
  full_text_read: "Full text read",
  included: "Included",
  excluded: "Excluded",
  background_only: "Background only",
} as const;

export const FULL_TEXT_STATUS_LABELS = {
  unknown: "Not requested",
  sought: "Sought",
  retrieved: "Retrieved",
  not_retrieved: "Not retrieved",
} as const;

// ---------------- BOOLEAN QUERY BUILDER (§20) ----------------

export function buildBooleanQuery(concepts: ReviewSearchConcept[]): string {
  const groups = concepts
    .map((c) => {
      const terms = c.synonyms
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => {
          const clean = t.replace(/"/g, "");
          return /\s/.test(clean) ? `"${clean}"` : clean;
        });
      if (terms.length === 0) return "";
      return terms.length === 1 ? terms[0] : `(${terms.join(" OR ")})`;
    })
    .filter(Boolean);
  return groups.join("\nAND\n");
}

export function externalSearchLinks(query: string) {
  const q = encodeURIComponent(query.replace(/\s+/g, " ").trim());
  return [
    { name: "IEEE Xplore", url: `https://ieeexplore.ieee.org/search/searchresult.jsp?newsearch=true&queryText=${q}` },
    { name: "Scopus", url: `https://www.scopus.com/results/results.uri?s=TITLE-ABS-KEY(${q})` },
    { name: "Web of Science", url: `https://www.webofscience.com/wos/woscc/basic-search` },
    { name: "ScienceDirect", url: `https://www.sciencedirect.com/search?qs=${q}` },
    { name: "Google Scholar", url: `https://scholar.google.com/scholar?q=${q}` },
    { name: "Semantic Scholar", url: `https://www.semanticscholar.org/search?q=${q}` },
    { name: "OSF Registries", url: `https://osf.io/registries/discover?q=${q}` },
  ];
}

// ---------------- PRISMA 2020 CHECKLIST (27 ITEMS, 42 SUBITEMS) ----------------

export const PRISMA_2020_ITEMS: readonly { key: string; section: string; label: string }[] = [
  { key: "prisma_1", section: "Title", label: "1. Identify the report as a systematic review." },
  { key: "prisma_2", section: "Abstract", label: "2. Provide a structured abstract following PRISMA 2020 for Abstracts." },
  {
    key: "prisma_3",
    section: "Introduction",
    label: "3. Describe the rationale for the review in the context of existing knowledge.",
  },
  {
    key: "prisma_4",
    section: "Introduction",
    label: "4. Provide an explicit statement of the objective(s) or question(s) addressed.",
  },
  {
    key: "prisma_5",
    section: "Methods",
    label: "5. Specify inclusion and exclusion criteria and how studies were grouped for synthesis.",
  },
  {
    key: "prisma_6",
    section: "Methods",
    label: "6. Specify all databases, registers, websites, and other sources searched, with dates.",
  },
  {
    key: "prisma_7",
    section: "Methods",
    label: "7. Present full search strategies for all databases, registers, and websites, including filters.",
  },
  {
    key: "prisma_8",
    section: "Methods",
    label: "8. Specify the methods used to decide whether a study met inclusion criteria (reviewers, blinding).",
  },
  {
    key: "prisma_9",
    section: "Methods",
    label: "9. Specify the methods used to collect data from reports and any tools or reviewers involved.",
  },
  { key: "prisma_10", section: "Methods", label: "10a. Define outcomes and explain how results were selected." },
  {
    key: "prisma_10b",
    section: "Methods",
    label: "10b. Define other variables and assumptions about missing or unclear data.",
  },
  {
    key: "prisma_11",
    section: "Methods",
    label: "11. Specify the methods used to assess risk of bias or study quality in included studies.",
  },
  {
    key: "prisma_12",
    section: "Methods",
    label: "12. Specify effect measures or comparison metrics used in the synthesis.",
  },
  { key: "prisma_13", section: "Methods", label: "13a. Explain how eligibility for each synthesis was decided." },
  { key: "prisma_13b", section: "Methods", label: "13b. Describe data conversions and handling of missing statistics." },
  { key: "prisma_13c", section: "Methods", label: "13c. Describe tabulation and visual display methods." },
  { key: "prisma_13d", section: "Methods", label: "13d. Justify synthesis methods, models and tools." },
  { key: "prisma_13e", section: "Methods", label: "13e. Describe investigations of heterogeneity." },
  { key: "prisma_13f", section: "Methods", label: "13f. Describe sensitivity analyses." },
  {
    key: "prisma_14",
    section: "Methods",
    label: "14. Describe methods used to assess reporting bias due to missing results.",
  },
  {
    key: "prisma_15",
    section: "Methods",
    label: "15. Describe methods used to assess certainty or strength in the body of evidence.",
  },
  {
    key: "prisma_16",
    section: "Results",
    label: "16a. Show the search and selection flow, including record and report counts.",
  },
  {
    key: "prisma_16b",
    section: "Results",
    label: "16b. Cite seemingly eligible reports excluded after assessment and explain why.",
  },
  { key: "prisma_17", section: "Results", label: "17. Cite each included study and present its key characteristics." },
  {
    key: "prisma_18",
    section: "Results",
    label: "18. Present assessments of risk of bias or study quality for each included study.",
  },
  {
    key: "prisma_19",
    section: "Results",
    label: "19. Present results of individual studies (with metrics, units, and experimental context).",
  },
  { key: "prisma_20", section: "Results", label: "20a. Summarize study characteristics and risk of bias by synthesis." },
  {
    key: "prisma_20b",
    section: "Results",
    label: "20b. Report pooled estimates, uncertainty, direction of effects and heterogeneity.",
  },
  { key: "prisma_20c", section: "Results", label: "20c. Report investigations of causes of heterogeneity." },
  { key: "prisma_20d", section: "Results", label: "20d. Report sensitivity analysis results." },
  {
    key: "prisma_21",
    section: "Results",
    label: "21. Present assessments of risk of bias due to missing results for each synthesis.",
  },
  {
    key: "prisma_22",
    section: "Results",
    label: "22. Present assessments of certainty or confidence in the body of evidence.",
  },
  { key: "prisma_23", section: "Discussion", label: "23a. Interpret findings in context." },
  { key: "prisma_23b", section: "Discussion", label: "23b. Discuss limitations of included evidence." },
  { key: "prisma_23c", section: "Discussion", label: "23c. Discuss limitations of the review process." },
  { key: "prisma_23d", section: "Discussion", label: "23d. Explain implications for practice, policy and future research." },
  {
    key: "prisma_24",
    section: "Other information",
    label: "24a. Provide a registry and registration number or explain non-registration.",
  },
  { key: "prisma_24b", section: "Other information", label: "24b. Give protocol access details or explain its absence." },
  { key: "prisma_24c", section: "Other information", label: "24c. Explain protocol or registration amendments." },
  {
    key: "prisma_25",
    section: "Other information",
    label: "25. Describe sources of financial or non-financial support and the role of funders.",
  },
  { key: "prisma_26", section: "Other information", label: "26. Declare any competing interests of the review authors." },
  {
    key: "prisma_27",
    section: "Other information",
    label: "27. Report availability of extracted data, search records, and analysis code.",
  },
];

export function prismaChecklistRows(reviewId: string) {
  return PRISMA_2020_ITEMS.map((item, position) => ({
    reviewId,
    kind: "prisma_2020" as const,
    itemKey: item.key,
    label: item.label,
    done: false,
    position,
  }));
}

// ---------------- PRISMA 2020 FLOW COUNTS ----------------

export type PrismaSearchInput = {
  sourceType?: string | null;
  automationRemoved?: number;
  otherRemoved?: number;
  phase: "exploratory" | "formal";
  recordsRetrieved: number;
  duplicatesRemoved: number;
};

export type PrismaStudyInput = {
  reportGroup?: string | null;
  pool: "exploratory" | "formal";
  discoveryMethod: "database" | "backward_citation" | "forward_citation" | "related" | "manual";
  screeningStage: "title_abstract" | "full_text";
  finalDecision: "pending" | "included" | "excluded_ta" | "excluded_ft" | "background_only";
  fullTextStatus: "unknown" | "sought" | "retrieved" | "not_retrieved";
  exclusionCriterionId: string | null;
  exclusionReason: string | null;
};

export type ExclusionBreakdownItem = { label: string; count: number };

export type PrismaCounts = {
  automationRemoved: number;
  otherRemoved: number;
  registerCount: number;
  citationCount: number;
  manualCount: number;
  dbRecordsIdentified: number;
  dbDuplicatesRemoved: number;
  dbRecordsScreened: number;
  dbExcludedTA: number;
  dbReportsSought: number;
  dbReportsNotRetrieved: number;
  dbReportsAssessed: number;
  dbExcludedFT: number;
  dbExclusionReasons: ExclusionBreakdownItem[];
  dbIncluded: number;
  otherRecordsIdentified: number;
  otherExcludedTA: number;
  otherReportsSought: number;
  otherReportsNotRetrieved: number;
  otherReportsAssessed: number;
  otherExcludedFT: number;
  otherExclusionReasons: ExclusionBreakdownItem[];
  otherIncluded: number;
  totalIncluded: number;
  exploratoryCount: number;
  backgroundOnlyCount: number;
  pendingTACount: number;
  pendingFTCount: number;
};

function groupExclusionReasons(
  studies: PrismaStudyInput[],
  criteriaById: Map<string, { code: string; description: string }>,
): ExclusionBreakdownItem[] {
  const counts = new Map<string, number>();
  for (const s of studies) {
    let label = "Unspecified reason";
    if (s.exclusionCriterionId && criteriaById.has(s.exclusionCriterionId)) {
      const c = criteriaById.get(s.exclusionCriterionId)!;
      label = `${c.code}: ${c.description.slice(0, 40)}`;
    } else if (s.exclusionReason?.trim()) {
      label = s.exclusionReason.trim().slice(0, 48);
    }
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function isReportSought(s: PrismaStudyInput): boolean {
  if (s.finalDecision === "excluded_ta" || s.finalDecision === "background_only") {
    return false;
  }
  return (
    s.screeningStage === "full_text" ||
    s.finalDecision === "included" ||
    s.finalDecision === "excluded_ft" ||
    s.fullTextStatus === "sought" ||
    s.fullTextStatus === "retrieved" ||
    s.fullTextStatus === "not_retrieved"
  );
}

export function computePrismaCounts(
  searches: PrismaSearchInput[],
  studies: PrismaStudyInput[],
  criteriaById: Map<string, { code: string; description: string }>,
): PrismaCounts {
  const formalSearches = searches.filter((s) => s.phase === "formal");
  const formalStudies = studies.filter((s) => s.pool === "formal");
  const exploratoryCount = studies.length - formalStudies.length;

  const dbStudies = formalStudies.filter((s) => s.discoveryMethod === "database");
  const otherStudies = formalStudies.filter((s) => s.discoveryMethod !== "database");

  const searchRetrievedSum = formalSearches.reduce((sum, s) => sum + Math.max(0, s.recordsRetrieved), 0);
  const dbDuplicatesRemoved = formalSearches.reduce((sum, s) => sum + Math.max(0, s.duplicatesRemoved), 0);
  const automationRemoved = formalSearches.reduce((sum, s) => sum + (s.automationRemoved ?? 0), 0);
  const otherRemoved = formalSearches.reduce((sum, s) => sum + (s.otherRemoved ?? 0), 0);
  const dbRecordsIdentified = Math.max(
    searchRetrievedSum,
    dbStudies.length + dbDuplicatesRemoved + automationRemoved + otherRemoved,
  );
  const dbRecordsScreened = dbStudies.length;
  const dbExcludedTA = dbStudies.filter((s) => s.finalDecision === "excluded_ta").length;
  const dbSoughtList = dbStudies.filter(isReportSought);
  const dbReportsSought = dbSoughtList.length;
  const dbReportsNotRetrieved = dbSoughtList.filter(
    (s) => s.fullTextStatus === "not_retrieved" && s.finalDecision === "pending",
  ).length;
  const dbReportsAssessed = Math.max(0, dbReportsSought - dbReportsNotRetrieved);
  const dbExcludedFTList = dbStudies.filter((s) => s.finalDecision === "excluded_ft");
  const dbIncluded = dbStudies.filter((s) => s.finalDecision === "included").length;

  const otherRecordsIdentified = otherStudies.length;
  const otherExcludedTA = otherStudies.filter((s) => s.finalDecision === "excluded_ta").length;
  const otherSoughtList = otherStudies.filter(isReportSought);
  const otherReportsSought = otherSoughtList.length;
  const otherReportsNotRetrieved = otherSoughtList.filter(
    (s) => s.fullTextStatus === "not_retrieved" && s.finalDecision === "pending",
  ).length;
  const otherReportsAssessed = Math.max(0, otherReportsSought - otherReportsNotRetrieved);
  const otherExcludedFTList = otherStudies.filter((s) => s.finalDecision === "excluded_ft");
  const otherIncluded = otherStudies.filter((s) => s.finalDecision === "included").length;

  const backgroundOnlyCount = formalStudies.filter((s) => s.finalDecision === "background_only").length;
  const pendingTACount = formalStudies.filter(
    (s) => s.finalDecision === "pending" && s.screeningStage === "title_abstract",
  ).length;
  const pendingFTCount = formalStudies.filter(
    (s) => s.finalDecision === "pending" && s.screeningStage === "full_text" && s.fullTextStatus !== "not_retrieved",
  ).length;

  return {
    registerCount: formalSearches.filter((s) => s.sourceType === "register").reduce((sum, s) => sum + s.recordsRetrieved, 0),
    citationCount: otherStudies.filter((s) => s.discoveryMethod.endsWith("_citation")).length,
    manualCount: otherStudies.filter((s) => s.discoveryMethod === "manual").length,
    automationRemoved,
    otherRemoved,
    dbRecordsIdentified,
    dbDuplicatesRemoved,
    dbRecordsScreened,
    dbExcludedTA,
    dbReportsSought,
    dbReportsNotRetrieved,
    dbReportsAssessed,
    dbExcludedFT: dbExcludedFTList.length,
    dbExclusionReasons: groupExclusionReasons(dbExcludedFTList, criteriaById),
    dbIncluded,
    otherRecordsIdentified,
    otherExcludedTA,
    otherReportsSought,
    otherReportsNotRetrieved,
    otherReportsAssessed,
    otherExcludedFT: otherExcludedFTList.length,
    otherExclusionReasons: groupExclusionReasons(otherExcludedFTList, criteriaById),
    otherIncluded,
    totalIncluded: new Set(formalStudies.filter((s) => s.finalDecision === "included").map((s) => s.reportGroup || s)).size,
    exploratoryCount,
    backgroundOnlyCount,
    pendingTACount,
    pendingFTCount,
  };
}

// ---------------- DUAL-BLIND & COHEN'S KAPPA ----------------

export type VoteChoice = "include" | "exclude" | "maybe";

export function evaluateDualBlindStage(votes: { reviewerId: string; vote: VoteChoice }[]): {
  status: "awaiting_votes" | "awaiting_second" | "agreed_include" | "agreed_exclude" | "conflict";
  voterIds: string[];
} {
  const byReviewer = new Map<string, VoteChoice>();
  for (const v of votes) byReviewer.set(v.reviewerId, v.vote);
  const voterIds = [...byReviewer.keys()];
  if (voterIds.length === 0) return { status: "awaiting_votes", voterIds };
  if (voterIds.length === 1) return { status: "awaiting_second", voterIds };

  const uniqueVotes = new Set(byReviewer.values());
  if (uniqueVotes.size === 1) {
    const only = [...uniqueVotes][0];
    if (only === "include") return { status: "agreed_include", voterIds };
    if (only === "exclude") return { status: "agreed_exclude", voterIds };
  }
  return { status: "conflict", voterIds };
}

function kappaLabel(kappa: number): string {
  if (kappa < 0) return "Less than chance";
  if (kappa < 0.21) return "Slight";
  if (kappa < 0.41) return "Fair";
  if (kappa < 0.61) return "Moderate";
  if (kappa < 0.81) return "Substantial";
  return "Almost perfect";
}

export function computeCohensKappa(pairs: { a: VoteChoice; b: VoteChoice }[]): {
  n: number;
  observedAgreement: number | null;
  kappa: number | null;
  label: string;
} {
  const n = pairs.length;
  if (n === 0) return { n: 0, observedAgreement: null, kappa: null, label: "No dual-screened pairs yet" };

  const cats: VoteChoice[] = ["include", "exclude", "maybe"];
  const agree = pairs.filter((p) => p.a === p.b).length;
  const po = agree / n;

  let pe = 0;
  for (const c of cats) {
    const pa = pairs.filter((p) => p.a === c).length / n;
    const pb = pairs.filter((p) => p.b === c).length / n;
    pe += pa * pb;
  }

  if (pe >= 1) {
    return { n, observedAgreement: po, kappa: null, label: "Undefined (zero variance)" };
  }
  const kappa = (po - pe) / (1 - pe);
  return { n, observedAgreement: po, kappa, label: kappaLabel(kappa) };
}

export type StageIrrResult = {
  n: number;
  observedAgreement: number | null;
  kappa: number | null;
  label: string;
  method: "cohen" | "fleiss";
};

/**
 * Computes inter-rater reliability for a single screening stage.
 * - Uses canonical reviewer-ordered Cohen's κ when exactly 2 distinct reviewers participated.
 * - Uses generalized Fleiss' κ (supporting varying raters per study) when ≥3 distinct reviewers participated.
 */
export function computeReviewerStageIrr(votes: { studyId: string; reviewerId: string; vote: VoteChoice }[]): StageIrrResult {
  const byStudy = new Map<string, Map<string, VoteChoice>>();
  for (const v of votes) {
    let m = byStudy.get(v.studyId);
    if (!m) {
      m = new Map<string, VoteChoice>();
      byStudy.set(v.studyId, m);
    }
    m.set(v.reviewerId, v.vote);
  }

  const multiVoted = [...byStudy.values()].filter((m) => m.size >= 2);
  if (multiVoted.length === 0) {
    return { n: 0, observedAgreement: null, kappa: null, label: "No dual-screened studies yet", method: "cohen" };
  }

  const allReviewers = [...new Set(multiVoted.flatMap((m) => [...m.keys()]))].sort();
  if (allReviewers.length === 2) {
    const [r1, r2] = allReviewers;
    const pairs = multiVoted.filter((m) => m.has(r1) && m.has(r2)).map((m) => ({ a: m.get(r1)!, b: m.get(r2)! }));
    return { ...computeCohensKappa(pairs), method: "cohen" };
  }

  // Generalized Fleiss' κ for ≥3 raters (handles varying raters per study n_i >= 2)
  const cats: VoteChoice[] = ["include", "exclude", "maybe"];
  const totalCatCounts: Record<VoteChoice, number> = { include: 0, exclude: 0, maybe: 0 };
  let totalRatings = 0;
  let sumPi = 0;

  for (const m of multiVoted) {
    const ni = m.size;
    const counts: Record<VoteChoice, number> = { include: 0, exclude: 0, maybe: 0 };
    for (const vote of m.values()) {
      counts[vote] += 1;
      totalCatCounts[vote] += 1;
      totalRatings += 1;
    }
    let pairAgree = 0;
    for (const c of cats) {
      pairAgree += counts[c] * (counts[c] - 1);
    }
    sumPi += pairAgree / (ni * (ni - 1));
  }

  const pBar = sumPi / multiVoted.length;
  let pe = 0;
  for (const c of cats) {
    const pk = totalRatings > 0 ? totalCatCounts[c] / totalRatings : 0;
    pe += pk * pk;
  }

  if (pe >= 1) {
    return {
      n: multiVoted.length,
      observedAgreement: pBar,
      kappa: null,
      label: "Undefined (zero variance)",
      method: "fleiss",
    };
  }
  const kappa = (pBar - pe) / (1 - pe);
  return {
    n: multiVoted.length,
    observedAgreement: pBar,
    kappa,
    label: kappaLabel(kappa),
    method: "fleiss",
  };
}

// ---------------- STANDALONE PRISMA 2020 SVG EXPORT ----------------

function escXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function svgBox(x: number, y: number, w: number, h: number, lines: string[], fill = "#ffffff", stroke = "#475569") {
  const lineHeight = 16;
  const startY = y + h / 2 - ((lines.length - 1) * lineHeight) / 2 + 4;
  const textEls = lines
    .map(
      (line, idx) =>
        `<text x="${x + 12}" y="${startY + idx * lineHeight}" font-family="system-ui, -apple-system, sans-serif" font-size="11.5" fill="#0f172a"${idx === 0 ? ' font-weight="600"' : ""}>${escXml(line)}</text>`,
    )
    .join("");
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.25"/>${textEls}`;
}

function truncateLabel(str: string, maxChars: number): string {
  if (str.length <= maxChars) return str;
  return `${str.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function formatPrismaExclusionLines(
  reasons: ExclusionBreakdownItem[],
  maxLines: number,
  maxLabelChars: number,
): string[] {
  if (reasons.length === 0) return ["None recorded"];
  if (reasons.length <= maxLines) {
    return reasons.map((r) => `• ${truncateLabel(r.label, maxLabelChars)} (n = ${r.count})`);
  }
  const head = reasons.slice(0, Math.max(1, maxLines - 1));
  const restSum = reasons.slice(head.length).reduce((sum, r) => sum + r.count, 0);
  return [
    ...head.map((r) => `• ${truncateLabel(r.label, maxLabelChars)} (n = ${r.count})`),
    `• Other reasons (n = ${restSum})`,
  ];
}

export function renderPrismaSvg(counts: PrismaCounts, scopeBadge?: string): string {
  const dbReasons = formatPrismaExclusionLines(counts.dbExclusionReasons, 4, 30);
  const otherReasons = formatPrismaExclusionLines(counts.otherExclusionReasons, 3, 14);
  const otherTaNote = counts.otherExcludedTA > 0 ? `, other T/A excluded (n = ${counts.otherExcludedTA})` : "";
  const titleText = scopeBadge ? `PRISMA 2020 Flow Diagram — ${scopeBadge}` : "PRISMA 2020 Flow Diagram";

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 620" width="920" height="620">
  <defs>
    <marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 Z" fill="#475569"/>
    </marker>
  </defs>
  <rect width="920" height="620" fill="#f8fafc"/>
  <text x="460" y="28" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="700" fill="#0f172a">${escXml(titleText)}</text>

  <!-- Section headers -->
  <rect x="65" y="44" width="490" height="28" rx="5" fill="#fef3c7" stroke="#d97706" stroke-width="1"/>
  <text x="310" y="62" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="#92400e">Identification of studies via databases and registers</text>
  <rect x="575" y="44" width="325" height="28" rx="5" fill="#fef3c7" stroke="#d97706" stroke-width="1"/>
  <text x="737" y="62" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="#92400e">Identification via other methods</text>

  <!-- Stage pills -->
  <rect x="14" y="92" width="36" height="90" rx="5" fill="#dbeafe" stroke="#2563eb"/>
  <text x="32" y="137" text-anchor="middle" transform="rotate(-90 32 137)" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#1e40af">Identification</text>
  <rect x="14" y="210" width="36" height="270" rx="5" fill="#dbeafe" stroke="#2563eb"/>
  <text x="32" y="345" text-anchor="middle" transform="rotate(-90 32 345)" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#1e40af">Screening</text>
  <rect x="14" y="508" width="36" height="84" rx="5" fill="#dbeafe" stroke="#2563eb"/>
  <text x="32" y="550" text-anchor="middle" transform="rotate(-90 32 550)" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#1e40af">Included</text>

  <!-- Database arm -->
  ${svgBox(65, 92, 230, 86, ["Records identified", `Databases n = ${counts.dbRecordsIdentified - counts.registerCount}`, `Registers n = ${counts.registerCount}`])}
  ${svgBox(325, 92, 230, 86, ["Records removed before screening:", `Duplicate records (n = ${counts.dbDuplicatesRemoved})`, `Automation n = ${counts.automationRemoved}`, `Other reasons n = ${counts.otherRemoved}`])}
  ${svgBox(65, 210, 230, 68, ["Records screened", `n = ${counts.dbRecordsScreened}`])}
  ${svgBox(325, 210, 230, 68, ["Records excluded (T/A)", `n = ${counts.dbExcludedTA}`])}
  ${svgBox(65, 304, 230, 64, ["Reports sought for retrieval", `n = ${counts.dbReportsSought}`])}
  ${svgBox(325, 304, 230, 64, ["Reports not retrieved", `n = ${counts.dbReportsNotRetrieved}`])}
  ${svgBox(65, 394, 230, 86, ["Reports assessed for eligibility", `n = ${counts.dbReportsAssessed}`])}
  ${svgBox(325, 394, 230, 86, [`Reports excluded (n = ${counts.dbExcludedFT}):`, ...dbReasons])}
  ${svgBox(65, 508, 230, 84, ["Studies included in review", `Total n = ${counts.totalIncluded}`, `Reports n = ${counts.dbIncluded + counts.otherIncluded}`, `Databases n = ${counts.dbIncluded} · Other n = ${counts.otherIncluded}`], "#ecfdf5", "#059669")}

  <!-- Other methods arm -->
  ${svgBox(575, 92, 155, 86, ["Records identified", `Citations n = ${counts.citationCount}`, `Manual n = ${counts.manualCount}`, `Related n = ${counts.otherRecordsIdentified - counts.manualCount - counts.citationCount}`])}
  ${svgBox(575, 304, 155, 64, ["Reports sought", `n = ${counts.otherReportsSought}`])}
  ${svgBox(745, 304, 155, 64, ["Not retrieved", `n = ${counts.otherReportsNotRetrieved}`])}
  ${svgBox(575, 394, 155, 86, ["Reports assessed", `n = ${counts.otherReportsAssessed}`])}
  ${svgBox(745, 394, 155, 86, [`Excluded (n = ${counts.otherExcludedFT}):`, ...otherReasons])}

  <!-- Arrows -->
  <line x1="295" y1="135" x2="323" y2="135" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="180" y1="178" x2="180" y2="208" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="295" y1="244" x2="323" y2="244" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="180" y1="278" x2="180" y2="302" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="295" y1="336" x2="323" y2="336" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="180" y1="368" x2="180" y2="392" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="295" y1="437" x2="323" y2="437" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="180" y1="480" x2="180" y2="506" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>

  <line x1="652" y1="178" x2="652" y2="302" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="730" y1="336" x2="743" y2="336" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="652" y1="368" x2="652" y2="392" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <line x1="730" y1="437" x2="743" y2="437" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>
  <path d="M652,480 L652,550 L297,550" fill="none" stroke="#475569" stroke-width="1.25" marker-end="url(#arrow)"/>

  <text x="460" y="610" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#64748b">Excluded from formal counts: exploratory pool (n = ${counts.exploratoryCount}), background-only (n = ${counts.backgroundOnlyCount}), pending screening (n = ${counts.pendingTACount + counts.pendingFTCount})${otherTaNote}</text>
</svg>`;
}

export type ResolutionQueueKind =
  | "decision_conflict"
  | "reason_conflict"
  | "protocol_escalation"
  | "insufficient_information"
  | "retrieval_issue";

export function conflictKindLabel(kind: ResolutionQueueKind): string {
  switch (kind) {
    case "decision_conflict":
      return "Decision conflict";
    case "reason_conflict":
      return "Reason conflict";
    case "protocol_escalation":
      return "Protocol escalation";
    case "insufficient_information":
      return "Insufficient information";
    case "retrieval_issue":
      return "Retrieval issue";
  }
}

export function screeningConflict(
  votes: { reviewerId: string; vote: VoteChoice; criterionId: string | null; reason: string | null }[],
  stage: "title_abstract" | "full_text",
) {
  const { status } = evaluateDualBlindStage(votes);
  if (status === "conflict") return "decision";
  if (stage === "full_text" && status === "agreed_exclude" &&
      new Set(votes.map(v => v.criterionId || v.reason?.toLowerCase())).size > 1) return "reason";
  return null;
}
