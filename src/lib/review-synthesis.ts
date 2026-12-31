// =============================================================
// QUALITY APPRAISAL, TAXONOMY, COMPARABILITY, CHARTS & EXPORTS
// Pure, browser-safe module (NO "server-only", next/*, or react).
// Shared by Client Components, seed-core.ts, API routes, and
// Node DAL unit tests.
// =============================================================

import { cleanCitationKey } from "./bibtex";
import { toCsv } from "./csv";
import { isQualityCriterionApplicable } from "./extraction-verification";
import type { ExtractableValueShape } from "./extraction-templates";

export type VenueReviewPolicy = "yes" | "conditional" | "no" | "unknown";
export type QualityJudgment = "yes" | "partial" | "no" | "unclear" | "na";
export type SynthesisApproach = "narrative" | "thematic" | "quantitative_summary" | "meta_analysis";
export type TargetVenueStatus = "candidate" | "shortlisted" | "primary" | "ruled_out";
export type ManuscriptSectionKey =
  | "abstract"
  | "introduction"
  | "methodology"
  | "results"
  | "taxonomy"
  | "discussion"
  | "futureDirections"
  | "relatedWork"
  | "threatsInternal"
  | "threatsExternal"
  | "threatsConstruct"
  | "threatsConclusion"
  | "registration"
  | "amendments"
  | "funding"
  | "conflicts"
  | "availability"
  | "conclusion";

export const VENUE_REVIEW_POLICY_LABELS: Record<VenueReviewPolicy, string> = {
  yes: "Accepts SLRs",
  conditional: "Conditional",
  no: "No SLRs",
  unknown: "Unverified",
};

export const QUALITY_JUDGMENT_LABELS: Record<QualityJudgment, string> = {
  yes: "Yes",
  partial: "Partial",
  no: "No",
  unclear: "Unclear",
  na: "N/A",
};

export const SYNTHESIS_APPROACH_META: Record<SynthesisApproach, { label: string; note: string }> = {
  narrative: {
    label: "Structured narrative synthesis",
    note: "Recommended when studies use heterogeneous datasets, hardware, metrics, or protocols (Principle #11).",
  },
  thematic: {
    label: "Thematic / taxonomy synthesis",
    note: "Groups methods, trade-offs, and recurring limitations across conceptual categories.",
  },
  quantitative_summary: {
    label: "Descriptive quantitative summary",
    note: "Reports ranges/distributions strictly within comparable subsets with matching conditions.",
  },
  meta_analysis: {
    label: "Statistical meta-analysis",
    note: "Only defensible when studies report sufficiently comparable quantitative outcomes under compatible protocols.",
  },
};

export const TARGET_VENUE_STATUS_LABELS: Record<TargetVenueStatus, string> = {
  candidate: "Candidate",
  shortlisted: "Shortlisted",
  primary: "Primary target",
  ruled_out: "Ruled out",
};

export const DEFAULT_QUALITY_CRITERIA: { code: string; question: string; guidance: string }[] = [
  {
    code: "QA1",
    question: "Is the research objective clearly stated?",
    guidance: "Check whether the study defines what problem or hypothesis it addresses.",
  },
  {
    code: "QA2",
    question: "Is the method or algorithm described sufficiently?",
    guidance: "Are assumptions, architecture, parameters, and workflow detailed enough to understand?",
  },
  {
    code: "QA3",
    question: "Are datasets and experimental conditions appropriate?",
    guidance: "Check whether hardware, environment, sensors, and splits suit the stated claim.",
  },
  {
    code: "QA4",
    question: "Are baseline comparisons suitable and fair?",
    guidance: "Does the study compare against relevant baselines under comparable conditions?",
  },
  {
    code: "QA5",
    question: "Are evaluation metrics appropriate and clearly defined?",
    guidance: "Are units, metric definitions, and aggregation procedures reported unambiguously?",
  },
  {
    code: "QA6",
    question: "Are results reproducible or independently verifiable?",
    guidance: "Look for public code, datasets, configs, hardware specs, or exact protocols.",
  },
  {
    code: "QA7",
    question: "Are limitations explicitly acknowledged?",
    guidance: "Does the study discuss failure cases, assumptions, or boundaries?",
  },
  {
    code: "QA8",
    question: "Are the conclusions supported by the reported evidence?",
    guidance: "Verify claims do not over-generalize beyond tested datasets or settings.",
  },
];

export function defaultQualityCriteriaRows(tenantId: string, reviewId: string) {
  return DEFAULT_QUALITY_CRITERIA.map((c, idx) => ({
    tenantId,
    reviewId,
    code: c.code,
    question: c.question,
    guidance: c.guidance,
    position: idx,
  }));
}

