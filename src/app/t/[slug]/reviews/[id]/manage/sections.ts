import "server-only";
import { and, asc, eq, desc } from "drizzle-orm";
import type { DbOrTx } from "@/db";
import {
  reviewObjectives,
  reviewQuestions,
  reviewCriteria,
  reviewSearches,
  reviewExtractionFields,
  reviewExistingReviews,
  reviewGaps,
  reviewGapLinks,
  reviewQualityCriteria,
  reviewTaxonomyNodes,
  EXISTING_REVIEW_TYPES,
  OVERLAP_DECISIONS,
  GAP_LINK_STANCES,
} from "@/db/schema";

type Field = { key: string; label: string; required?: boolean; max?: number; options?: readonly string[]; year?: boolean };
const code = { key: "code", label: "Code", required: true, max: 20 };
const question = { key: "question", label: "Question", required: true, max: 500 };
const title = { key: "title", label: "Title", required: true, max: 300 };
const criteria = [
  code,
  { key: "description", label: "Criterion", required: true, max: 500 },
  { key: "domain", label: "Eligibility domain", max: 100 },
  { key: "applicability", label: "Applies at", options: ["Both stages", "Title and abstract", "Full text"] },
];
const groups = [
  ["questions", "Research questions", reviewQuestions, [code, question, { key: "evidencePlan", label: "Evidence plan", max: 1000 }]],
  ["objectives", "Research objectives", reviewObjectives, [code, { key: "objective", label: "Objective", required: true, max: 500 }]],
  ["inclusion", "Inclusion criteria", reviewCriteria, criteria],
  ["exclusion", "Exclusion criteria", reviewCriteria, criteria],
  ["searches", "Search logs", reviewSearches, []],
  [
    "fields",
    "Extraction fields",
    reviewExtractionFields,
    [
      { key: "label", label: "Field name", required: true, max: 150 },
      { key: "instructions", label: "Coding instructions" },
      { key: "readingPass", label: "Reading pass", options: ["1", "2", "3", "4"], required: true },
    ],
  ],
  [
    "existing",
    "Existing reviews",
    reviewExistingReviews,
    [
      title,
      { key: "authorsYear", label: "Authors and year", required: true, max: 200 },
      { key: "reviewType", label: "Review type", options: EXISTING_REVIEW_TYPES, required: true },
      { key: "publicationYear", label: "Publication year", year: true },
      { key: "coverageStartYear", label: "Coverage start", year: true },
      { key: "coverageEndYear", label: "Coverage end", year: true },
      { key: "databasesSearched", label: "Databases searched" },
      { key: "criteriaSummary", label: "Criteria summary" },
      { key: "limitations", label: "Limitations" },
      { key: "overlapDecision", label: "Overlap", options: OVERLAP_DECISIONS, required: true },
    ],
  ],
  [
    "gaps",
    "Research gaps",
    reviewGaps,
    [
      title,
      { key: "cautiousFormulation", label: "Cautious formulation" },
      { key: "debateSignal", label: "Debate signal" },
      { key: "previousReviewsChecked", label: "Previous reviews checked" },
      { key: "importanceNote", label: "Importance" },
      { key: "scopeNote", label: "Scope" },
    ],
  ],
  [
    "links",
    "Gap evidence",
    reviewGapLinks,
    [
      { key: "stance", label: "Stance", options: GAP_LINK_STANCES, required: true },
      { key: "note", label: "Evidence note" },
    ],
  ],
  [
    "quality",
    "Quality criteria",
    reviewQualityCriteria,
    [code, question, { key: "guidance", label: "Assessment guidance" }],
  ],
  [
    "taxonomy",
    "Taxonomy",
    reviewTaxonomyNodes,
    [
      { key: "name", label: "Category name", required: true, max: 150 },
      { key: "description", label: "Description" },
    ],
  ],
] as const;
export const sections = groups.map(([key, label, table, fields]) => ({
  key,
  label,
  table,
  fields: fields as readonly Field[],
  protocol: ["objectives", "questions", "inclusion", "exclusion", "fields", "quality"].includes(key),
}));
export async function readSection(client: DbOrTx, section: (typeof sections)[number], reviewId: string, tenantId: string) {
  const { table, key } = section;
  return client
    .select()
    .from(table)
    .where(
      and(
        eq(table.reviewId, reviewId),
        "tenantId" in table ? eq(table.tenantId, tenantId) : undefined,
        key === "inclusion" || key === "exclusion" ? eq(reviewCriteria.kind, key) : undefined,
      ),
    )
    .orderBy(
      asc(table.position),
      key === "searches" ? desc(reviewSearches.searchedAt) : asc(table.createdAt),
      asc(table.id),
    );
}
