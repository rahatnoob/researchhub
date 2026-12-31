// =============================================================
// SCREENING & PRISMA 2020 ACTIONS (Phase 2)
// Handles solo & dual-blind voting, mandatory full-text exclusion
// reasons, manager conflict resolution, full-text retrieval status,
// and PRISMA 2020 checklist updates.
// =============================================================

"use server";

import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  CRITERION_CHECK_STATUSES,
  REVIEW_FULL_TEXT_STATUSES,
  REVIEW_SCREENING_STAGES,
  REVIEW_VOTE_CHOICES,
  SCREENING_ESCALATION_KINDS,
  literatureReviews,
  groupMembers,
  tenantMemberships,
  users,
  reviewChecklists,
  reviewConflictMessages,
  reviewCriteria,
  reviewQuestions,
  reviewScreeningEscalations,
  reviewScreeningVotes,
  reviewStudyCriterionChecks,
  reviewWorkspaceState,
  reviewStudies,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { prismaChecklistRows, evaluateDualBlindStage } from "@/lib/prisma";
import { requireReviewAccess } from "@/lib/review-access";
import { flagImpactedFindingsForStudy, reopenInsufficientAnswersForQuestions } from "@/lib/review-impact";
import { denyAccess } from "@/lib/security-log";

async function loadReview(formData: FormData, opts?: { requireManager?: boolean }) {
  return requireReviewAccess(formData, {
    requireManager: opts?.requireManager,
    actionLabel: opts?.requireManager ? "resolve screening conflict" : "screen review studies",
  });
}

function refreshScreening(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

// Validate exclusion criterion belongs to this review with kind="exclusion"
async function validateExclusionCriterion(reviewId: string, criterionId: string | null, stage: string) {
  if (!criterionId) return null;
  const [row] = await db
    .select({
      id: reviewCriteria.id,
      code: reviewCriteria.code,
      description: reviewCriteria.description,
      applicability: reviewCriteria.applicability,
    })
    .from(reviewCriteria)
    .where(
      and(eq(reviewCriteria.id, criterionId), eq(reviewCriteria.reviewId, reviewId), eq(reviewCriteria.kind, "exclusion")),
    );
  if (row?.applicability === (stage === "full_text" ? "Title and abstract" : "Full text")) return null;
  return row ?? null;
}

// Validate rqIds belong to this review
async function validateRqIds(reviewId: string, candidateIds: string[]): Promise<string[]> {
  if (candidateIds.length === 0) return [];
  const rows = await db
    .select({ id: reviewQuestions.id })
    .from(reviewQuestions)
    .where(eq(reviewQuestions.reviewId, reviewId));
  const allowed = new Set(rows.map((r) => r.id));
  return [...new Set(candidateIds.filter((id) => allowed.has(id)))];
}

// ---------------- CAST SCREENING VOTE ----------------

const VoteSchema = z.object({
  studyId: z.string().min(1).max(100),
  stage: z.enum(REVIEW_SCREENING_STAGES),
  vote: z.enum(REVIEW_VOTE_CHOICES),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500, "Keep the decision note under 500 characters."),
});

