// =============================================================
// REVIEW DETAIL ACTIONS — topic evaluation, PICOC/PCC scope,
// RQs, checklists, supervisor approval, protocol lock & change log,
// criteria, and one-click linked SLR project generation.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EXTRACTION_VERIFICATION_MODES,
  REVIEW_CRITERION_KINDS,
  REVIEW_FEATURE_KEYS,
  REVIEW_FRAMEWORKS,
  REVIEW_PHASES,
  REVIEW_SCREENING_MODES,
  REVIEW_TITLE_STYLES,
  SYNTHESIS_APPROACHES,
  groupMembers,
  literatureReviews,
  milestones,
  projectMembers,
  projects,
  reviewChecklists,
  reviewCriteria,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewGaps,
  reviewObjectives,
  reviewObservations,
  reviewProtocolChanges,
  reviewProtocolImports,
  reviewQuestions,
  reviewSearches,
  reviewStudies,
  reviewScreeningVotes,
  tasks,
  tenantMemberships,
  users,
  type ReviewEnabledFeatures,
  type ReviewFeatureKey,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { refreshReviewLayout } from "@/lib/review-revalidate";
import { isDualObservationPairReconciled } from "@/lib/extraction-verification";
import type { FormState } from "@/lib/form-state";
import { notify } from "@/lib/notify";
import { summarizeProtocolImport } from "@/lib/protocol-import";
import { evaluateProtocolReadiness, formatProtocolLockError } from "@/lib/protocol-readiness";
import { isInitialProtocolLockChange } from "@/lib/review-progress";
import { requireReviewAccess } from "@/lib/review-access";
import { flagImpactedFindingsForExtractionValue } from "@/lib/review-impact";
import {
  FORMAL_POST_LOCK_PHASES,
  SLR_PROJECT_MILESTONES,
  nextSequenceCode,
  resolveReviewFeatures,
} from "@/lib/review-templates";
import { denyAccess } from "@/lib/security-log";

async function loadReview(formData: FormData, opts?: { requireManager?: boolean }) {
  return requireReviewAccess(formData, {
    requireManager: opts?.requireManager,
    actionLabel: opts?.requireManager ? "manage review" : "modify review",
  });
}

function refreshReview(basePath: string, reviewId: string, groupId?: string) {
  refreshReviewLayout(basePath, reviewId, groupId);
}

function amendmentDiff(before: Record<string, unknown>, after: Record<string, unknown>, prefix = ""): string {
  return (
    Object.entries(after)
      .flatMap(([key, next]) => {
        const old = before[key];
        if (key === "updatedAt" || JSON.stringify(old ?? "") === JSON.stringify(next ?? "")) return [];
        if (key === "frameworkData")
          return amendmentDiff(old as Record<string, unknown>, next as Record<string, unknown>, "Framework · ");
        const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v || "—"));
        return [prefix + key + " · " + show(old) + " → " + show(next)];
      })
      .filter(Boolean)
      .join("\n") || "No field changes"
  );
}

const optText = (max: number) => z.string().trim().max(max, `Keep under ${max} characters`);

// ---------------- TOPIC EVALUATION (§1–2) ----------------

const TopicEvalSchema = z.object({
  importance: optText(600),
  researchability: optText(600),
  feasibility: optText(600),
  scope: optText(600),
  contributionFit: optText(600),
  interest: optText(600),
  workloadNote: optText(600),
  grandmaTechnical: optText(600),
  grandmaPlain: optText(600),
  newspaperNeed: optText(600),
  newspaperStakeholders: optText(600),
  citationSummary: optText(1000),
});

export async function saveTopicAssessment(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    importance: String(formData.get("importance") ?? ""),
    researchability: String(formData.get("researchability") ?? ""),
    feasibility: String(formData.get("feasibility") ?? ""),
    scope: String(formData.get("scope") ?? ""),
    contributionFit: String(formData.get("contributionFit") ?? ""),
    interest: String(formData.get("interest") ?? ""),
    workloadNote: String(formData.get("workloadNote") ?? ""),
    grandmaTechnical: String(formData.get("grandmaTechnical") ?? ""),
    grandmaPlain: String(formData.get("grandmaPlain") ?? ""),
    newspaperNeed: String(formData.get("newspaperNeed") ?? ""),
    newspaperStakeholders: String(formData.get("newspaperStakeholders") ?? ""),
    citationSummary: String(formData.get("citationSummary") ?? ""),
  };
  const parsed = TopicEvalSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };

  const debateSignals = formData
    .getAll("debateSignals")
    .map((v) => String(v).slice(0, 60))
    .filter(Boolean)
    .slice(0, 20);

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topicEvaluation: { ...parsed.data, debateSignals },
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated topic assessment for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Topic assessment saved" };
}

// ---------------- SCOPE, FRAMEWORK & CONTRIBUTION (§3–6) ----------------

const ScopeSchema = z.object({
  topic: z.string().trim().min(5, "Describe the topic (at least 5 characters)").max(500),
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(200),
  titleStyle: z.enum(REVIEW_TITLE_STYLES),
  researchArea: z.string().max(60),
  frameworkType: z.enum(REVIEW_FRAMEWORKS),
  population: optText(600),
  intervention: optText(600),
  comparison: optText(600),
  outcome: optText(600),
  context: optText(600),
  concept: optText(600),
  customNotes: optText(1000),
  studyDesign: optText(400),
  timePeriod: optText(200),
  objective: optText(1000),
  intendedContribution: optText(1000),
  changeRationale: optText(500),
});