export const SUBMISSION_PACKAGE_ITEMS: { key: string; label: string }[] = [
  { key: "manuscript", label: "Final manuscript (formatted to venue author guidelines)" },
  { key: "cover_letter", label: "Cover letter explaining review contribution and scope fit" },
  { key: "author_details", label: "Author details, order, ORCIDs, and affiliations verified" },
  { key: "figures_tables", label: "Figures and tables (PRISMA diagram, quality chart, taxonomy, matrices)" },
  { key: "coi_statement", label: "Conflict-of-interest / competing interests statement" },
  { key: "funding_statement", label: "Funding statement (or explicit 'no external funding' note)" },
  { key: "data_availability", label: "Data availability statement (search logs, extraction sheet, PRISMA)" },
];

export function submissionPackageChecklistRows(reviewId: string) {
  return SUBMISSION_PACKAGE_ITEMS.map((item, idx) => ({
    reviewId,
    kind: "submission_package" as const,
    itemKey: item.key,
    label: item.label,
    done: false,
    position: idx,
  }));
}

export const MANUSCRIPT_SECTIONS: { key: ManuscriptSectionKey; heading: string; prompt: string }[] = [
  {
    key: "abstract",
    heading: "Abstract",
    prompt: "Background, review objective, databases & dates, included count, key findings, and main conclusion.",
  },
  {
    key: "introduction",
    heading: "1. Introduction",
    prompt: "Background, real-world motivation, problem, objectives, research questions (RQs), and intended contribution.",
  },
  { key: "relatedWork", heading: "Related work", prompt: "Compare scope and overlap with earlier reviews." },
  {
    key: "methodology",
    heading: "2. Methodology",
    prompt:
      "Protocol, databases, search strings, eligibility criteria, screening stages, extraction, quality appraisal, and synthesis plan.",
  },
  {
    key: "results",
    heading: "3. Results",
    prompt: "Study selection (PRISMA), publication years, venues, study characteristics, and findings organized by RQ.",
  },
  {
    key: "taxonomy",
    heading: "4. Taxonomy / Thematic Synthesis",
    prompt: "Classification of approaches, cross-study trade-offs, and evaluation consistency across categories.",
  },
  {
    key: "discussion",
    heading: "5. Discussion",
    prompt: "Interpretation, comparability caveats, conflicting findings, limitations, and verified research gaps.",
  },
  {
    key: "futureDirections",
    heading: "6. Future Research Directions",
    prompt: "Evidence-supported opportunities tied to corroborated gaps rather than single-paper comments.",
  },
  {
    key: "conclusion",
    heading: "7. Conclusion",
    prompt: "Concise answer to the review question, strength of evidence, and contribution.",
  },
  { key: "threatsInternal", heading: "Internal validity", prompt: "Discuss selection and measurement bias." },
  { key: "threatsExternal", heading: "External validity", prompt: "Specify limits on generalization." },
  { key: "threatsConstruct", heading: "Construct validity", prompt: "Discuss definitions and outcome measures." },
  { key: "threatsConclusion", heading: "Conclusion validity", prompt: "Discuss precision, power and heterogeneity." },
  { key: "registration", heading: "Registration and protocol", prompt: "Provide registry identifier and protocol link." },
  { key: "amendments", heading: "Amendments", prompt: "Explain changes after registration." },
  { key: "funding", heading: "Support", prompt: "List funding sources and sponsor roles." },
  { key: "conflicts", heading: "Competing interests", prompt: "Declare author interests." },
  { key: "availability", heading: "Availability of materials", prompt: "Provide links to data, forms, and code." },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ---------------- QUALITY APPRAISAL SUMMARY & SVG ----------------

export type QualitySummaryRow = {
  criterionId: string;
  code: string;
  question: string;
  yes: number;
  partial: number;
  no: number;
  unclear: number;
  na: number;
  unassessed: number;
  total: number;
  applicableDesigns?: string[];
  notApplicableByDesign?: number;
};

export function summarizeQualityAssessments(
  criteria: { id: string; code: string; question: string; applicableDesigns?: readonly string[] | null }[],
  studyIds: string[],
  assessments: { studyId: string; criterionId: string; judgment: QualityJudgment }[],
  studyDesignsById?: Map<string, string | null | undefined>,
): QualitySummaryRow[] {
  const studySet = new Set(studyIds);
  const byKey = new Map<string, QualityJudgment>();
  for (const a of assessments) {
    if (studySet.has(a.studyId)) {
      byKey.set(`${a.studyId}:${a.criterionId}`, a.judgment);
    }
  }
  return criteria.map((c) => {
    const designs = c.applicableDesigns ? [...c.applicableDesigns] : [];
    const applicableIds =
      designs.length > 0 && studyDesignsById
        ? studyIds.filter((sid) => isQualityCriterionApplicable(designs, studyDesignsById.get(sid)))
        : studyIds;
    const notApplicableByDesign = studyIds.length - applicableIds.length;
    let yes = 0;
    let partial = 0;
    let no = 0;
    let unclear = 0;
    let na = 0;
    let unassessed = 0;
    for (const sid of applicableIds) {
      const j = byKey.get(`${sid}:${c.id}`);
      if (!j) unassessed += 1;
      else if (j === "yes") yes += 1;
      else if (j === "partial") partial += 1;
      else if (j === "no") no += 1;
      else if (j === "na") na += 1;
      else unclear += 1;
    }
    return {
      criterionId: c.id,
      code: c.code,
      question: c.question,
      yes,
      partial,
      no,
      unclear,
      na,
      unassessed,
      total: applicableIds.length,
      applicableDesigns: designs,
      notApplicableByDesign,
    };
  });
}

export function synthesisScope(
  all: boolean,
  studies: readonly { pool: string; finalDecision: string; screeningStage: string; fullTextStatus: string }[],
) {
  if (all) return { label: "Draft · All records", suffix: "-draft-all-records" };
  // Match the PRISMA queues. Unretrieved full texts have a separate reporting category.
  const pending = studies.some(
    (s) => s.pool === "formal" && s.finalDecision === "pending" &&
      (s.screeningStage === "title_abstract" || s.fullTextStatus !== "not_retrieved"),
  );
  if (pending) {
    return { label: "Draft · Included so far", suffix: "-draft-included-so-far" };
  }
  return { label: "Included studies", suffix: "" };
}

export function renderQualitySvg(summary: QualitySummaryRow[], scope = ""): string {
  const width = 760;
  const barX = 110;
  const barW = 500;
  const rowH = 34;
  const topPad = 56;
  const height = Math.max(160, topPad + summary.length * rowH + 46);
  const colors = {
    yes: "#10b981",
    partial: "#f59e0b",
    no: "#f43f5e",
    unclear: "#94a3b8",
    na: "#64748b",
    unassessed: "#e2e8f0",
  };

  const rowsSvg = summary
    .map((r, i) => {
      const y = topPad + i * rowH;
      const denom = Math.max(1, r.total);
      const segs: { key: keyof typeof colors; count: number }[] = [
        { key: "yes", count: r.yes },
        { key: "partial", count: r.partial },
        { key: "no", count: r.no },
        { key: "unclear", count: r.unclear },
        { key: "na", count: r.na },
        { key: "unassessed", count: r.unassessed },
      ];
      let x = barX;
      const rects = segs
        .filter((s) => s.count > 0)
        .map((s) => {
          const w = (s.count / denom) * barW;
          const el = `<rect x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="20" fill="${colors[s.key]}" />`;
          x += w;
          return el;
        })
        .join("");
      const applicable = r.yes + r.partial + r.no + r.unclear;
      const pct = applicable > 0 ? Math.round((r.yes / applicable) * 100) : 0;
      const designSuffix = r.notApplicableByDesign && r.notApplicableByDesign > 0 ? " appl." : "";
      const statLabel =
        r.total === 0
          ? "No applicable studies"
          : applicable > 0
            ? `${pct}% Yes (${applicable}/${r.total}${designSuffix})`
            : `Unassessed (0/${r.total}${designSuffix})`;
      return `<text x="16" y="${y + 14}" font-size="12" font-weight="600" fill="#1e293b">${escapeXml(r.code)}</text><rect x="${barX}" y="${y}" width="${barW}" height="20" fill="#f1f5f9" />${rects}<text x="${barX + barW + 10}" y="${y + 14}" font-size="11" fill="#475569">${escapeXml(statLabel)}</text>`;
    })
    .join("\n");

  const legendY = height - 22;
  const legendItems: [string, string][] = [
    ["Yes", colors.yes],
    ["Partial", colors.partial],
    ["No", colors.no],
    ["Unclear", colors.unclear],
    ["N/A", colors.na],
    ["Unassessed", colors.unassessed],
  ];
  const legend = legendItems
    .map(([lbl, fill], idx) => {
      const lx = barX + idx * 88;
      return `<rect x="${lx}" y="${legendY - 9}" width="11" height="11" rx="2" fill="${fill}" /><text x="${lx + 15}" y="${legendY}" font-size="11" fill="#334155">${escapeXml(lbl)}</text>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="ui-sans-serif, system-ui, sans-serif">
  <rect width="${width}" height="${height}" fill="#ffffff" />
  <text x="16" y="28" font-size="15" font-weight="700" fill="#0f172a">Study Quality Appraisal Summary (§25)${scope ? " — " + escapeXml(scope) : ""}</text>
  <text x="16" y="44" font-size="11" fill="#64748b">Distribution of criterion judgments across assessed studies</text>
  ${rowsSvg}
  ${legend}
</svg>`;
}

// ---------------- COMPARABILITY GUARDRAIL (PRINCIPLE #10) ----------------

export type ComparabilityWarning = {
  fieldId: string;
  fieldLabel: string;
  distinctValues: string[];
  missingCount: number;
};

export function checkComparisonComparability(
  studyIds: string[],
  contextFields: { id: string; label: string }[],
  valueMap: Map<string, ExtractableValueShape>,
): { comparable: boolean; warnings: ComparabilityWarning[] } {
  if (studyIds.length < 2 || contextFields.length === 0) {
    return { comparable: true, warnings: [] };
  }
  const warnings: ComparabilityWarning[] = [];
  for (const field of contextFields) {
    const distinct = new Set<string>();
    let missingCount = 0;
    for (const sid of studyIds) {
      const v = valueMap.get(`${sid}:${field.id}`);
      if (v?.status === "na") continue;
      if (!v || v.status !== "extracted" || !v.value?.trim()) {
        missingCount += 1;
      } else {
        distinct.add(v.value.trim().toLowerCase());
      }
    }
    if (distinct.size >= 2 || missingCount > 0) {
      // Preserve readable casing from first seen extracted entry
      const labels: string[] = [];
      const seenLower = new Set<string>();
      for (const sid of studyIds) {
        const v = valueMap.get(`${sid}:${field.id}`);
        const raw = v?.status === "extracted" ? v.value?.trim() : undefined;
        if (raw && !seenLower.has(raw.toLowerCase())) {
          seenLower.add(raw.toLowerCase());
          labels.push(raw);
        }
      }
      warnings.push({
        fieldId: field.id,
        fieldLabel: field.label,
        distinctValues: labels,
        missingCount,
      });
    }
  }
  return { comparable: warnings.length === 0, warnings };
}

// ---------------- SYNTHESIS CHARTS & SVG ----------------

export type SynthesisChartsData = {
  totalStudies: number;
  byYear: { year: number; count: number }[];
  byTaxonomy: { id: string; name: string; count: number }[];
  completeness: {
    fieldId: string;
    label: string;
    extracted: number;
    nr: number;
    na: number;
    empty: number;
  }[];
};

export function computeSynthesisCharts(
  studies: { id: string; year: number | null }[],
  taxonomyNodes: { id: string; name: string }[],
  studyTaxonomy: { studyId: string; nodeId: string }[],
  extractionFields: { id: string; label: string }[],
  extractionValues: { studyId: string; fieldId: string; status: "empty" | "extracted" | "nr" | "na" }[],
): SynthesisChartsData {
  const studySet = new Set(studies.map((s) => s.id));
  const yearCounts = new Map<number, number>();
  for (const s of studies) {
    if (s.year && s.year >= 1900 && s.year <= 2100) {
      yearCounts.set(s.year, (yearCounts.get(s.year) ?? 0) + 1);
    }
  }
  const years = [...yearCounts.keys()];
  const start = Math.min(...years),
    end = Math.max(...years);
  if (end - start <= 500) for (let y = start; y <= end; y++) if (!yearCounts.has(y)) yearCounts.set(y, 0);
  const byYear = [...yearCounts.entries()].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count }));

  const taxCounts = new Map<string, number>();
  for (const link of studyTaxonomy) {
    if (studySet.has(link.studyId)) {
      taxCounts.set(link.nodeId, (taxCounts.get(link.nodeId) ?? 0) + 1);
    }
  }
  const byTaxonomy = taxonomyNodes.map((n) => ({
    id: n.id,
    name: n.name,
    count: taxCounts.get(n.id) ?? 0,
  }));

  const valMap = new Map<string, "empty" | "extracted" | "nr" | "na">();
  for (const v of extractionValues) {
    if (studySet.has(v.studyId)) {
      valMap.set(`${v.studyId}:${v.fieldId}`, v.status);
    }
  }
  const completeness = extractionFields.map((f) => {
    let extracted = 0;
    let nr = 0;
    let na = 0;
    let empty = 0;
    for (const s of studies) {
      const st = valMap.get(`${s.id}:${f.id}`) ?? "empty";
      if (st === "extracted") extracted += 1;
      else if (st === "nr") nr += 1;
      else if (st === "na") na += 1;
      else empty += 1;
    }
    return { fieldId: f.id, label: f.label, extracted, nr, na, empty };
  });

  return { totalStudies: studies.length, byYear, byTaxonomy, completeness };
}