export async function castScreeningVote(_prev: FormState, formData: FormData): Promise<NonNullable<FormState> & { nextId?: string }> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const raw = {
    studyId: String(formData.get("studyId") ?? ""),
    stage: String(formData.get("stage") ?? "title_abstract"),
    vote: String(formData.get("vote") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  };
  const parsed = VoteSchema.safeParse(raw);
  if (!parsed.success) {
    const firstErr = Object.values(z.flattenError(parsed.error).fieldErrors).flat()[0];
    return { message: firstErr ?? "Choose a valid vote." };
  }
  const d = parsed.data;

  let criterion: { id: string; code: string; description: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(review.id, d.criterionId, d.stage);
    if (!criterion) return { message: "Selected exclusion criterion does not belong to this review." };
  }

  // Mandatory predefined exclusion criterion at full-text stage (no free-text bypass)
  if (d.stage === "full_text" && d.vote === "exclude" && !criterion) {
    return {
      message:
        "Full-text exclusion requires selecting a predefined exclusion criterion (EC). If no criterion applies, escalate this study to the protocol review queue.",
    };
  }
  const evidenceLocation =
    String(formData.get("evidenceLocation") ?? "")
      .trim()
      .slice(0, 200) || null;

  const submittedRqIds =
    d.stage === "full_text" && d.vote === "include"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : null;

  const candidates = formData.getAll("nextCandidate").map(String).slice(0, 100);
  const outcome = await db.transaction(async (tx): Promise<{ ok: true; msg: string; nextId?: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, d.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") {
      return { ok: false, err: "Exploratory studies cannot be formally screened. Promote it to the formal pool first." };
    }
    if (study.screeningStage !== d.stage || study.finalDecision !== "pending") {
      return { ok: false, err: "This study is no longer pending at that stage." };
    }
    if (d.stage === "full_text" && study.fullTextStatus === "not_retrieved") {
      return {
        ok: false,
        err: "This report is marked as not retrieved. Update its retrieval status before screening the full text.",
      };
    }

    // In dual-blind mode, once 2+ reviewers have voted at this stage, votes are frozen
    // so reviewers cannot unblindedly flip votes after seeing peer decisions (protecting IRR).
    if (review.screeningMode === "dual_blind") {
      const priorVotes = await tx
        .select({ reviewerId: reviewScreeningVotes.reviewerId, vote: reviewScreeningVotes.vote })
        .from(reviewScreeningVotes)
        .where(
          and(
            eq(reviewScreeningVotes.studyId, study.id),
            eq(reviewScreeningVotes.stage, d.stage),
            eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          ),
        );
      if (priorVotes.length >= 2) {
        return {
          ok: false,
          err: "Dual-blind votes are locked once two reviewers have voted. Resolve disagreements in the Conflicts tab.",
        };
      }
    }

    const [currentVote] = await tx.select({
      vote: reviewScreeningVotes.vote,
      criterionId: reviewScreeningVotes.criterionId,
      reason: reviewScreeningVotes.reason,
      evidenceLocation: reviewScreeningVotes.evidenceLocation,
    }).from(reviewScreeningVotes).where(and(
      eq(reviewScreeningVotes.studyId, study.id), eq(reviewScreeningVotes.stage, d.stage),
      eq(reviewScreeningVotes.reviewerId, ctx.user.id), eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
    ));
    if (formData.get("voteBase") !== JSON.stringify(currentVote ?? null)) {
      return { ok: false, err: "Your vote changed elsewhere. Reload to compare it with your private draft." };
    }
    const draftWhere = and(eq(reviewWorkspaceState.tenantId, ctx.tenant.id),
      eq(reviewWorkspaceState.userId, ctx.user.id), eq(reviewWorkspaceState.reviewId, review.id),
      eq(reviewWorkspaceState.key, `draft:vote:${d.stage}:${study.id}`));
    const [draft] = await tx.select().from(reviewWorkspaceState).where(draftWhere);
    if ((draft?.revision ?? null) !== formData.get("draftRevision")) {
      return { ok: false, err: "Your draft changed elsewhere. Reload before voting." };
    }
    if (draft) await tx.delete(reviewWorkspaceState).where(draftWhere);
    const validRqIds = submittedRqIds ?? study.rqIds;

    await tx
      .insert(reviewScreeningVotes)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId: study.id,
        stage: d.stage,
        reviewerId: ctx.user.id,
        vote: d.vote,
        criterionId: criterion?.id ?? null,
        reason: d.reason || null,
        evidenceLocation,
        decidedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [reviewScreeningVotes.studyId, reviewScreeningVotes.stage, reviewScreeningVotes.reviewerId],
        set: {
          vote: d.vote,
          criterionId: criterion?.id ?? null,
          reason: d.reason || null,
          evidenceLocation,
          decidedAt: new Date(),
        },
      });

    let msg = "Vote recorded";
    const pendingGuard = and(
      eq(reviewStudies.id, study.id),
      eq(reviewStudies.tenantId, ctx.tenant.id),
      eq(reviewStudies.finalDecision, "pending"),
      eq(reviewStudies.screeningStage, d.stage),
    );

    if (review.screeningMode === "single") {
      if (d.vote === "maybe") {
        msg = "Marked as Maybe (still pending)";
      } else if (d.stage === "title_abstract") {
        if (d.vote === "include") {
          await tx
            .update(reviewStudies)
            .set({
              screeningStage: "full_text",
              adjudicationRequestedAt: null,
              fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
              readingStatus: "full_text_needed",
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          msg = `${study.paperCode} advanced to full-text screening`;
        } else {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "excluded_ta",
              readingStatus: "excluded",
              exclusionCriterionId: criterion?.id ?? null,
              exclusionReason: d.reason || null,
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          msg = `${study.paperCode} excluded at title/abstract stage`;
        }
      } else {
        // full_text stage
        if (d.vote === "include") {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "included",
              fullTextStatus: "retrieved",
              readingStatus: "included",
              rqIds: validRqIds,
              exclusionCriterionId: null,
              exclusionReason: null,
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          if (validRqIds.length > 0) {
            await reopenInsufficientAnswersForQuestions(tx, {
              reviewId: review.id,
              questionIds: validRqIds,
              reason: `Study ${study.paperCode} was formally included and mapped to this research question`,
            });
          }
          msg = `${study.paperCode} included in review`;
        } else {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "excluded_ft",
              fullTextStatus: "retrieved",
              readingStatus: "excluded",
              exclusionCriterionId: criterion?.id ?? null,
              exclusionReason: d.reason || null,
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          msg = `${study.paperCode} excluded at full-text stage`;
        }
      }
    } else {
      // Dual-blind mode: inspect all votes at this stage in deterministic order
      const allVotes = await tx
        .select({
          reviewerId: reviewScreeningVotes.reviewerId,
          vote: reviewScreeningVotes.vote,
          criterionId: reviewScreeningVotes.criterionId,
          reason: reviewScreeningVotes.reason,
        })
        .from(reviewScreeningVotes)
        .where(
          and(
            eq(reviewScreeningVotes.studyId, study.id),
            eq(reviewScreeningVotes.stage, d.stage),
            eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          ),
        )
        .orderBy(asc(reviewScreeningVotes.decidedAt), asc(reviewScreeningVotes.reviewerId));
      const evalResult = evaluateDualBlindStage(allVotes);

      if (evalResult.status === "awaiting_second") {
        msg = "Vote saved (blinded until a second reviewer votes)";
      } else if (evalResult.status === "conflict") {
        msg = `Conflict recorded on ${study.paperCode} — awaiting supervisor resolution`;
      } else if (evalResult.status === "agreed_include") {
        if (d.stage === "title_abstract") {
          await tx
            .update(reviewStudies)
            .set({
              screeningStage: "full_text",
              adjudicationRequestedAt: null,
              fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
              readingStatus: "full_text_needed",
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          msg = `Consensus reached: ${study.paperCode} advanced to full-text`;
        } else {
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: "included",
              fullTextStatus: "retrieved",
              readingStatus: "included",
              rqIds: validRqIds,
              exclusionCriterionId: null,
              exclusionReason: null,
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          if (validRqIds.length > 0) {
            await reopenInsufficientAnswersForQuestions(tx, {
              reviewId: review.id,
              questionIds: validRqIds,
              reason: `Study ${study.paperCode} was formally included and mapped to this research question`,
            });
          }
          msg = `Consensus reached: ${study.paperCode} included`;
        }
      } else if (evalResult.status === "agreed_exclude") {
        // At full-text stage, if reviewers chose different ECs, route to Conflicts for PRISMA accuracy
        const distinctCriteria = new Set(allVotes.map((v) => v.criterionId || v.reason?.toLowerCase()));
        if (d.stage === "full_text" && distinctCriteria.size > 1) {
          msg = `Exclusion reason conflict on ${study.paperCode} (reviewers selected different ECs) — awaiting supervisor resolution`;
        } else {
          const primaryVote = allVotes.find((v) => v.criterionId) ?? allVotes.find((v) => v.reason) ?? allVotes[0];
          await tx
            .update(reviewStudies)
            .set({
              finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
              fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
              readingStatus: "excluded",
              exclusionCriterionId: primaryVote?.criterionId ?? null,
              exclusionReason: primaryVote?.reason ?? null,
              updatedAt: new Date(),
            })
            .where(pendingGuard);
          msg = `Consensus reached: ${study.paperCode} excluded`;
        }
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    // Never leak the actual vote choice into the group activity feed during dual-blind screening
    const activityAction =
      review.screeningMode === "dual_blind"
        ? `submitted a screening vote on ${study.paperCode} (${d.stage.replace("_", "/")})`
        : `voted ${d.vote} on ${study.paperCode} (${d.stage.replace("_", "/")})`;

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: activityAction,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    // Preserve the user's filter order, but only advance to a still eligible record.
    if (!candidates.length) return { ok: true, msg };
    const eligible = await tx.select({ id: reviewStudies.id }).from(reviewStudies).where(and(
      eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id),
      inArray(reviewStudies.id, candidates), eq(reviewStudies.pool, "formal"),
      eq(reviewStudies.screeningStage, d.stage), eq(reviewStudies.finalDecision, "pending"),
      d.stage === "full_text" ? ne(reviewStudies.fullTextStatus, "not_retrieved") : undefined,
    ));
    const cast = await tx.select({ id: reviewScreeningVotes.studyId, reviewer: reviewScreeningVotes.reviewerId })
      .from(reviewScreeningVotes).where(and(
        eq(reviewScreeningVotes.tenantId, ctx.tenant.id), eq(reviewScreeningVotes.reviewId, review.id),
        eq(reviewScreeningVotes.stage, d.stage), inArray(reviewScreeningVotes.studyId, candidates),
      ));
    const nextId = candidates.find(id => {
      const votes = cast.filter(v => v.id === id);
      return eligible.some(row => row.id === id) && !votes.some(v => v.reviewer === ctx.user.id)
        && (review.screeningMode !== "dual_blind" || votes.length < 2);
    });
    return { ok: true, msg, nextId };
  });

  if (!outcome.ok) return { message: outcome.err };

  refreshScreening(ctx.basePath, review.id);
  return { success: outcome.msg, nextId: outcome.nextId };
}

// ---------------- CONFLICT RESOLUTION (MANAGERS ONLY) ----------------

const ResolveSchema = z.object({
  studyId: z.string().min(1).max(100),
  resolution: z.enum(["advance_ft", "excluded_ta", "included", "excluded_ft", "background_only"]),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500, "Keep the resolution note under 500 characters."),
});

export async function resolveScreeningConflict(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const parsed = ResolveSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    resolution: String(formData.get("resolution") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) {
    const firstErr = Object.values(z.flattenError(parsed.error).fieldErrors).flat()[0];
    return { message: firstErr ?? "Choose a valid conflict resolution." };
  }
  const d = parsed.data;

  let criterion: { id: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(
      review.id,
      d.criterionId,
      d.resolution === "excluded_ft" ? "full_text" : "title_abstract",
    );
    if (!criterion) return { message: "Invalid exclusion criterion." };
  }
  if (d.resolution === "excluded_ft" && !criterion) {
    return {
      message:
        "Full-text exclusion requires selecting a predefined exclusion criterion (EC). Escalate or amend the protocol if no criterion applies.",
    };
  }

  const submittedRqIds =
    d.resolution === "included"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : null;

  const res = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, d.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") return { ok: false, err: "Only formal studies can be resolved here." };
    if (study.finalDecision !== "pending") return { ok: false, err: "This study already has a final decision." };

    const votes = await tx
      .select()
      .from(reviewScreeningVotes)
      .where(
        and(
          eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          eq(reviewScreeningVotes.reviewId, review.id),
          eq(reviewScreeningVotes.studyId, study.id),
          eq(reviewScreeningVotes.stage, study.screeningStage),
        ),
      );
    const state = evaluateDualBlindStage(votes).status;
    const disagreement =
      study.screeningStage === "full_text" &&
      state === "agreed_exclude" &&
      new Set(votes.map((v) => v.criterionId || v.reason?.toLowerCase())).size > 1;
    if (review.screeningMode !== "dual_blind" || (!disagreement && state !== "conflict"))
      return { ok: false, err: "There is no active conflict for this study." };
    const adjudicationOverride = formData.get("adjudicationOverride") === "1";
    if (!study.adjudicationRequestedAt && (!adjudicationOverride || d.reason.length < 5)) {
      return {
        ok: false,
        err: "Request adjudication from reviewers or check Manager override with a rationale (at least 5 characters) before adjudicating directly.",
      };
    }
    const validForStage =
      study.screeningStage === "title_abstract"
        ? ["advance_ft", "excluded_ta", "background_only"].includes(d.resolution)
        : ["included", "excluded_ft", "background_only"].includes(d.resolution);
    if (!validForStage) {
      return {
        ok: false,
        err: `Resolution "${d.resolution}" is not valid for the ${study.screeningStage.replace("_", "/")} stage.`,
      };
    }

    const validRqIds = submittedRqIds ?? study.rqIds;
    const pendingGuard = and(
      eq(reviewStudies.id, study.id),
      eq(reviewStudies.tenantId, ctx.tenant.id),
      eq(reviewStudies.finalDecision, "pending"),
    );

    if (d.resolution === "advance_ft") {
      await tx
        .update(reviewStudies)
        .set({
          screeningStage: "full_text",
          adjudicationRequestedAt: null,
          finalDecision: "pending",
          fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
          readingStatus: "full_text_needed",
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    } else if (d.resolution === "excluded_ta") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "excluded_ta",
          readingStatus: "excluded",
          exclusionCriterionId: criterion?.id ?? null,
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    } else if (d.resolution === "included") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "included",
          fullTextStatus: "retrieved",
          readingStatus: "included",
          rqIds: validRqIds,
          exclusionCriterionId: null,
          exclusionReason: null,
          updatedAt: new Date(),
        })
        .where(pendingGuard);
      if (validRqIds.length > 0) {
        await reopenInsufficientAnswersForQuestions(tx, {
          reviewId: review.id,
          questionIds: validRqIds,
          reason: `Study ${study.paperCode} was resolved as included and mapped to this research question`,
        });
      }
    } else if (d.resolution === "excluded_ft") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "excluded_ft",
          fullTextStatus: "retrieved",
          readingStatus: "excluded",
          exclusionCriterionId: criterion?.id ?? null,
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    } else {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "background_only",
          readingStatus: "background_only",
          exclusionReason: d.reason || null,
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await tx
      .update(reviewStudies)
      .set({
        resolvedById: ctx.user.id,
        resolvedAt: new Date(),
        resolutionNote: d.reason || null,
        resolutionMethod: "adjudication",
      })
      .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.reviewId, review.id)));
    const rationaleSuffix = d.reason ? ` — ${d.reason.slice(0, 120)}` : "";
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `resolved screening conflict on ${study.paperCode} → ${d.resolution.replace(/_/g, " ")}${rationaleSuffix}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return { ok: true, paperCode: study.paperCode };
  });

  if (!res.ok) return { message: res.err };

  refreshScreening(ctx.basePath, review.id);
  return { success: `Conflict resolved for ${res.paperCode}` };
}

// ---------------- FULL-TEXT STATUS & BACKGROUND ONLY ----------------

export async function updateFullTextStatus(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };
  const studyId = String(formData.get("studyId") ?? "");
  const statusParsed = z.enum(REVIEW_FULL_TEXT_STATUSES).safeParse(String(formData.get("fullTextStatus") ?? ""));
  if (!statusParsed.success) return { message: "Choose a valid full-text status." };

  const markBackground = formData.get("markBackground") === "1";
  if (markBackground && review.screeningMode === "dual_blind" && !access.canManage) {
    return denyAccess(ctx.user, "mark study background-only directly in dual-blind review", ctx.tenant.id);
  }

  const res = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
        screeningStage: reviewStudies.screeningStage,
      })
      .from(reviewStudies)
      .where(
        and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") return { ok: false, err: "Only formal studies can update full-text retrieval status." };
    if (study.finalDecision !== "pending") return { ok: false, err: "This study already has a final screening decision." };

    const retrievalNote =
      String(formData.get("retrievalNote") ?? "")
        .trim()
        .slice(0, 500) || null;
    await tx
      .update(reviewStudies)
      .set({
        fullTextStatus: statusParsed.data,
        ...(formData.has("retrievalNote") && { retrievalNote }),
        ...(markBackground && { finalDecision: "background_only" as const, readingStatus: "background_only" as const }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.finalDecision, "pending"),
        ),
      );
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: markBackground
          ? `marked ${study.paperCode} as background only`
          : `set full-text status for ${study.paperCode} to ${statusParsed.data.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true, paperCode: study.paperCode };
  });

  if (!res.ok) return { message: res.err };

  refreshScreening(ctx.basePath, review.id);
  return { success: markBackground ? "Moved to background only" : "Full-text status updated" };
}