export async function saveScopeAndFramework(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const raw = {
    topic: String(formData.get("topic") ?? ""),
    title: String(formData.get("title") ?? ""),
    titleStyle: String(formData.get("titleStyle") ?? review.titleStyle),
    researchArea: String(formData.get("researchArea") ?? ""),
    frameworkType: String(formData.get("frameworkType") ?? review.frameworkType),
    population: String(formData.get("population") ?? review.frameworkData.population ?? ""),
    intervention: String(formData.get("intervention") ?? review.frameworkData.intervention ?? ""),
    comparison: String(formData.get("comparison") ?? review.frameworkData.comparison ?? ""),
    outcome: String(formData.get("outcome") ?? review.frameworkData.outcome ?? ""),
    context: String(formData.get("context") ?? review.frameworkData.context ?? ""),
    concept: String(formData.get("concept") ?? review.frameworkData.concept ?? ""),
    customNotes: String(formData.get("customNotes") ?? review.frameworkData.customNotes ?? ""),
    studyDesign: String(formData.get("studyDesign") ?? review.frameworkData.studyDesign ?? ""),
    timePeriod: String(formData.get("timePeriod") ?? review.frameworkData.timePeriod ?? ""),
    objective: String(formData.get("objective") ?? ""),
    intendedContribution: String(formData.get("intendedContribution") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = ScopeSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;

  if (d.researchArea && d.researchArea !== review.researchArea && !ctx.tenant.researchAreas.includes(d.researchArea)) {
    return { errors: { researchArea: ["Choose a research area from the list"] }, values: raw };
  }

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!d.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — explain why you are changing scope or framework."] },
        values: raw,
      };
    }
  }

  const contributionTypes = formData
    .getAll("contributionTypes")
    .map((v) => String(v).slice(0, 60))
    .filter(Boolean)
    .slice(0, 12);

  await db.transaction(async (tx) => {
    const changes = {
      topic: d.topic,
      title: d.title,
      titleStyle: d.titleStyle,
      researchArea: d.researchArea || null,
      frameworkType: d.frameworkType,
      frameworkData: {
        population: d.population,
        intervention: d.intervention,
        comparison: d.comparison,
        outcome: d.outcome,
        context: d.context,
        concept: d.concept,
        customNotes: d.customNotes,
        studyDesign: d.studyDesign,
        timePeriod: d.timePeriod,
      },
      objective: d.objective || null,
      intendedContribution: d.intendedContribution || null,
      contributionTypes,
      updatedAt: new Date(),
    };
    await tx
      .update(literatureReviews)
      .set(changes)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Scope & framework",
        whatChanged: amendmentDiff(review, changes),
        rationale: d.changeRationale,
        changedById: ctx.user.id,
      });
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated scope and framework for review ${d.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id, review.groupId);
  return { success: review.protocolLockedAt ? "Scope saved and amendment logged" : "Scope & framework saved" };
}

// ---------------- RESEARCH OBJECTIVES (§5) ----------------

const RoSchema = z.object({
  code: z.string().trim().max(20),
  objective: z.string().trim().min(5, "Enter a research objective (at least 5 characters)").max(500),
  changeRationale: optText(500),
});

export async function addResearchObjective(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    code: String(formData.get("code") ?? ""),
    objective: String(formData.get("objective") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = RoSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!parsed.data.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — provide a rationale for adding a research objective."] },
        values: raw,
      };
    }
  }

  const result = await db.transaction(async (tx) => {
    const [active] = await tx
      .select({ locked: literatureReviews.protocolLockedAt })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.groupId, review.groupId)));
    if (!active || !!active.locked !== !!review.protocolLockedAt)
      return { message: "The protocol changed. Reload before editing.", values: raw };
    const existing = await tx
      .select({ code: reviewObjectives.code, position: reviewObjectives.position })
      .from(reviewObjectives)
      .where(eq(reviewObjectives.reviewId, review.id));
    const nextPos = existing.reduce((max, item) => Math.max(max, item.position + 1), 0);
    const taken = new Set(existing.map((item) => item.code.toLowerCase()));
    const code = parsed.data.code || nextSequenceCode("RO", existing);
    if (taken.has(code.toLowerCase())) return { errors: { code: ["This code is already in use."] }, values: raw };
    await tx.insert(reviewObjectives).values({
      reviewId: review.id,
      code,
      objective: parsed.data.objective,
      position: nextPos,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research objectives",
        whatChanged: `Added ${code}: ${parsed.data.objective}`,
        rationale: parsed.data.changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added research objective ${code} to ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { success: "Added " + code };
  });
  if (result.success) refreshReview(ctx.basePath, review.id);
  return result;
}