export function renderSynthesisSvg(data: SynthesisChartsData, scope = ""): string {
  const width = 760;
  const height = Math.max(280, 120 + Math.max(data.byYear.length, data.byTaxonomy.length, 3) * 28);
  const maxYear = Math.max(1, ...data.byYear.map((y) => y.count));
  const maxTax = Math.max(1, ...data.byTaxonomy.map((t) => t.count));

  const yearBars = data.byYear.length
    ? data.byYear
        .map((r, i) => {
          const y = 78 + i * 26;
          const w = Math.max(4, (r.count / maxYear) * 220);
          return `<text x="20" y="${y + 13}" font-size="11" fill="#334155">${r.year}</text><rect x="64" y="${y}" width="${w.toFixed(1)}" height="16" rx="2" fill="#4f46e5" /><text x="${(70 + w).toFixed(1)}" y="${y + 13}" font-size="11" fill="#475569">${r.count}</text>`;
        })
        .join("\n")
    : `<text x="20" y="96" font-size="11" fill="#94a3b8">No dated studies yet</text>`;

  const taxBars = data.byTaxonomy.length
    ? data.byTaxonomy
        .map((t, i) => {
          const y = 78 + i * 26;
          const w = t.count > 0 ? Math.max(4, (t.count / maxTax) * 180) : 0;
          const label = t.name.length > 22 ? `${t.name.slice(0, 21)}…` : t.name;
          return `<text x="380" y="${y + 13}" font-size="11" fill="#334155">${escapeXml(label)}</text><rect x="536" y="${y}" width="${w.toFixed(1)}" height="16" rx="2" fill="#0d9488" /><text x="${(542 + w).toFixed(1)}" y="${y + 13}" font-size="11" fill="#475569">${t.count}</text>`;
        })
        .join("\n")
    : `<text x="380" y="96" font-size="11" fill="#94a3b8">No taxonomy categories yet</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" font-family="ui-sans-serif, system-ui, sans-serif">
  <rect width="${width}" height="${height}" fill="#ffffff" />
  <text x="20" y="28" font-size="15" font-weight="700" fill="#0f172a">Synthesis Overview (n=${data.totalStudies})${scope ? " — " + escapeXml(scope) : ""}</text>
  <text x="20" y="58" font-size="12" font-weight="600" fill="#1e293b">Studies by Year</text>
  <text x="380" y="58" font-size="12" font-weight="600" fill="#1e293b">Studies by Taxonomy Category</text>
  ${yearBars}
  ${taxBars}
</svg>`;
}