// ---------------- PRISMA 2020 CHECKLIST ----------------

export async function updatePrismaChecklistItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const key = String(formData.get("itemId") ?? "");
  const template = prismaChecklistRows(review.id).find((row) => row.itemKey === key);
  if (!template) return { message: "Unknown PRISMA item." };
  await db.insert(reviewChecklists).values(template).onConflictDoNothing();
  const mode = String(formData.get("mode") ?? "toggle");
  const note = String(formData.get("note") ?? "")
    .trim()
    .slice(0, 300);

  const [item] = await db
    .select()
    .from(reviewChecklists)
    .where(
      and(
        eq(reviewChecklists.itemKey, key),
        eq(reviewChecklists.reviewId, review.id),
        eq(reviewChecklists.kind, "prisma_2020"),
      ),
    );
  if (!item) return { message: "PRISMA checklist item not found." };

  if (mode === "note") {
    await db
      .update(reviewChecklists)
      .set({ note: note || null, updatedById: ctx.user.id, updatedAt: new Date() })
      .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));
    refreshScreening(ctx.basePath, review.id);
    return { success: "Location note saved" };
  }

  const nextDone = !item.done;
  await db
    .update(reviewChecklists)
    .set({ done: nextDone, updatedById: ctx.user.id, updatedAt: new Date() })
    .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));

  refreshScreening(ctx.basePath, review.id);
  return { success: nextDone ? "PRISMA item checked" : "PRISMA item unchecked" };
}