export async function updateResearchObjective(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const objectiveId = String(formData.get("objectiveId") ?? "");
  const objective = String(formData.get("objective") ?? "").trim();
  const changeRationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);

  if (objective.length < 5 || objective.length > 500) {
    return { message: "Enter a research objective between 5 and 500 characters." };
  }
  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide an amendment rationale to edit a research objective." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewObjectives)
    .where(and(eq(reviewObjectives.id, objectiveId), eq(reviewObjectives.reviewId, review.id)));
  if (!existing) return { message: "Research objective not found." };

  await db.transaction(async (tx) => {
    await tx
      .update(reviewObjectives)
      .set({ objective })
      .where(and(eq(reviewObjectives.id, existing.id), eq(reviewObjectives.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research objectives",
        whatChanged: `Updated ${existing.code}: ${objective}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated research objective ${existing.code} in ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Updated ${existing.code}` };
}

export async function deleteResearchObjective(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const objectiveId = String(formData.get("objectiveId") ?? "");
  const changeRationale = String(formData.get("changeRationale") ?? "")
    .trim()
    .slice(0, 500);

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide a rationale to remove a research objective." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewObjectives)
    .where(and(eq(reviewObjectives.id, objectiveId), eq(reviewObjectives.reviewId, review.id)));
  if (!existing) return { message: "Research objective not found." };

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewObjectives)
      .where(and(eq(reviewObjectives.id, existing.id), eq(reviewObjectives.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research objectives",
        whatChanged: `Removed ${existing.code}: ${existing.objective}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed research objective ${existing.code} from ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Removed ${existing.code}` };
}

// ---------------- RESEARCH QUESTIONS (§5) ----------------

const RqSchema = z.object({
  code: z.string().trim().max(20),
  question: z.string().trim().min(5, "Enter a research question (at least 5 characters)").max(500),
  evidencePlan: optText(1000),
  changeRationale: optText(500),
});

export async function addResearchQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    code: String(formData.get("code") ?? ""),
    question: String(formData.get("question") ?? ""),
    evidencePlan: String(formData.get("evidencePlan") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = RqSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!parsed.data.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — provide a rationale for adding a research question."] },
        values: raw,
      };
    }
  }

  const rawGapIds = formData.getAll("gapIds").map((v) => String(v).trim()).filter(Boolean);

  const result = await db.transaction(async (tx) => {
    const [active] = await tx
      .select({ locked: literatureReviews.protocolLockedAt })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.groupId, review.groupId)));
    if (!active || !!active.locked !== !!review.protocolLockedAt)
      return { message: "The protocol changed. Reload before editing.", values: raw };
    const validGaps =
      rawGapIds.length > 0
        ? (
            await tx
              .select({ id: reviewGaps.id })
              .from(reviewGaps)
              .where(and(eq(reviewGaps.reviewId, review.id), eq(reviewGaps.tenantId, ctx.tenant.id)))
          ).map((g) => g.id)
        : [];
    const allowedGapIds = [...new Set(rawGapIds.filter((id) => validGaps.includes(id)))];
    const existing = await tx
      .select({ code: reviewQuestions.code, position: reviewQuestions.position })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id));
    const nextPos = existing.reduce((max, item) => Math.max(max, item.position + 1), 0);
    const taken = new Set(existing.map((item) => item.code.toLowerCase()));
    const code = parsed.data.code || nextSequenceCode("RQ", existing);
    if (taken.has(code.toLowerCase())) return { errors: { code: ["This code is already in use."] }, values: raw };
    await tx.insert(reviewQuestions).values({
      reviewId: review.id,
      code,
      question: parsed.data.question,
      evidencePlan: parsed.data.evidencePlan || null,
      gapIds: allowedGapIds,
      position: nextPos,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research questions",
        whatChanged: `Added ${code}: ${parsed.data.question}`,
        rationale: parsed.data.changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added research question ${code} to ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { success: "Added " + code };
  });
  if (result.success) refreshReview(ctx.basePath, review.id);
  return result;
}