// ---------------- PUBLICATION EXPORTS (MD, LATEX, VOSVIEWER) ----------------

export function escapeLatex(text: string): string {
  return text
    .replace(/\\/g, "\u0001")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/\u0001/g, "\\textbackslash{}");
}

/**
 * Escapes author-drafted prose for LaTeX while preserving valid \cite{key1,key2} commands.
 */
export function escapeLatexProse(text: string): string {
  const cites: string[] = [];
  const withPlaceholders = text
    .replace(/\$[a-zA-Z0-9 +\-*/=^_().,<>]+\$/g, (math) => {
      const idx = cites.push(math) - 1;
      return "\u0002CITE" + idx + "\u0003";
    })
    .replace(/\\cite\{([A-Za-z0-9_:.\-,\s]+)\}/g, (_m, inner: string) => {
      const keys = inner
        .split(",")
        .map((k) => cleanCitationKey(k.trim()))
        .filter(Boolean);
      if (keys.length === 0) return "";
      const idx = cites.length;
      cites.push(`\\cite{${keys.join(",")}}`);
      return `\u0002CITE${idx}\u0003`;
    });
  return escapeLatex(withPlaceholders).replace(/\u0002CITE(\d+)\u0003/g, (_m, i: string) => cites[Number(i)] ?? "");
}

function escMdCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\|/g, "\\|")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

export type ManuscriptExportBundle = {
  title: string;
  topic: string;
  objective: string | null;
  phase: string;
  frameworkType: string;
  frameworkData: Record<string, string | undefined>;
  synthesisApproach: SynthesisApproach;
  synthesisRationale: string | null;
  tables?: Record<string, unknown[][]>;
  draft: Partial<Record<ManuscriptSectionKey, string>>;
  objectives?: { code: string; objective: string }[];
  rqs: { code: string; question: string }[];
  criteria: { kind: string; code: string; description: string }[];
  searches: { databaseName: string; queryString: string; recordsRetrieved: number; duplicatesRemoved: number }[];
  prisma: {
    dbRecordsIdentified: number;
    dbDuplicatesRemoved: number;
    dbRecordsScreened: number;
    dbExcludedTA: number;
    dbReportsNotRetrieved?: number;
    dbExcludedFT: number;
    otherRecordsIdentified?: number;
    otherReportsNotRetrieved?: number;
    otherExcludedFT?: number;
    otherIncluded?: number;
    totalIncluded: number;
  };
  qualitySummary: QualitySummaryRow[];
  taxonomy: { name: string; count: number }[];
  gaps: {
    title: string;
    status: string;
    cautiousFormulation: string | null;
    supportsCount: number;
    challengesCount: number;
  }[];
  studies: {
    paperCode: string;
    citationKey: string;
    title: string;
    authors: string | null;
    year: number | null;
    venue: string | null;
  }[];
};