// ---------------- UNDO / RE-OPEN SCREENING DECISION ----------------

const ReopenSchema = z.object({
  studyId: z.string().min(1).max(100),
  targetStage: z.enum(REVIEW_SCREENING_STAGES),
  reason: z.string().trim().max(300),
});

export async function reopenStudyScreening(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };
  if (review.screeningMode === "dual_blind" && !access.canManage) {
    return denyAccess(ctx.user, "re-open screening decision in dual-blind review", ctx.tenant.id);
  }

  const parsed = ReopenSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    targetStage: String(formData.get("targetStage") ?? "title_abstract"),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) return { message: "Invalid re-open request." };
  const d = parsed.data;

  const res = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [study] = await tx
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        screeningStage: reviewStudies.screeningStage,
        finalDecision: reviewStudies.finalDecision,
        fullTextStatus: reviewStudies.fullTextStatus,
        pdfFileName: reviewStudies.pdfFileName,
      })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, d.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study) return { ok: false, err: "Study not found." };
    if (study.pool !== "formal") return { ok: false, err: "Only formal studies can be re-opened here." };

    const stagesToClear: ("title_abstract" | "full_text")[] =
      d.targetStage === "title_abstract" ? ["title_abstract", "full_text"] : ["full_text"];

    await tx
      .delete(reviewScreeningVotes)
      .where(
        and(
          eq(reviewScreeningVotes.studyId, study.id),
          eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          inArray(reviewScreeningVotes.stage, stagesToClear),
        ),
      );

    await tx
      .update(reviewStudies)
      .set({
        screeningStage: d.targetStage,
        screeningRound: sql`${reviewStudies.screeningRound} + 1`,
        finalDecision: "pending",
        readingStatus: d.targetStage === "full_text" ? "full_text_needed" : "not_screened",
        fullTextStatus: d.targetStage === "full_text" ? (study.pdfFileName ? "retrieved" : "sought") : "unknown",
        exclusionCriterionId: null,
        exclusionReason: null,
        adjudicationRequestedAt: null,
        resolvedById: null,
        resolvedAt: null,
        resolutionNote: null,
        resolutionMethod: null,
        updatedAt: new Date(),
      })
      .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));

    if (study.finalDecision === "included") {
      await flagImpactedFindingsForStudy(tx, {
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId: study.id,
        reason: `${study.paperCode} screening eligibility re-opened from included to ${d.targetStage.replace("_", "/")}`,
      });
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    const suffix = d.reason ? ` — ${d.reason.slice(0, 120)}` : "";
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `re-opened ${study.paperCode} to ${d.targetStage.replace("_", "/")} screening${suffix}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return { ok: true, paperCode: study.paperCode };
  });

  if (!res.ok) return { message: res.err };
  refreshScreening(ctx.basePath, review.id);
  return {
    success: `Re-opened ${res.paperCode} to ${d.targetStage === "full_text" ? "full-text" : "title & abstract"} screening`,
  };
}

// ---------------- BULK SCREENING ACTIONS ----------------

const BulkScreenSchema = z.object({
  stage: z.enum(REVIEW_SCREENING_STAGES),
  bulkAction: z.enum(["vote_include", "vote_exclude", "vote_maybe", "ft_sought", "ft_retrieved", "ft_not_retrieved"]),
  criterionId: z.string().max(100),
  reason: z.string().trim().max(500),
});

export async function bulkScreenStudies(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const studyIds = [
    ...new Set(
      formData
        .getAll("studyIds")
        .map((v) => String(v).slice(0, 100))
        .filter(Boolean),
    ),
  ];
  if (studyIds.length === 0) return { message: "Select at least one study first." };
  if (studyIds.length > 100) return { message: "Bulk screening supports up to 100 studies at a time." };

  const parsed = BulkScreenSchema.safeParse({
    stage: String(formData.get("stage") ?? "title_abstract"),
    bulkAction: String(formData.get("bulkAction") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) return { message: "Choose a valid bulk screening action." };
  const d = parsed.data;

  if (d.bulkAction.startsWith("ft_") && d.stage !== "full_text") {
    return { message: "Full-text retrieval status updates only apply on the Full-text queue." };
  }

  let criterion: { id: string; code: string; description: string } | null = null;
  if (d.criterionId) {
    criterion = await validateExclusionCriterion(review.id, d.criterionId, d.stage);
    if (!criterion) return { message: "Selected exclusion criterion does not belong to this review." };
  }
  if (d.stage === "full_text" && d.bulkAction === "vote_exclude" && !criterion) {
    return {
      message:
        "Full-text bulk exclusion requires selecting a predefined exclusion criterion (EC). If no criterion applies, escalate the study for protocol review.",
    };
  }

  const summary = await db.transaction(async (tx) => {
    const studies = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "pending"),
          eq(reviewStudies.screeningStage, d.stage),
          inArray(reviewStudies.id, studyIds),
        ),
      );

    let processed = 0;
    let skipped = studyIds.length - studies.length;
    let conflicts = 0;

    if (d.bulkAction.startsWith("ft_")) {
      const nextStatus =
        d.bulkAction === "ft_retrieved"
          ? ("retrieved" as const)
          : d.bulkAction === "ft_not_retrieved"
            ? ("not_retrieved" as const)
            : ("sought" as const);
      for (const study of studies) {
        await tx
          .update(reviewStudies)
          .set({ fullTextStatus: nextStatus, updatedAt: new Date() })
          .where(
            and(
              eq(reviewStudies.id, study.id),
              eq(reviewStudies.tenantId, ctx.tenant.id),
              eq(reviewStudies.finalDecision, "pending"),
            ),
          );
        processed += 1;
      }
    } else {
      const voteChoice =
        d.bulkAction === "vote_include"
          ? ("include" as const)
          : d.bulkAction === "vote_exclude"
            ? ("exclude" as const)
            : ("maybe" as const);

      for (const study of studies) {
        if (d.stage === "full_text" && study.fullTextStatus === "not_retrieved") {
          skipped += 1;
          continue;
        }
        if (review.screeningMode === "dual_blind") {
          const prior = await tx
            .select({ id: reviewScreeningVotes.id })
            .from(reviewScreeningVotes)
            .where(
              and(
                eq(reviewScreeningVotes.studyId, study.id),
                eq(reviewScreeningVotes.stage, d.stage),
                eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
              ),
            );
          if (prior.length >= 2) {
            skipped += 1;
            continue;
          }
        }

        await tx
          .insert(reviewScreeningVotes)
          .values({
            tenantId: ctx.tenant.id,
            reviewId: review.id,
            studyId: study.id,
            stage: d.stage,
            reviewerId: ctx.user.id,
            vote: voteChoice,
            criterionId: criterion?.id ?? null,
            reason: d.reason || null,
            decidedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [reviewScreeningVotes.studyId, reviewScreeningVotes.stage, reviewScreeningVotes.reviewerId],
            set: {
              vote: voteChoice,
              criterionId: criterion?.id ?? null,
              reason: d.reason || null,
              decidedAt: new Date(),
            },
          });

        const pendingGuard = and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.finalDecision, "pending"),
          eq(reviewStudies.screeningStage, d.stage),
        );

        if (review.screeningMode === "single") {
          if (voteChoice === "include") {
            if (d.stage === "title_abstract") {
              await tx
                .update(reviewStudies)
                .set({
                  screeningStage: "full_text",
                  fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
                  readingStatus: "full_text_needed",
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            } else {
              await tx
                .update(reviewStudies)
                .set({
                  finalDecision: "included",
                  fullTextStatus: "retrieved",
                  readingStatus: "included",
                  exclusionCriterionId: null,
                  exclusionReason: null,
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            }
          } else if (voteChoice === "exclude") {
            await tx
              .update(reviewStudies)
              .set({
                finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
                fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
                readingStatus: "excluded",
                exclusionCriterionId: criterion?.id ?? null,
                exclusionReason: d.reason || null,
                updatedAt: new Date(),
              })
              .where(pendingGuard);
          }
        } else {
          const allVotes = await tx
            .select({
              reviewerId: reviewScreeningVotes.reviewerId,
              vote: reviewScreeningVotes.vote,
              criterionId: reviewScreeningVotes.criterionId,
              reason: reviewScreeningVotes.reason,
            })
            .from(reviewScreeningVotes)
            .where(
              and(
                eq(reviewScreeningVotes.studyId, study.id),
                eq(reviewScreeningVotes.stage, d.stage),
                eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
              ),
            )
            .orderBy(asc(reviewScreeningVotes.decidedAt), asc(reviewScreeningVotes.reviewerId));
          const evalResult = evaluateDualBlindStage(allVotes);
          if (evalResult.status === "conflict") {
            conflicts += 1;
          } else if (evalResult.status === "agreed_include") {
            if (d.stage === "title_abstract") {
              await tx
                .update(reviewStudies)
                .set({
                  screeningStage: "full_text",
                  fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
                  readingStatus: "full_text_needed",
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            } else {
              await tx
                .update(reviewStudies)
                .set({
                  finalDecision: "included",
                  fullTextStatus: "retrieved",
                  readingStatus: "included",
                  exclusionCriterionId: null,
                  exclusionReason: null,
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            }
          } else if (evalResult.status === "agreed_exclude") {
            const distinctCriteria = new Set(allVotes.map((v) => v.criterionId || v.reason?.toLowerCase()));
            if (d.stage === "full_text" && distinctCriteria.size > 1) {
              conflicts += 1;
            } else {
              const primaryVote = allVotes.find((v) => v.criterionId) ?? allVotes.find((v) => v.reason) ?? allVotes[0];
              await tx
                .update(reviewStudies)
                .set({
                  finalDecision: d.stage === "title_abstract" ? "excluded_ta" : "excluded_ft",
                  fullTextStatus: d.stage === "full_text" ? "retrieved" : study.fullTextStatus,
                  readingStatus: "excluded",
                  exclusionCriterionId: primaryVote?.criterionId ?? null,
                  exclusionReason: primaryVote?.reason ?? null,
                  updatedAt: new Date(),
                })
                .where(pendingGuard);
            }
          }
        }
        processed += 1;
      }
    }

    if (processed > 0) {
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

      const actDesc = d.bulkAction.startsWith("ft_")
        ? `updated full-text status for ${processed} studies`
        : review.screeningMode === "dual_blind"
          ? `submitted bulk screening votes on ${processed} studies (${d.stage.replace("_", "/")})`
          : `bulk-screened ${processed} studies as ${d.bulkAction.replace("vote_", "")} (${d.stage.replace("_", "/")})`;

      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: actDesc,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
    }

    return { processed, skipped, conflicts };
  });

  if (summary.processed === 0) {
    return { message: "No eligible pending studies were updated." };
  }

  refreshScreening(ctx.basePath, review.id);
  const parts = [`Updated ${summary.processed} stud${summary.processed === 1 ? "y" : "ies"}`];
  if (summary.conflicts > 0) parts.push(`${summary.conflicts} conflict${summary.conflicts === 1 ? "" : "s"} flagged`);
  if (summary.skipped > 0) parts.push(`${summary.skipped} skipped`);
  return { success: `${parts.join(" · ")}.` };
}

export async function assignScreening(fd: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(fd, { requireManager: true });
  const reviewerId = String(fd.get("reviewerId") ?? "") || null;
  const studyId = String(fd.get("studyId") ?? "");
  if (reviewerId) {
    const [person] = await db
      .select({ id: users.id })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .innerJoin(
        tenantMemberships,
        and(eq(tenantMemberships.userId, users.id), eq(tenantMemberships.tenantId, ctx.tenant.id)),
      )
      .where(
        and(
          eq(users.id, reviewerId),
          eq(groupMembers.groupId, review.groupId),
          eq(users.disabled, false),
          eq(tenantMemberships.disabled, false),
        ),
      );
    if (!person) return { message: "Choose an active member of this group." };
  }
  const updated = await db
    .update(reviewStudies)
    .set({ assignedReviewerId: reviewerId })
    .where(
      and(
        eq(reviewStudies.tenantId, ctx.tenant.id),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.id, studyId),
        eq(reviewStudies.pool, "formal"),
        eq(reviewStudies.finalDecision, "pending"),
      ),
    )
    .returning({ code: reviewStudies.paperCode });
  if (!updated.length) return { message: "Select a pending study." };
  refreshScreening(ctx.basePath, review.id);
  return { success: "Assignment updated" };
}

// ---------------- PERSONAL PRIVATE SCREENING NOTES ----------------

export async function savePersonalScreeningNote(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();
  const note = String(formData.get("note") ?? "").slice(0, 4000);

  if (!/^[\w-]{1,100}$/.test(studyId)) return { message: "Invalid study." };
  const [study] = await db
    .select({ id: reviewStudies.id })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };

  const key = `screen_note:${study.id}`;
  const serialized = JSON.stringify({ note, updatedAt: new Date().toISOString() });
  await db
    .insert(reviewWorkspaceState)
    .values({
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      reviewId: review.id,
      key,
      value: serialized,
      revision: crypto.randomUUID(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        reviewWorkspaceState.tenantId,
        reviewWorkspaceState.userId,
        reviewWorkspaceState.reviewId,
        reviewWorkspaceState.key,
      ],
      set: {
        value: serialized,
        revision: crypto.randomUUID(),
        updatedAt: new Date(),
      },
    });

  return { success: "Personal note saved privately" };
}

// ---------------- PER-CRITERION ELIGIBILITY CHECKS ----------------

const CriterionCheckSchema = z.object({
  studyId: z.string().min(1).max(100),
  criterionId: z.string().min(1).max(100),
  status: z.enum(CRITERION_CHECK_STATUSES),
  evidenceLocation: z.string().trim().max(200),
  note: z.string().trim().max(500),
});

export async function saveCriterionCheck(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const parsed = CriterionCheckSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    status: String(formData.get("status") ?? ""),
    evidenceLocation: String(formData.get("evidenceLocation") ?? ""),
    note: String(formData.get("note") ?? ""),
  });
  if (!parsed.success) return { message: "Choose a valid criterion assessment." };
  const d = parsed.data;

  const [[study], [crit]] = await Promise.all([
    db
      .select({ id: reviewStudies.id, pool: reviewStudies.pool })
      .from(reviewStudies)
      .where(
        and(eq(reviewStudies.id, d.studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
      ),
    db
      .select({ id: reviewCriteria.id })
      .from(reviewCriteria)
      .where(and(eq(reviewCriteria.id, d.criterionId), eq(reviewCriteria.reviewId, review.id))),
  ]);
  if (!study || study.pool !== "formal") return { message: "Formal study not found." };
  if (!crit) return { message: "Eligibility criterion not found." };

  await db
    .insert(reviewStudyCriterionChecks)
    .values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      reviewerId: ctx.user.id,
      criterionId: crit.id,
      status: d.status,
      evidenceLocation: d.evidenceLocation || null,
      note: d.note || null,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        reviewStudyCriterionChecks.studyId,
        reviewStudyCriterionChecks.reviewerId,
        reviewStudyCriterionChecks.criterionId,
      ],
      set: {
        status: d.status,
        evidenceLocation: d.evidenceLocation || null,
        note: d.note || null,
        updatedAt: new Date(),
      },
    });

  refreshScreening(ctx.basePath, review.id);
  return { success: "Criterion assessment saved" };
}

// ---------------- PROTOCOL / RETRIEVAL ESCALATIONS (SINGLE OR DUAL-BLIND) ----------------

const EscalationSchema = z.object({
  studyId: z.string().min(1).max(100),
  stage: z.enum(REVIEW_SCREENING_STAGES),
  kind: z.enum(SCREENING_ESCALATION_KINDS),
  summary: z.string().trim().min(3, "Describe the issue briefly (at least 3 characters).").max(1000),
  evidenceLocation: z.string().trim().max(200),
});

export async function createScreeningEscalation(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };

  const parsed = EscalationSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    stage: String(formData.get("stage") ?? "full_text"),
    kind: String(formData.get("kind") ?? "protocol_escalation"),
    summary: String(formData.get("summary") ?? ""),
    evidenceLocation: String(formData.get("evidenceLocation") ?? ""),
  });
  if (!parsed.success) {
    const firstErr = Object.values(z.flattenError(parsed.error).fieldErrors).flat()[0];
    return { message: firstErr ?? "Provide escalation details." };
  }
  const d = parsed.data;

  const [study] = await db
    .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode, pool: reviewStudies.pool })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, d.studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study || study.pool !== "formal") return { message: "Formal study not found." };

  await db.transaction(async (tx) => {
    await tx.insert(reviewScreeningEscalations).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      stage: d.stage,
      kind: d.kind,
      status: "open",
      summary: d.summary,
      evidenceLocation: d.evidenceLocation || null,
      createdById: ctx.user.id,
    });
    // Never leak blinded votes in activity log; keep study pending.
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `flagged ${d.kind.replace(/_/g, " ")} on ${study.paperCode}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: `Escalated ${study.paperCode} for review (study stays pending).` };
}