export async function updateResearchQuestion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const questionId = String(formData.get("questionId") ?? "");
  const question = String(formData.get("question") ?? "").trim();
  const hasEvidencePlan = formData.has("evidencePlan");
  const evidencePlan = String(formData.get("evidencePlan") ?? "").trim().slice(0, 1000);
  const hasGapIds = formData.has("updateGapIds");
  const rawGapIds = hasGapIds ? formData.getAll("gapIds").map((v) => String(v).trim()).filter(Boolean) : [];
  const changeRationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);

  if (question.length < 5 || question.length > 500) {
    return { message: "Enter a research question between 5 and 500 characters." };
  }
  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide an amendment rationale to edit a research question." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewQuestions)
    .where(and(eq(reviewQuestions.id, questionId), eq(reviewQuestions.reviewId, review.id)));
  if (!existing) return { message: "Research question not found." };

  let gapIds: string[] | undefined;
  if (hasGapIds) {
    const validGapRows = await db
      .select({ id: reviewGaps.id })
      .from(reviewGaps)
      .where(and(eq(reviewGaps.reviewId, review.id), eq(reviewGaps.tenantId, ctx.tenant.id)));
    const validSet = new Set(validGapRows.map((g) => g.id));
    gapIds = [...new Set(rawGapIds.filter((id) => validSet.has(id)))];
  }

  await db.transaction(async (tx) => {
    await tx
      .update(reviewQuestions)
      .set({
        question,
        ...(hasEvidencePlan ? { evidencePlan: evidencePlan || null } : {}),
        ...(hasGapIds ? { gapIds } : {}),
      })
      .where(and(eq(reviewQuestions.id, existing.id), eq(reviewQuestions.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      const evidenceChanged = hasEvidencePlan && (evidencePlan || null) !== existing.evidencePlan;
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research questions",
        whatChanged: evidenceChanged
          ? `Updated ${existing.code}: ${question} (evidence plan: ${evidencePlan || "cleared"})`
          : `Updated ${existing.code}: ${question}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated research question ${existing.code} in ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Updated ${existing.code}` };
}

export async function updateResearchQuestionEvidencePlan(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const questionId = String(formData.get("questionId") ?? "");
  const evidencePlan = String(formData.get("evidencePlan") ?? "").trim().slice(0, 1000);
  const changeRationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);
  const rawGapIds = formData.getAll("gapIds").map((v) => String(v).trim()).filter(Boolean);

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide an amendment rationale to update an RQ evidence plan." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewQuestions)
    .where(and(eq(reviewQuestions.id, questionId), eq(reviewQuestions.reviewId, review.id)));
  if (!existing) return { message: "Research question not found." };

  const validGapRows = await db
    .select({ id: reviewGaps.id })
    .from(reviewGaps)
    .where(and(eq(reviewGaps.reviewId, review.id), eq(reviewGaps.tenantId, ctx.tenant.id)));
  const validSet = new Set(validGapRows.map((g) => g.id));
  const gapIds = [...new Set(rawGapIds.filter((id) => validSet.has(id)))];

  await db.transaction(async (tx) => {
    await tx
      .update(reviewQuestions)
      .set({ evidencePlan: evidencePlan || null, gapIds })
      .where(and(eq(reviewQuestions.id, existing.id), eq(reviewQuestions.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research questions",
        whatChanged: `Updated evidence plan for ${existing.code}: ${evidencePlan || "cleared"}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated evidence plan for ${existing.code} in ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Evidence plan saved for ${existing.code}` };
}

export async function deleteResearchQuestion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const questionId = String(formData.get("questionId") ?? "");
  const changeRationale = String(formData.get("changeRationale") ?? "")
    .trim()
    .slice(0, 500);

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide a rationale before removing a research question." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewQuestions)
    .where(and(eq(reviewQuestions.id, questionId), eq(reviewQuestions.reviewId, review.id)));
  if (!existing) return { message: "Research question not found." };

  if (review.protocolLockedAt) {
    const [rqCount] = await db.select({ n: count() }).from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id));
    if (rqCount.n <= 1) {
      return { message: "A locked protocol must keep at least 1 research question." };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewQuestions)
      .where(and(eq(reviewQuestions.id, existing.id), eq(reviewQuestions.reviewId, review.id)));

    // Clean up dangling RQ references in review_studies.rq_ids JSON arrays
    const taggedStudies = await tx
      .select({ id: reviewStudies.id, rqIds: reviewStudies.rqIds })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    for (const st of taggedStudies) {
      if (st.rqIds.includes(existing.id)) {
        await tx
          .update(reviewStudies)
          .set({ rqIds: st.rqIds.filter((id) => id !== existing.id), updatedAt: new Date() })
          .where(and(eq(reviewStudies.id, st.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Research questions",
        whatChanged: `Removed ${existing.code}: ${existing.question}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed research question ${existing.code} from ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Removed ${existing.code}` };
}

// ---------------- CHECKLISTS (§31 & §32) ----------------

export async function toggleChecklistItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const itemId = String(formData.get("itemId") ?? "");

  const [item] = await db
    .select()
    .from(reviewChecklists)
    .where(and(eq(reviewChecklists.id, itemId), eq(reviewChecklists.reviewId, review.id)));
  if (!item) return { message: "Checklist item not found." };

  const nextDone = !item.done;
  await db
    .update(reviewChecklists)
    .set({ done: nextDone, updatedById: ctx.user.id, updatedAt: new Date() })
    .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));

  refreshReview(ctx.basePath, review.id);
  return { success: nextDone ? "Item checked" : "Item unchecked" };
}

// ---------------- TOPIC APPROVAL & PHASE (MANAGERS ONLY) ----------------

export async function approveTopic(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topicApprovedById: ctx.user.id,
        topicApprovedAt: new Date(),
        phase: review.phase === "exploratory" ? "protocol_draft" : review.phase,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: [review.createdById],
        message: `${ctx.user.name} approved the topic for "${review.title}"`,
        link: `${ctx.basePath}/reviews/${review.id}`,
        actorId: ctx.user.id,
        kind: "status",
      },
      tx,
    );

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `approved topic for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Topic approved" };
}

export async function revokeTopicApproval(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  if (review.protocolLockedAt) {
    return { message: "Cannot revoke topic approval after the formal protocol has been locked." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        topicApprovedById: null,
        topicApprovedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `revoked topic approval for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Topic approval revoked" };
}

export async function updateReviewPhase(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  const nextPhaseRaw = String(formData.get("phase") ?? "");
  const parsed = z.enum(REVIEW_PHASES).safeParse(nextPhaseRaw);
  if (!parsed.success) return { message: "Choose a valid phase." };
  const nextPhase = parsed.data;

  if (FORMAL_POST_LOCK_PHASES.includes(nextPhase) && !review.protocolLockedAt) {
    return { message: "Lock the formal protocol before moving to searching, screening, or later phases." };
  }
  if (nextPhase === "protocol_locked" && !review.protocolLockedAt) {
    return { message: "Use the “Lock protocol” button on the Protocol & Criteria page to lock it." };
  }
  if (review.protocolLockedAt && (nextPhase === "exploratory" || nextPhase === "protocol_draft")) {
    return { message: "Cannot move a locked review back to exploratory or draft protocol phase." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({ phase: nextPhase, updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `moved review ${review.title} to ${nextPhase.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: "Phase updated" };
}

// ---------------- CREATE LINKED SLR PROJECT (MANAGERS ONLY) ----------------

export async function createLinkedSlrProject(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review, group } = access;
  if (review.projectId) return { message: "This review is already linked to a project." };

  const activeGroupMembers = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .innerJoin(
      tenantMemberships,
      and(
        eq(tenantMemberships.tenantId, ctx.tenant.id),
        eq(tenantMemberships.userId, groupMembers.userId),
        eq(tenantMemberships.disabled, false),
      ),
    )
    .innerJoin(users, and(eq(groupMembers.userId, users.id), eq(users.disabled, false)))
    .where(eq(groupMembers.groupId, group.id));

  const memberIds = [...new Set([group.supervisorId, ctx.user.id, ...activeGroupMembers.map((m) => m.userId)])];

  const linked = await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ projectId: literatureReviews.projectId })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (!fresh || fresh.projectId) return false;

    const [project] = await tx
      .insert(projects)
      .values({
        tenantId: ctx.tenant.id,
        groupId: group.id,
        title: `SLR: ${review.title}`.slice(0, 150),
        description: `Linked project for systematic literature review: ${review.topic}`.slice(0, 2000),
        status: "active",
        researchArea: review.researchArea,
        startDate: new Date(),
        createdById: ctx.user.id,
      })
      .returning({ id: projects.id });

    const [updated] = await tx
      .update(literatureReviews)
      .set({ projectId: project.id, updatedAt: new Date() })
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          isNull(literatureReviews.projectId),
        ),
      )
      .returning({ id: literatureReviews.id });

    if (!updated) {
      await tx.delete(projects).where(eq(projects.id, project.id));
      return false;
    }

    await tx.insert(projectMembers).values(memberIds.map((userId) => ({ projectId: project.id, userId })));

    let taskPos = 0;
    for (const msTemplate of SLR_PROJECT_MILESTONES) {
      const [ms] = await tx
        .insert(milestones)
        .values({ projectId: project.id, title: msTemplate.title })
        .returning({ id: milestones.id });
      await tx.insert(tasks).values(
        msTemplate.tasks.map((title) => ({
          projectId: project.id,
          milestoneId: ms.id,
          title,
          status: "todo" as const,
          priority: "medium" as const,
          createdById: ctx.user.id,
          position: taskPos++,
        })),
      );
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created linked SLR project for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: group.id,
        projectId: project.id,
      },
      tx,
    );
    return true;
  });

  if (!linked) return { message: "This review is already linked to a project." };

  refreshReview(ctx.basePath, review.id, group.id);
  revalidatePath(`${ctx.basePath}/projects`);
  return { success: "Linked SLR project created with 5 milestones" };
}

// ---------------- PROTOCOL DETAILS, CRITERIA & LOCK (§18–22) ----------------

const ProtocolDetailsSchema = z.object({
  screeningMode: z.enum(REVIEW_SCREENING_MODES),
  extractionVerificationMode: z.enum(EXTRACTION_VERIFICATION_MODES),
  synthesisApproach: z.enum(SYNTHESIS_APPROACHES),
  registryId: optText(120),
  registryName: optText(100),
  registryUrl: z.union([
    z.url({ protocol: /^https?$/, error: "Enter a full URL starting with https://" }).max(500),
    z.literal(""),
  ]),
  searchStrategyNotes: optText(2000),
  plannedDatabases: optText(1000),
  extractionPlan: optText(2000),
  qualityPlan: optText(2000),
  qualityJustification: optText(1000),
  synthesisPlan: optText(2000),
  changeRationale: optText(500),
});

export async function saveProtocolDetails(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    screeningMode: String(formData.get("screeningMode") ?? review.screeningMode),
    extractionVerificationMode: String(
      formData.get("extractionVerificationMode") ?? review.extractionVerificationMode,
    ),
    synthesisApproach: String(formData.get("synthesisApproach") ?? review.synthesisApproach),
    registryId: String(formData.get("registryId") ?? ""),
    registryName: String(formData.get("registryName") ?? ""),
    registryUrl: String(formData.get("registryUrl") ?? "").trim(),
    searchStrategyNotes: String(formData.get("searchStrategyNotes") ?? ""),
    plannedDatabases: String(formData.get("plannedDatabases") ?? review.plannedDatabases ?? ""),
    extractionPlan: String(formData.get("extractionPlan") ?? review.extractionPlan ?? ""),
    qualityPlan: String(formData.get("qualityPlan") ?? ""),
    qualityJustification: String(formData.get("qualityJustification") ?? review.qualityJustification ?? ""),
    synthesisPlan: String(formData.get("synthesisPlan") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = ProtocolDetailsSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!d.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — explain why you are amending it."] },
        values: raw,
      };
    }
  }

  if (d.screeningMode !== review.screeningMode) {
    const [vote] = await db
      .select({ id: reviewScreeningVotes.id })
      .from(reviewScreeningVotes)
      .where(eq(reviewScreeningVotes.reviewId, review.id))
      .limit(1);
    if (vote)
      return { message: "Screening has started. Keep the current mode to preserve independent decisions.", values: raw };
  }
  await db.transaction(async (tx) => {
    const changes = {
      screeningMode: d.screeningMode,
      extractionVerificationMode: d.extractionVerificationMode,
      synthesisApproach: d.synthesisApproach,
      registryId: d.registryId || null,
      registryName: d.registryName || null,
      registryUrl: d.registryUrl || null,
      searchStrategyNotes: d.searchStrategyNotes || null,
      plannedDatabases: d.plannedDatabases || null,
      extractionPlan: d.extractionPlan || null,
      qualityPlan: d.qualityPlan || null,
      qualityJustification: d.qualityJustification || null,
      synthesisPlan: d.synthesisPlan || null,
      updatedAt: new Date(),
    };
    await tx
      .update(literatureReviews)
      .set(changes)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    // When moving to a stricter extraction verification mode, invalidate prior verifications
    // that no longer satisfy the new standard and flag any findings citing them for review.
    const modeRank: Record<string, number> = { single: 0, second_reviewer: 1, dual_independent: 2 };
    const prevRank = modeRank[review.extractionVerificationMode] ?? 0;
    const nextRank = modeRank[d.extractionVerificationMode] ?? 0;
    if (nextRank > prevRank) {
      const [evRows, obsRows] = await Promise.all([
        tx
          .select({
            id: reviewExtractionValues.id,
            studyId: reviewExtractionValues.studyId,
            fieldId: reviewExtractionValues.fieldId,
            status: reviewExtractionValues.status,
            verificationStatus: reviewExtractionValues.verificationStatus,
            verifiedById: reviewExtractionValues.verifiedById,
            updatedById: reviewExtractionValues.updatedById,
          })
          .from(reviewExtractionValues)
          .where(
            and(
              eq(reviewExtractionValues.tenantId, ctx.tenant.id),
              eq(reviewExtractionValues.reviewId, review.id),
            ),
          ),
        d.extractionVerificationMode === "dual_independent"
          ? tx
              .select({
                studyId: reviewObservations.studyId,
                fieldId: reviewObservations.fieldId,
                reviewerId: reviewObservations.reviewerId,
                isPilot: reviewObservations.isPilot,
                reconciledAt: reviewObservations.reconciledAt,
              })
              .from(reviewObservations)
              .where(eq(reviewObservations.reviewId, review.id))
          : Promise.resolve([]),
      ]);
      const obsByStudyField = new Map<
        string,
        { reviewerId: string; isPilot: boolean; reconciledAt: Date | null }[]
      >();
      for (const o of obsRows) {
        if (!o.fieldId) continue;
        const k = `${o.studyId}:${o.fieldId}`;
        const list = obsByStudyField.get(k) ?? [];
        list.push(o);
        obsByStudyField.set(k, list);
      }
      for (const ev of evRows) {
        if (ev.status === "empty" || ev.verificationStatus !== "verified") continue;
        const validUnderNewMode =
          d.extractionVerificationMode === "dual_independent"
            ? isDualObservationPairReconciled(obsByStudyField.get(`${ev.studyId}:${ev.fieldId}`) ?? [])
            : Boolean(ev.verifiedById && ev.verifiedById !== ev.updatedById);
        if (!validUnderNewMode) {
          await tx
            .update(reviewExtractionValues)
            .set({
              verificationStatus: "unverified",
              verifiedById: null,
              verifiedAt: null,
              verificationNote: null,
              updatedAt: new Date(),
            })
            .where(eq(reviewExtractionValues.id, ev.id));
          await flagImpactedFindingsForExtractionValue(tx, {
            tenantId: ctx.tenant.id,
            reviewId: review.id,
            extractionValueId: ev.id,
            reason: `Verification mode changed from ${review.extractionVerificationMode} to ${d.extractionVerificationMode} — value must be re-verified under the new mode`,
          });
        }
      }
    }

    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Protocol details",
        whatChanged: amendmentDiff(review, changes),
        rationale: d.changeRationale,
        changedById: ctx.user.id,
      });
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated protocol details for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: review.protocolLockedAt ? "Protocol amended and logged" : "Protocol details saved" };
}

const CriterionSchema = z.object({
  domain: optText(100),
  applicability: z.enum(["Both stages", "Title and abstract", "Full text"]),
  kind: z.enum(REVIEW_CRITERION_KINDS),
  code: z.string().trim().max(20),
  description: z.string().trim().min(3, "Describe the criterion (at least 3 characters)").max(500),
  changeRationale: optText(500),
});

export async function addCriterion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const raw = {
    domain: String(formData.get("domain") ?? ""),
    applicability: String(formData.get("applicability") ?? "Both stages"),
    kind: String(formData.get("kind") ?? "inclusion"),
    code: String(formData.get("code") ?? ""),
    description: String(formData.get("description") ?? ""),
    changeRationale: String(formData.get("changeRationale") ?? ""),
  };
  const parsed = CriterionSchema.safeParse(raw);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values: raw };
  const d = parsed.data;

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!d.changeRationale) {
      return {
        errors: { changeRationale: ["The protocol is locked — explain why this criterion is being added."] },
        values: raw,
      };
    }
  }

  const result = await db.transaction(async (tx) => {
    const [active] = await tx
      .select({ locked: literatureReviews.protocolLockedAt })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.groupId, review.groupId)));
    if (!active || !!active.locked !== !!review.protocolLockedAt)
      return { message: "The protocol changed. Reload before editing.", values: raw };
    const existing = await tx
      .select({ code: reviewCriteria.code, position: reviewCriteria.position })
      .from(reviewCriteria)
      .where(and(eq(reviewCriteria.reviewId, review.id), eq(reviewCriteria.kind, d.kind)));
    const nextPos = existing.reduce((max, item) => Math.max(max, item.position + 1), 0);
    const taken = new Set(existing.map((item) => item.code.toLowerCase()));
    const prefix = d.kind === "inclusion" ? "IC" : "EC";
    const code = d.code || nextSequenceCode(prefix, existing);
    if (taken.has(code.toLowerCase())) return { errors: { code: ["This code is already in use."] }, values: raw };
    await tx.insert(reviewCriteria).values({
      reviewId: review.id,
      domain: d.domain || null,
      applicability: d.applicability,
      kind: d.kind,
      code,
      description: d.description,
      position: nextPos,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: d.kind === "inclusion" ? "Inclusion criteria" : "Exclusion criteria",
        whatChanged: `Added ${code}: ${d.description}`,
        rationale: d.changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added ${d.kind} criterion ${code} to ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { success: "Added " + code };
  });
  if (result.success) refreshReview(ctx.basePath, review.id);
  return result;
}

export async function updateCriterion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const criterionId = String(formData.get("criterionId") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  const domain = String(formData.get("domain") ?? "").trim().slice(0, 100);
  const rawApp = String(formData.get("applicability") ?? "Both stages");
  const appParsed = z.enum(["Both stages", "Title and abstract", "Full text"]).safeParse(rawApp);
  const changeRationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);

  if (description.length < 3 || description.length > 500) {
    return { message: "Describe the criterion (3 to 500 characters)." };
  }
  if (!appParsed.success) {
    return { message: "Choose a valid screening stage applicability." };
  }
  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide an amendment rationale to edit a criterion." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewCriteria)
    .where(and(eq(reviewCriteria.id, criterionId), eq(reviewCriteria.reviewId, review.id)));
  if (!existing) return { message: "Criterion not found." };

  await db.transaction(async (tx) => {
    await tx
      .update(reviewCriteria)
      .set({
        description,
        domain: domain || null,
        applicability: appParsed.data,
      })
      .where(and(eq(reviewCriteria.id, existing.id), eq(reviewCriteria.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: existing.kind === "inclusion" ? "Inclusion criteria" : "Exclusion criteria",
        whatChanged: `Updated ${existing.code}: ${description}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated ${existing.kind} criterion ${existing.code} in ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Updated ${existing.code}` };
}

export async function deleteCriterion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const criterionId = String(formData.get("criterionId") ?? "");
  const changeRationale = String(formData.get("changeRationale") ?? "")
    .trim()
    .slice(0, 500);

  if (review.protocolLockedAt) {
    if (!access.canManage) {
      return denyAccess(ctx.user, "amend locked review protocol", ctx.tenant.id);
    }
    if (!changeRationale) {
      return { message: "The protocol is locked — provide a rationale before deleting a criterion." };
    }
  }

  const [existing] = await db
    .select()
    .from(reviewCriteria)
    .where(and(eq(reviewCriteria.id, criterionId), eq(reviewCriteria.reviewId, review.id)));
  if (!existing) return { message: "Criterion not found." };

  if (review.protocolLockedAt && existing.kind === "inclusion") {
    const [icCount] = await db
      .select({ n: count() })
      .from(reviewCriteria)
      .where(and(eq(reviewCriteria.reviewId, review.id), eq(reviewCriteria.kind, "inclusion")));
    if (icCount.n <= 1) {
      return { message: "A locked protocol must keep at least 1 inclusion criterion." };
    }
  }

  if (existing.kind === "exclusion") {
    const [usedCount] = await db
      .select({ n: count() })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.exclusionCriterionId, existing.id),
        ),
      );
    if (usedCount.n > 0) {
      return {
        message: `Cannot remove ${existing.code} because ${usedCount.n} excluded stud${usedCount.n === 1 ? "y cites" : "ies cite"} it in PRISMA reporting.`,
      };
    }
  }

  await db.transaction(async (tx) => {
    await tx.delete(reviewCriteria).where(and(eq(reviewCriteria.id, existing.id), eq(reviewCriteria.reviewId, review.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: existing.kind === "inclusion" ? "Inclusion criteria" : "Exclusion criteria",
        whatChanged: `Removed ${existing.code}: ${existing.description}`,
        rationale: changeRationale,
        changedById: ctx.user.id,
      });
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed ${existing.kind} criterion ${existing.code} from ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id);
  return { success: `Removed ${existing.code}` };
}

export async function lockProtocol(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  if (review.protocolLockedAt) return { message: "This protocol is already locked." };

  const result = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(literatureReviews)
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          isNull(literatureReviews.protocolLockedAt),
        ),
      );
    if (!current) return "This protocol is already locked.";
    const objectives = await tx
      .select()
      .from(reviewObjectives)
      .where(eq(reviewObjectives.reviewId, review.id))
      .orderBy(asc(reviewObjectives.position));
    const questions = await tx
      .select()
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id))
      .orderBy(asc(reviewQuestions.position));
    const criteria = await tx
      .select()
      .from(reviewCriteria)
      .where(eq(reviewCriteria.reviewId, review.id))
      .orderBy(asc(reviewCriteria.position));
    const [{ n: extractionFieldsCount }] = await tx
      .select({ n: count() })
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.reviewId, review.id), eq(reviewExtractionFields.tenantId, ctx.tenant.id)));
    const [{ n: searchesCount }] = await tx
      .select({ n: count() })
      .from(reviewSearches)
      .where(and(eq(reviewSearches.reviewId, review.id), eq(reviewSearches.tenantId, ctx.tenant.id)));
    const draftImports = await tx
      .select({ items: reviewProtocolImports.items, status: reviewProtocolImports.status })
      .from(reviewProtocolImports)
      .where(and(eq(reviewProtocolImports.reviewId, review.id), eq(reviewProtocolImports.tenantId, ctx.tenant.id)));
    const unverifiedCriticalImportCount = draftImports
      .filter((imp) => imp.status !== "applied")
      .reduce((sum, imp) => sum + summarizeProtocolImport(imp.items).criticalPending, 0);

    const rqCount = { n: questions.length };
    const icCount = { n: criteria.filter((c) => c.kind === "inclusion").length };
    const ecCount = { n: criteria.filter((c) => c.kind === "exclusion").length };

    const readiness = evaluateProtocolReadiness({
      topic: current.topic,
      objective: current.objective,
      objectivesCount: objectives.length,
      questions,
      inclusionCount: icCount.n,
      exclusionCount: ecCount.n,
      searchStrategyNotes: current.searchStrategyNotes,
      plannedDatabases: current.plannedDatabases,
      screeningMode: current.screeningMode,
      qualityPlan: current.qualityPlan,
      qualityJustification: current.qualityJustification,
      synthesisPlan: current.synthesisPlan,
      synthesisRationale: current.synthesisRationale,
      extractionFieldsCount,
      searchesCount,
      topicApprovedAt: current.topicApprovedAt,
      registryName: current.registryName,
      registryId: current.registryId,
      registryUrl: current.registryUrl,
      unverifiedCriticalImportCount,
    });
    const lockError = formatProtocolLockError(readiness);
    if (lockError) return lockError;

    const {
      title,
      topic,
      objective,
      frameworkType,
      frameworkData,
      screeningMode,
      extractionVerificationMode,
      extractionPlan,
      registryName,
      registryId,
      registryUrl,
      searchStrategyNotes,
      plannedDatabases,
      qualityPlan,
      qualityJustification,
      synthesisApproach,
      synthesisPlan,
      intendedContribution,
      contributionTypes,
    } = current;
    await tx
      .update(literatureReviews)
      .set({
        protocolLockedAt: new Date(),
        protocolLockedById: ctx.user.id,
        phase: "protocol_locked",
        protocolReadinessVersion: 2,
        protocolSnapshot: {
          title,
          topic,
          objective,
          frameworkType,
          frameworkData,
          screeningMode,
          extractionVerificationMode,
          extractionPlan,
          registryName,
          registryId,
          registryUrl,
          searchStrategyNotes,
          plannedDatabases,
          qualityPlan,
          qualityJustification,
          synthesisApproach,
          synthesisPlan,
          intendedContribution,
          contributionTypes,
          objectives,
          questions,
          criteria,
        },
      })
      .where(eq(literatureReviews.id, review.id));

    await tx.insert(reviewProtocolChanges).values({
      reviewId: review.id,
      section: "Protocol",
      whatChanged: `Protocol locked (${rqCount.n} RQ${rqCount.n === 1 ? "" : "s"}, ${icCount.n} IC${icCount.n === 1 ? "" : "s"})`,
      rationale: "Initial formal protocol lock before systematic searching and screening.",
      changedById: ctx.user.id,
    });

    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: [review.createdById],
        message: `${ctx.user.name} locked the formal protocol for "${review.title}"`,
        link: `${ctx.basePath}/reviews/${review.id}/protocol`,
        actorId: ctx.user.id,
        kind: "status",
      },
      tx,
    );

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `locked protocol for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  if (result) return { message: result };
  refreshReview(ctx.basePath, review.id);
  return { success: "Protocol locked — future edits require a logged rationale" };
}

export async function saveChecklistNote(fd: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await loadReview(fd);
  const note = String(fd.get("note") ?? "").trim();
  if (note.length > 1000) return { message: "Keep notes under 1,000 characters." };
  const rows = await db
    .update(reviewChecklists)
    .set({ note: note || null, updatedById: ctx.user.id, updatedAt: new Date() })
    .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.id, String(fd.get("itemId")))))
    .returning({ id: reviewChecklists.id });
  if (!rows.length) return { message: "Checklist item not found." };
  refreshReview(ctx.basePath, review.id);
  return { success: "Checklist note saved" };
}

// ---------------- SUPERVISOR WORKFLOW MODULE CONFIGURATION ----------------

export async function saveReviewFeatures(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;

  const chosen = new Set(formData.getAll("features").map((v) => String(v)));
  const next: ReviewEnabledFeatures = {};
  for (const key of REVIEW_FEATURE_KEYS) {
    next[key] = chosen.has(key);
  }

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({ enabledFeatures: next, updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    const enabledList = REVIEW_FEATURE_KEYS.filter((k) => next[k]);
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated workflow modules for review ${review.title} (${enabledList.length}/${REVIEW_FEATURE_KEYS.length} optional enabled)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id, review.groupId);
  return { success: "Workflow modules updated" };
}

export async function enableReviewFeature(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;

  const rawKey = String(formData.get("featureKey") ?? "");
  if (!(REVIEW_FEATURE_KEYS as readonly string[]).includes(rawKey)) {
    return { message: "Unknown workflow module" };
  }
  const key = rawKey as ReviewFeatureKey;
  const current = resolveReviewFeatures(review.enabledFeatures);
  const next: ReviewEnabledFeatures = { ...current, [key]: true };

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({ enabledFeatures: next, updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `enabled ${key} module for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReview(ctx.basePath, review.id, review.groupId);
  return { success: "Workflow module enabled" };
}

export async function acknowledgeProtocolAmendments(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) {
    return { message: "Protocol is not locked yet." };
  }
  const ordered = await db
    .select({
      id: reviewProtocolChanges.id,
      section: reviewProtocolChanges.section,
      whatChanged: reviewProtocolChanges.whatChanged,
      createdAt: reviewProtocolChanges.createdAt,
    })
    .from(reviewProtocolChanges)
    .where(eq(reviewProtocolChanges.reviewId, review.id));
  ordered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
  const latestAmendment = ordered.find((c) => !isInitialProtocolLockChange(c)) ?? null;
  if (!latestAmendment) {
    return { success: "No post-lock amendments to acknowledge" };
  }
  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        amendmentReviewedAt: new Date(),
        amendmentReviewedById: ctx.user.id,
        amendmentReviewedChangeId: latestAmendment.id,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `acknowledged protocol amendment review (${latestAmendment.section}) for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });
  refreshReview(ctx.basePath, review.id, review.groupId);
  return { success: "Amendment impact review acknowledged" };
}