function formatPrismaNarrative(p: ManuscriptExportBundle["prisma"]): string {
  const parts = [
    `${p.dbRecordsIdentified} database records identified`,
    `${p.dbDuplicatesRemoved} duplicates removed`,
    `${p.dbRecordsScreened} screened`,
    `${p.dbExcludedTA} excluded at T/A`,
  ];
  if (p.dbReportsNotRetrieved) parts.push(`${p.dbReportsNotRetrieved} reports not retrieved`);
  parts.push(`${p.dbExcludedFT} excluded at full-text`);
  if (p.otherRecordsIdentified) {
    parts.push(
      `${p.otherRecordsIdentified} identified via other methods (${p.otherIncluded ?? 0} included, ${p.otherExcludedFT ?? 0} excluded at full-text${p.otherReportsNotRetrieved ? `, ${p.otherReportsNotRetrieved} not retrieved` : ""})`,
    );
  }
  parts.push(`${p.totalIncluded} total studies included`);
  return `${parts.join("; ")}.`;
}

export function renderReviewMarkdown(b: ManuscriptExportBundle): string {
  const lines: string[] = [
    `# ${b.title}`,
    "",
    `> Phase: ${b.phase} · Framework: ${b.frameworkType.toUpperCase()} · Synthesis: ${SYNTHESIS_APPROACH_META[b.synthesisApproach].label}`,
    "",
  ];

  for (const sec of MANUSCRIPT_SECTIONS) {
    lines.push(`## ${sec.heading}`, "");
    const content = b.draft[sec.key]?.trim();
    if (content) {
      lines.push(content, "");
    }

    if (sec.key === "introduction") {
      if (!content) {
        lines.push(`**Topic:** ${b.topic}`);
        if (b.objective) lines.push("", `**Objective:** ${b.objective}`);
        lines.push("");
      }
      if (b.objectives && b.objectives.length > 0) {
        lines.push("### Research Objectives", "");
        for (const ro of b.objectives) lines.push(`- **${ro.code}:** ${ro.objective}`);
        lines.push("");
      }
      if (b.rqs.length > 0) {
        lines.push("### Research Questions", "");
        for (const rq of b.rqs) lines.push(`- **${rq.code}:** ${rq.question}`);
        lines.push("");
      }
    } else if (sec.key === "methodology") {
      lines.push(`**PRISMA summary:** ${formatPrismaNarrative(b.prisma)}`, "");
      if (b.criteria.length > 0) {
        lines.push("### Eligibility Criteria", "");
        for (const c of b.criteria) lines.push(`- **${c.code}** (${c.kind}): ${c.description}`);
        lines.push("");
      }
      if (b.searches.length > 0) {
        lines.push(
          "### Search Log (Formal)",
          "",
          "| Database | Query | Retrieved | Duplicates |",
          "| --- | --- | ---: | ---: |",
        );
        for (const s of b.searches) {
          lines.push(
            `| ${escMdCell(s.databaseName)} | \`${escMdCell(s.queryString).replace(/`/g, "'")}\` | ${s.recordsRetrieved} | ${s.duplicatesRemoved} |`,
          );
        }
        lines.push("");
      }
    } else if (sec.key === "taxonomy") {
      if (b.taxonomy.length > 0) {
        for (const t of b.taxonomy) lines.push(`- **${t.name}**: ${t.count} study/studies`);
        lines.push("");
      } else if (!content) {
        lines.push(`_${sec.prompt}_`, "");
      }
    } else if (sec.key === "results") {
      if (b.qualitySummary.length > 0) {
        lines.push(
          "### Quality Appraisal Summary",
          "",
          "| Code | Criterion | Yes | Partial | No | Unclear | N/A | Unassessed |",
          "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        );
        for (const q of b.qualitySummary) {
          lines.push(
            `| ${escMdCell(q.code)} | ${escMdCell(q.question)} | ${q.yes} | ${q.partial} | ${q.no} | ${q.unclear} | ${q.na} | ${q.unassessed} |`,
          );
        }
        lines.push("");
      }
      if (b.studies.length > 0) {
        lines.push(
          "### Included Studies",
          "",
          "| ID | Title | Authors | Year | Venue |",
          "| --- | --- | --- | ---: | --- |",
        );
        for (const st of b.studies) {
          lines.push(
            `| ${escMdCell(st.paperCode)} | ${escMdCell(st.title)} | ${escMdCell(st.authors)} | ${st.year ?? ""} | ${escMdCell(st.venue)} |`,
          );
        }
        lines.push("");
      } else if (!content && b.qualitySummary.length === 0) {
        lines.push(`_${sec.prompt}_`, "");
      }
    } else if (sec.key === "discussion") {
      if (b.synthesisRationale && !content) lines.push(`**Synthesis rationale:** ${b.synthesisRationale}`, "");
      if (b.gaps.length > 0) {
        lines.push("### Candidate & Verified Research Gaps", "");
        for (const g of b.gaps) {
          lines.push(
            `- **${g.title}** (${g.status}; ${g.supportsCount} supporting, ${g.challengesCount} challenging)${g.cautiousFormulation ? `: ${g.cautiousFormulation}` : ""}`,
          );
        }
        lines.push("");
      } else if (!content && !b.synthesisRationale) {
        lines.push(`_${sec.prompt}_`, "");
      }
    } else if (!content) {
      lines.push(`_${sec.prompt}_`, "");
    }
  }

  for (const [heading, rows] of Object.entries(b.tables ?? {})) {
    if (rows.length <= 1 || heading === "Search log") continue;
    lines.push("## " + heading, "");
    rows.forEach((row, i) => {
      lines.push("| " + row.map((c) => escMdCell(String(c ?? ""))).join(" | ") + " |");
      if (!i) lines.push("| " + "--- | ".repeat(row.length).trim());
    });
    lines.push("");
  }
  return lines.join("\n");
}