export async function resolveScreeningEscalation(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData, { requireManager: true });
  const { review } = access;
  const escalationId = String(formData.get("escalationId") ?? "");
  const resolutionNote = String(formData.get("resolutionNote") ?? "")
    .trim()
    .slice(0, 1000);
  if (!resolutionNote) return { message: "Document how this escalation was resolved or clarified." };

  const [esc] = await db
    .select({ id: reviewScreeningEscalations.id, studyId: reviewScreeningEscalations.studyId })
    .from(reviewScreeningEscalations)
    .where(
      and(
        eq(reviewScreeningEscalations.id, escalationId),
        eq(reviewScreeningEscalations.reviewId, review.id),
        eq(reviewScreeningEscalations.tenantId, ctx.tenant.id),
        eq(reviewScreeningEscalations.status, "open"),
      ),
    );
  if (!esc) return { message: "Open escalation not found." };

  await db.transaction(async (tx) => {
    await tx
      .update(reviewScreeningEscalations)
      .set({
        status: "resolved",
        resolvedById: ctx.user.id,
        resolutionNote,
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(reviewScreeningEscalations.id, esc.id));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `resolved screening escalation — ${resolutionNote.slice(0, 100)}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: "Escalation resolved." };
}

// ---------------- CONFLICT DISCUSSION, CONSENSUS & ADJUDICATION ----------------

async function verifyCanDiscussConflict(
  ctx: { tenant: { id: string }; user: { id: string } },
  access: { canManage: boolean; review: { id: string; screeningMode: string } },
  studyId: string,
  stage: "title_abstract" | "full_text",
) {
  if (access.canManage) return true;
  const votes = await db
    .select({ reviewerId: reviewScreeningVotes.reviewerId, vote: reviewScreeningVotes.vote })
    .from(reviewScreeningVotes)
    .where(
      and(
        eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
        eq(reviewScreeningVotes.reviewId, access.review.id),
        eq(reviewScreeningVotes.studyId, studyId),
        eq(reviewScreeningVotes.stage, stage),
      ),
    );
  const votedByMe = votes.some((v) => v.reviewerId === ctx.user.id);
  if (access.review.screeningMode === "dual_blind") {
    return votedByMe && votes.length >= 2;
  }
  return true;
}

export async function postConflictMessage(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");
  const stageParsed = z.enum(REVIEW_SCREENING_STAGES).safeParse(String(formData.get("stage") ?? ""));
  const body = String(formData.get("body") ?? "")
    .trim()
    .slice(0, 1000);
  if (!stageParsed.success || !body) return { message: "Write a discussion comment first." };

  const [study] = await db
    .select({ id: reviewStudies.id, screeningRound: reviewStudies.screeningRound })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };

  const allowed = await verifyCanDiscussConflict(ctx, access, study.id, stageParsed.data);
  if (!allowed) return denyAccess(ctx.user, "post to blinded screening conflict before both votes", ctx.tenant.id);

  await db.insert(reviewConflictMessages).values({
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    studyId: study.id,
    stage: stageParsed.data,
    screeningRound: study.screeningRound,
    authorId: ctx.user.id,
    kind: "comment",
    body,
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: "Comment posted" };
}

export async function proposeConflictConsensus(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };
  const parsed = ResolveSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    resolution: String(formData.get("resolution") ?? ""),
    criterionId: String(formData.get("criterionId") ?? ""),
    reason: String(formData.get("reason") ?? ""),
  });
  if (!parsed.success) return { message: "Choose a valid consensus proposal." };
  const d = parsed.data;
  if (!d.reason) return { message: "Explain the rationale for your consensus proposal." };

  const [study] = await db
    .select({
      id: reviewStudies.id,
      screeningStage: reviewStudies.screeningStage,
      screeningRound: reviewStudies.screeningRound,
      finalDecision: reviewStudies.finalDecision,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, d.studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study || study.finalDecision !== "pending") return { message: "Pending study not found." };

  const allowed = await verifyCanDiscussConflict(ctx, access, study.id, study.screeningStage);
  if (!allowed) return denyAccess(ctx.user, "propose consensus before both independent votes", ctx.tenant.id);

  if (d.resolution === "excluded_ft") {
    const criterion = await validateExclusionCriterion(review.id, d.criterionId || null, "full_text");
    if (!criterion) {
      return {
        message: "Full-text exclusion requires selecting a predefined exclusion criterion (EC).",
      };
    }
  }

  const proposedRqIds =
    d.resolution === "included"
      ? await validateRqIds(
          review.id,
          formData.getAll("rqIds").map((v) => String(v).slice(0, 100)),
        )
      : [];

  await db.insert(reviewConflictMessages).values({
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    studyId: study.id,
    stage: study.screeningStage,
    screeningRound: study.screeningRound,
    authorId: ctx.user.id,
    kind: "consensus_proposal",
    body: d.reason,
    proposedResolution: d.resolution,
    proposedCriterionId: d.criterionId || null,
    proposedRqIds,
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: "Consensus proposal recorded — awaiting confirmation from another reviewer." };
}

export async function confirmConflictConsensus(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!review.protocolLockedAt) return { message: "Lock the protocol before formal screening." };
  const messageId = String(formData.get("messageId") ?? "");

  const outcome = await db.transaction(async (tx): Promise<{ ok: true; paperCode: string } | { ok: false; err: string }> => {
    const [proposal] = await tx
      .select()
      .from(reviewConflictMessages)
      .where(
        and(
          eq(reviewConflictMessages.id, messageId),
          eq(reviewConflictMessages.reviewId, review.id),
          eq(reviewConflictMessages.tenantId, ctx.tenant.id),
          eq(reviewConflictMessages.kind, "consensus_proposal"),
        ),
      );
    if (!proposal || !proposal.proposedResolution) return { ok: false, err: "Consensus proposal not found." };
    if (proposal.authorId === ctx.user.id) {
      return { ok: false, err: "Another reviewer must confirm your consensus proposal." };
    }

    const [study] = await tx
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.id, proposal.studyId),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
        ),
      );
    if (!study || study.pool !== "formal" || study.finalDecision !== "pending") {
      return { ok: false, err: "This study is no longer pending." };
    }
    if (proposal.stage !== study.screeningStage || proposal.screeningRound !== study.screeningRound) {
      return {
        ok: false,
        err: `This consensus proposal belongs to an earlier screening round (round ${proposal.screeningRound}). Submit a new proposal for round ${study.screeningRound}.`,
      };
    }

    const votes = await tx
      .select()
      .from(reviewScreeningVotes)
      .where(
        and(
          eq(reviewScreeningVotes.tenantId, ctx.tenant.id),
          eq(reviewScreeningVotes.reviewId, review.id),
          eq(reviewScreeningVotes.studyId, study.id),
          eq(reviewScreeningVotes.stage, study.screeningStage),
        ),
      );
    const voterIds = new Set(votes.map((v) => v.reviewerId));
    if (!access.canManage && (!voterIds.has(ctx.user.id) || votes.length < 2)) {
      return { ok: false, err: "Only voting reviewers or managers can confirm consensus." };
    }

    const state = evaluateDualBlindStage(votes).status;
    const reasonDisagreement =
      study.screeningStage === "full_text" &&
      state === "agreed_exclude" &&
      new Set(votes.map((v) => v.criterionId || v.reason?.toLowerCase())).size > 1;
    if (review.screeningMode !== "dual_blind" || (!reasonDisagreement && state !== "conflict")) {
      return { ok: false, err: "There is no active conflict for this study." };
    }

    const resolution = proposal.proposedResolution;
    const critId = proposal.proposedCriterionId;
    if (resolution === "excluded_ft") {
      const criterion = await validateExclusionCriterion(review.id, critId, "full_text");
      if (!criterion) return { ok: false, err: "Full-text exclusion requires a predefined exclusion criterion (EC)." };
    }

    const pendingGuard = and(
      eq(reviewStudies.id, study.id),
      eq(reviewStudies.tenantId, ctx.tenant.id),
      eq(reviewStudies.finalDecision, "pending"),
    );

    if (resolution === "advance_ft") {
      await tx
        .update(reviewStudies)
        .set({
          screeningStage: "full_text",
          adjudicationRequestedAt: null,
          fullTextStatus: study.fullTextStatus === "unknown" ? "sought" : study.fullTextStatus,
          readingStatus: "full_text_needed",
          resolvedById: ctx.user.id,
          resolvedAt: new Date(),
          resolutionNote: proposal.body,
          resolutionMethod: "consensus",
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    } else if (resolution === "excluded_ta") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "excluded_ta",
          readingStatus: "excluded",
          exclusionCriterionId: critId ?? null,
          exclusionReason: proposal.body,
          resolvedById: ctx.user.id,
          resolvedAt: new Date(),
          resolutionNote: proposal.body,
          resolutionMethod: "consensus",
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    } else if (resolution === "included") {
      const resolvedRqIds = proposal.proposedRqIds.length ? proposal.proposedRqIds : study.rqIds;
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "included",
          fullTextStatus: "retrieved",
          readingStatus: "included",
          rqIds: resolvedRqIds,
          exclusionCriterionId: null,
          exclusionReason: null,
          resolvedById: ctx.user.id,
          resolvedAt: new Date(),
          resolutionNote: proposal.body,
          resolutionMethod: "consensus",
          updatedAt: new Date(),
        })
        .where(pendingGuard);
      if (resolvedRqIds.length > 0) {
        await reopenInsufficientAnswersForQuestions(tx, {
          reviewId: review.id,
          questionIds: resolvedRqIds,
          reason: `Study ${study.paperCode} was included by consensus and mapped to this research question`,
        });
      }
    } else if (resolution === "excluded_ft") {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "excluded_ft",
          fullTextStatus: "retrieved",
          readingStatus: "excluded",
          exclusionCriterionId: critId ?? null,
          exclusionReason: proposal.body,
          resolvedById: ctx.user.id,
          resolvedAt: new Date(),
          resolutionNote: proposal.body,
          resolutionMethod: "consensus",
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    } else {
      await tx
        .update(reviewStudies)
        .set({
          finalDecision: "background_only",
          readingStatus: "background_only",
          exclusionReason: proposal.body,
          resolvedById: ctx.user.id,
          resolvedAt: new Date(),
          resolutionNote: proposal.body,
          resolutionMethod: "consensus",
          updatedAt: new Date(),
        })
        .where(pendingGuard);
    }

    await tx.insert(reviewConflictMessages).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      stage: study.screeningStage,
      screeningRound: study.screeningRound,
      authorId: ctx.user.id,
      kind: "consensus_confirm",
      body: `Confirmed consensus: ${resolution.replace(/_/g, " ")}`,
      proposedResolution: resolution,
      proposedCriterionId: critId ?? null,
    });

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `confirmed screening consensus on ${study.paperCode} → ${resolution.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true, paperCode: study.paperCode };
  });

  if (!outcome.ok) return { message: outcome.err };
  refreshScreening(ctx.basePath, review.id);
  return { success: `Consensus recorded for ${outcome.paperCode} (original votes preserved).` };
}

export async function requestAdjudication(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");
  const note = String(formData.get("note") ?? "")
    .trim()
    .slice(0, 500);

  const [study] = await db
    .select({
      id: reviewStudies.id,
      paperCode: reviewStudies.paperCode,
      screeningStage: reviewStudies.screeningStage,
      screeningRound: reviewStudies.screeningRound,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)),
    );
  if (!study) return { message: "Study not found." };

  const allowed = await verifyCanDiscussConflict(ctx, access, study.id, study.screeningStage);
  if (!allowed) return denyAccess(ctx.user, "request adjudication on blinded study", ctx.tenant.id);

  await db.transaction(async (tx) => {
    await tx
      .update(reviewStudies)
      .set({ adjudicationRequestedAt: new Date(), updatedAt: new Date() })
      .where(eq(reviewStudies.id, study.id));
    await tx.insert(reviewConflictMessages).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      stage: study.screeningStage,
      screeningRound: study.screeningRound,
      authorId: ctx.user.id,
      kind: "adjudication_request",
      body: note || "Escalated unresolved conflict to adjudicator.",
    });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `escalated conflict on ${study.paperCode} to adjudicator`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshScreening(ctx.basePath, review.id);
  return { success: `Escalated ${study.paperCode} to adjudicator.` };
}