export function renderReviewLatex(
  b: ManuscriptExportBundle,
  publisher: string | null = null,
  bibliography = "review-studies",
): string {
  const e = escapeLatex;
  const ep = escapeLatexProse;
  const parts: string[] = [
    publisher === "ieee"
      ? "\\documentclass[journal]{IEEEtran}"
      : publisher === "elsevier"
        ? "\\documentclass[preprint]{elsarticle}"
        : "\\documentclass[11pt]{article}",
    "\\usepackage{tabularx}",
    "\\usepackage{graphicx}",
    "\\usepackage[utf8]{inputenc}",
    "\\usepackage{booktabs}",
    "\\usepackage{hyperref}",
    `\\title{${e(b.title)}}`,
    "\\author{}",
    "\\date{}",
    "\\begin{document}",
    publisher === "elsevier" ? "\\begin{frontmatter}" : "\\maketitle",
    "",
  ];

  const abs = b.draft.abstract?.trim() || `${b.topic} (${b.prisma.totalIncluded} studies included.)`;
  parts.push("\\begin{abstract}", ep(abs), "\\end{abstract}", publisher === "elsevier" ? "\\end{frontmatter}" : "");

  parts.push("\\section{Introduction}");
  parts.push(ep(b.draft.introduction?.trim() || b.objective || b.topic));
  if (b.objectives && b.objectives.length > 0) {
    parts.push("\\begin{itemize}");
    for (const ro of b.objectives) parts.push(`  \\item \\textbf{${e(ro.code)}:} ${e(ro.objective)}`);
    parts.push("\\end{itemize}");
  }
  if (b.rqs.length > 0) {
    parts.push("\\begin{itemize}");
    for (const rq of b.rqs) parts.push(`  \\item \\textbf{${e(rq.code)}:} ${e(rq.question)}`);
    parts.push("\\end{itemize}");
  }
  parts.push("");

  if (b.draft.relatedWork) parts.push("\\section{Related Work}", ep(b.draft.relatedWork));
  parts.push("\\section{Methodology}");
  parts.push(ep(b.draft.methodology?.trim() || formatPrismaNarrative(b.prisma)));
  if (b.criteria.length > 0) {
    parts.push("\\begin{itemize}");
    for (const c of b.criteria) parts.push(`  \\item \\textbf{${e(c.code)} (${e(c.kind)}):} ${e(c.description)}`);
    parts.push("\\end{itemize}");
  }
  parts.push("");

  parts.push("\\section{Results}");
  parts.push(
    "\\begin{figure*}[htbp]",
    "\\centering",
    "\\IfFileExists{prisma.pdf}{\\includegraphics[width=\\linewidth]{prisma.pdf}}{\\fbox{\\parbox{0.94\\linewidth}{" +
      e(formatPrismaNarrative(b.prisma)) +
      "}}}",
    "\\caption{PRISMA study selection}",
    "\\label{fig:prisma}",
    "\\end{figure*}",
  );
  if (b.draft.results?.trim()) parts.push(ep(b.draft.results.trim()), "");
  function table(heading: string, rows: unknown[][], cite = false) {
    const [header, ...data] = rows;
    for (let offset = 0; offset < data.length; offset += 8) {
      parts.push(
        "\\begin{table*}[htbp]",
        "\\centering\\scriptsize",
        "\\caption{" + e(heading) + (offset ? " (continued)" : "") + "}",
        "\\label{tab:" + heading.replace(/[^A-Za-z]/g, "") + offset + "}",
        "\\begin{tabularx}{\\textwidth}{" + ">{\\raggedright\\arraybackslash}X".repeat(header.length) + "}",
        "\\toprule",
        header.map((h) => e(String(h))).join(" & ") + " \\\\",
        "\\midrule",
        ...data
          .slice(offset, offset + 8)
          .map(
            (row) =>
              row
                .map((v, i) =>
                  cite && i === 3
                    ? "\\cite{" + (cleanCitationKey(String(v)) || "ref") + "}"
                    : e(String(v ?? "").replace(/\s+/g, " ")),
                )
                .join(" & ") + " \\\\",
          ),
        "\\bottomrule",
        "\\end{tabularx}",
        "\\end{table*}",
        "",
      );
    }
  }
  table(
    "Studies",
    [["ID", "Title", "Year", "Key"], ...b.studies.map((s) => [s.paperCode, s.title, s.year, s.citationKey])],
    true,
  );
  for (const [heading, rows] of Object.entries(b.tables ?? {})) table(heading, rows);

  parts.push("\\section{Taxonomy and Thematic Synthesis}");
  parts.push(ep(b.draft.taxonomy?.trim() || `Synthesis approach: ${SYNTHESIS_APPROACH_META[b.synthesisApproach].label}.`));
  if (b.taxonomy.length > 0) {
    parts.push("\\begin{itemize}");
    for (const t of b.taxonomy) parts.push(`  \\item \\textbf{${e(t.name)}:} ${t.count} study/studies`);
    parts.push("\\end{itemize}");
  }
  parts.push("");

  parts.push("\\section{Discussion}");
  parts.push(
    ep(
      b.draft.discussion?.trim() ||
        b.synthesisRationale ||
        "Interpret findings with respect to heterogeneity and study quality.",
    ),
  );
  parts.push("");

  parts.push("\\section{Future Research Directions}");
  parts.push(
    ep(b.draft.futureDirections?.trim() || "Prioritize evidence-supported gaps corroborated across multiple studies."),
  );
  parts.push("");

  parts.push("\\section{Conclusion}");
  parts.push(ep(b.draft.conclusion?.trim() || "Summarize evidence strength, limitations, and main contribution."));
  for (const sec of MANUSCRIPT_SECTIONS.slice(MANUSCRIPT_SECTIONS.findIndex((s) => s.key === "conclusion") + 1)) {
    const content = b.draft[sec.key];
    if (content) parts.push("\\section{" + e(sec.heading) + "}", ep(content));
  }
  parts.push(
    "",
    "\\bibliographystyle{" +
      (publisher === "ieee" ? "IEEEtran" : publisher === "elsevier" ? "elsarticle-num" : "plain") +
      "}",
    "\\bibliography{" + bibliography + "}",
    "\\end{document}",
    "",
  );

  return parts.join("\n");
}

export function buildVosviewerCsv(
  studies: {
    id: string;
    authors: string | null;
    title: string;
    year: number | null;
    venue: string | null;
    doi: string | null;
    abstract: string | null;
    entryType: string;
  }[],
  taxonomyNamesByStudyId: Map<string, string[]>,
): string {
  const header = [
    "Authors",
    "Title",
    "Year",
    "Source title",
    "DOI",
    "Abstract",
    "Author Keywords",
    "Index Keywords",
    "Document Type",
  ];
  const rows = studies.map((s) => {
    const tags = (taxonomyNamesByStudyId.get(s.id) ?? []).join("; ");
    return [
      s.authors?.replace(/\s+and\s+/gi, "; ") ?? "",
      s.title,
      s.year ?? "",
      s.venue ?? "",
      s.doi ?? "",
      s.abstract ?? "",
      "",
      tags,
      (
        { article: "Article", inproceedings: "Conference Paper", incollection: "Book Chapter", book: "Book" } as Record<
          string,
          string
        >
      )[s.entryType] ?? "Other",
    ];
  });
  return toCsv(header, rows);
}
