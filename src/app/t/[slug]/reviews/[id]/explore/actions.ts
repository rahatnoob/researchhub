"use server";

import { revalidatePath } from "next/cache";
import { refreshReviewLayout } from "@/lib/review-revalidate";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  OVERLAP_DECISIONS,
  STUDY_RELEVANCE_LEVELS,
  literatureReviews,
  reviewChecklists,
  reviewDirectionExistingReviews,
  reviewDirectionStudies,
  reviewDirections,
  reviewExistingReviews,
  type ReviewDirectionAssessment,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { DEFAULT_EXISTING_REVIEW_DIMENSIONS } from "@/lib/extraction-templates";
import type { FormState } from "@/lib/form-state";
import { prismaChecklistRows } from "@/lib/prisma";
import { requireReviewAccess } from "@/lib/review-access";
import { initialChecklistRows } from "@/lib/review-templates";
import { validateReviewStudyLink } from "@/lib/reviews";

function refreshExplore(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

const opt = (max: number) => z.string().trim().max(max);

const DirectionCreateSchema = z.object({
  title: z.string().trim().min(3, "Enter a direction title (at least 3 characters).").max(160),
  problemStatement: opt(1000),
});

export async function createDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "create candidate direction" });
  const { review } = access;
  const parsed = DirectionCreateSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    problemStatement: String(formData.get("problemStatement") ?? ""),
  });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };

  const existing = await db
    .select({ position: reviewDirections.position })
    .from(reviewDirections)
    .where(and(eq(reviewDirections.tenantId, ctx.tenant.id), eq(reviewDirections.reviewId, review.id)));
  const nextPos = existing.reduce((max, r) => Math.max(max, r.position + 1), 0);

  await db.insert(reviewDirections).values({
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    title: parsed.data.title,
    problemStatement: parsed.data.problemStatement || null,
    status: "exploring",
    position: nextPos,
    createdById: ctx.user.id,
  });

  await logActivity({
    tenantId: ctx.tenant.id,
    actorId: ctx.user.id,
    action: `added candidate direction "${parsed.data.title.slice(0, 60)}"`,
    entityType: "review",
    entityId: review.id,
    groupId: review.groupId,
  });

  refreshExplore(ctx.basePath, review.id);
  return { success: `Added direction "${parsed.data.title}"` };
}

export async function updateDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "update candidate direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");

  const [dir] = await db
    .select()
    .from(reviewDirections)
    .where(
      and(
        eq(reviewDirections.id, directionId),
        eq(reviewDirections.tenantId, ctx.tenant.id),
        eq(reviewDirections.reviewId, review.id),
      ),
    );
  if (!dir) return { message: "Direction not found." };

  const title = String(formData.get("title") ?? dir.title).trim().slice(0, 160);
  if (title.length < 3) return { message: "Direction title must be at least 3 characters." };

  const nextDimensions: ReviewDirectionAssessment = {
    ...(dir.dimensions ?? {}),
    importance: String(formData.get("importance") ?? dir.dimensions?.importance ?? "").trim().slice(0, 800),
    researchability: String(formData.get("researchability") ?? dir.dimensions?.researchability ?? "").trim().slice(0, 800),
    feasibility: String(formData.get("feasibility") ?? dir.dimensions?.feasibility ?? "").trim().slice(0, 800),
    scope: String(formData.get("scope") ?? dir.dimensions?.scope ?? "").trim().slice(0, 800),
    contribution: String(formData.get("contribution") ?? dir.dimensions?.contribution ?? "").trim().slice(0, 800),
    interest: String(formData.get("interest") ?? dir.dimensions?.interest ?? "").trim().slice(0, 800),
    problemUnderstanding: String(
      formData.get("problemUnderstanding") ?? dir.dimensions?.problemUnderstanding ?? "",
    )
      .trim()
      .slice(0, 1000),
    existingResearchNotes: String(
      formData.get("existingResearchNotes") ?? dir.dimensions?.existingResearchNotes ?? "",
    )
      .trim()
      .slice(0, 1000),
    debateNotes: String(formData.get("debateNotes") ?? dir.dimensions?.debateNotes ?? "").trim().slice(0, 1000),
    contributionSummary: String(
      formData.get("contributionSummary") ?? dir.dimensions?.contributionSummary ?? "",
    )
      .trim()
      .slice(0, 1000),
  };

  await db
    .update(reviewDirections)
    .set({
      title,
      problemStatement: String(formData.get("problemStatement") ?? dir.problemStatement ?? "").trim().slice(0, 1000) || null,
      dimensions: nextDimensions,
      updatedAt: new Date(),
    })
    .where(and(eq(reviewDirections.id, dir.id), eq(reviewDirections.tenantId, ctx.tenant.id)));

  refreshExplore(ctx.basePath, review.id);
  return { success: "Direction assessment saved" };
}

export async function linkStudyToDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "link study to direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");
  const studyId = String(formData.get("studyId") ?? "");
  const rawRel = String(formData.get("relevance") ?? "").trim();
  const relevance = rawRel && (STUDY_RELEVANCE_LEVELS as readonly string[]).includes(rawRel)
    ? (rawRel as (typeof STUDY_RELEVANCE_LEVELS)[number])
    : null;
  const observation = String(formData.get("observation") ?? "").trim().slice(0, 800) || null;

  const [[dir], validStudy] = await Promise.all([
    db
      .select({ id: reviewDirections.id })
      .from(reviewDirections)
      .where(
        and(
          eq(reviewDirections.id, directionId),
          eq(reviewDirections.tenantId, ctx.tenant.id),
          eq(reviewDirections.reviewId, review.id),
        ),
      ),
    validateReviewStudyLink(ctx.tenant.id, review.id, studyId),
  ]);
  if (!dir) return { message: "Direction not found." };
  if (!validStudy) return { message: "Study not found in this review." };

  await db
    .insert(reviewDirectionStudies)
    .values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      directionId: dir.id,
      studyId,
      relevance,
      observation,
      addedById: ctx.user.id,
    })
    .onConflictDoUpdate({
      target: [reviewDirectionStudies.directionId, reviewDirectionStudies.studyId],
      set: { relevance, observation, updatedAt: new Date() },
    });

  refreshExplore(ctx.basePath, review.id);
  return { success: "Paper linked to direction" };
}

export async function unlinkStudyFromDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "unlink study from direction" });
  const { review } = access;
  const linkId = String(formData.get("linkId") ?? "");
  await db
    .delete(reviewDirectionStudies)
    .where(
      and(
        eq(reviewDirectionStudies.id, linkId),
        eq(reviewDirectionStudies.tenantId, ctx.tenant.id),
        eq(reviewDirectionStudies.reviewId, review.id),
      ),
    );
  refreshExplore(ctx.basePath, review.id);
  return { success: "Paper unlinked from direction" };
}

export async function selectPrimaryDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "select primary direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");
  const rationale = String(formData.get("selectionRationale") ?? "").trim().slice(0, 1000);
  const syncTopic = formData.get("syncTopic") === "1";

  if (rationale.length < 5) {
    return { message: "Document why this direction was selected as primary (at least 5 characters)." };
  }

  const [target] = await db
    .select()
    .from(reviewDirections)
    .where(
      and(
        eq(reviewDirections.id, directionId),
        eq(reviewDirections.tenantId, ctx.tenant.id),
        eq(reviewDirections.reviewId, review.id),
      ),
    );
  if (!target) return { message: "Direction not found." };

  // Selecting a primary direction NEVER auto-includes exploratory studies in the formal review.
  await db.transaction(async (tx) => {
    const others = await tx
      .select({ id: reviewDirections.id, status: reviewDirections.status })
      .from(reviewDirections)
      .where(and(eq(reviewDirections.tenantId, ctx.tenant.id), eq(reviewDirections.reviewId, review.id)));

    for (const other of others) {
      if (other.id === target.id) continue;
      if (other.status === "primary" || other.status === "exploring") {
        await tx
          .update(reviewDirections)
          .set({ status: "archived", archivedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(reviewDirections.id, other.id), eq(reviewDirections.tenantId, ctx.tenant.id)));
      }
    }

    await tx
      .update(reviewDirections)
      .set({
        status: "primary",
        selectionRationale: rationale,
        archivedAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(reviewDirections.id, target.id), eq(reviewDirections.tenantId, ctx.tenant.id)));

    const reviewPatch: Partial<typeof literatureReviews.$inferInsert> = {
      primaryDirectionId: target.id,
      updatedAt: new Date(),
    };
    if (syncTopic && !review.protocolLockedAt && target.problemStatement) {
      reviewPatch.topic = target.problemStatement.slice(0, 500);
    }
    await tx
      .update(literatureReviews)
      .set(reviewPatch)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `selected primary direction "${target.title.slice(0, 60)}" for ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshExplore(ctx.basePath, review.id);
  return { success: `"${target.title}" is now the primary direction. Other directions were archived for future reuse.` };
}

export async function setDirectionArchiveState(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "archive or reopen direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");
  const next = String(formData.get("action") ?? "archive") === "reopen" ? "exploring" : "archived";

  const [dir] = await db
    .select()
    .from(reviewDirections)
    .where(
      and(
        eq(reviewDirections.id, directionId),
        eq(reviewDirections.tenantId, ctx.tenant.id),
        eq(reviewDirections.reviewId, review.id),
      ),
    );
  if (!dir) return { message: "Direction not found." };
  if (dir.status === "primary" && next === "archived") {
    return { message: "Select another primary direction before archiving the current primary direction." };
  }

  await db
    .update(reviewDirections)
    .set({ status: next, archivedAt: next === "archived" ? new Date() : null, updatedAt: new Date() })
    .where(and(eq(reviewDirections.id, dir.id), eq(reviewDirections.tenantId, ctx.tenant.id)));

  refreshExplore(ctx.basePath, review.id);
  return { success: next === "archived" ? "Direction archived" : "Direction reopened" };
}

export async function deleteDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "delete candidate direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");

  const [deleted] = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(reviewDirections)
      .where(
        and(
          eq(reviewDirections.id, directionId),
          eq(reviewDirections.tenantId, ctx.tenant.id),
          eq(reviewDirections.reviewId, review.id),
        ),
      )
      .returning({ id: reviewDirections.id, title: reviewDirections.title });
    if (rows.length === 0) return [];
    if (review.primaryDirectionId === rows[0].id) {
      await tx
        .update(literatureReviews)
        .set({ primaryDirectionId: null, updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    } else {
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted candidate direction "${rows[0].title.slice(0, 60)}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return rows;
  });
  if (!deleted) return { message: "Direction not found." };

  refreshExplore(ctx.basePath, review.id);
  return { success: `Deleted direction "${deleted.title}"` };
}

// Spawn a separate exploratory review from a direction — NEVER copies private readerNotes or drafts!
export async function startReviewFromDirection(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "start review from direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");

  const [dir] = await db
    .select()
    .from(reviewDirections)
    .where(
      and(
        eq(reviewDirections.id, directionId),
        eq(reviewDirections.tenantId, ctx.tenant.id),
        eq(reviewDirections.reviewId, review.id),
      ),
    );
  if (!dir) return { message: "Direction not found." };

  const newReviewId = await db.transaction(async (tx) => {
    const newDirId = crypto.randomUUID();
    const topicText = (dir.problemStatement || dir.title).slice(0, 500);
    const [created] = await tx
      .insert(literatureReviews)
      .values({
        tenantId: ctx.tenant.id,
        groupId: review.groupId,
        title: dir.title.slice(0, 200),
        topic: topicText.length >= 5 ? topicText : `${dir.title} systematic review`,
        titleStyle: "descriptive",
        phase: "exploratory",
        screeningMode: "single",
        frameworkType: review.frameworkType,
        researchArea: review.researchArea,
        startingPoint: "idea",
        primaryDirectionId: newDirId,
        protocolReadinessVersion: 2,
        enabledFeatures: review.enabledFeatures,
        createdById: ctx.user.id,
      })
      .returning({ id: literatureReviews.id });

    await tx.insert(reviewDirections).values({
      id: newDirId,
      tenantId: ctx.tenant.id,
      reviewId: created.id,
      title: dir.title,
      problemStatement: dir.problemStatement,
      dimensions: dir.dimensions,
      status: "primary",
      existingReviewDimensions: dir.existingReviewDimensions,
      proposedCoverageNote: dir.proposedCoverageNote,
      proposedDimensionCells: dir.proposedDimensionCells,
      position: 0,
      createdById: ctx.user.id,
    });

    await tx
      .insert(reviewChecklists)
      .values([...initialChecklistRows(created.id), ...prismaChecklistRows(created.id)])
      .onConflictDoNothing();

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `started separate review "${dir.title.slice(0, 60)}" from direction in ${review.title}`,
        entityType: "review",
        entityId: created.id,
        groupId: review.groupId,
      },
      tx,
    );

    return created.id;
  });

  revalidatePath(`${ctx.basePath}/reviews`);
  redirect(`${ctx.basePath}/reviews/${newReviewId}/explore`);
}

// Direction-specific existing review comparison matrix (reuses shared reviewExistingReviews record!)
export async function updateDirectionMatrixConfig(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "configure direction comparison matrix" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");

  const [dir] = await db
    .select()
    .from(reviewDirections)
    .where(
      and(
        eq(reviewDirections.id, directionId),
        eq(reviewDirections.tenantId, ctx.tenant.id),
        eq(reviewDirections.reviewId, review.id),
      ),
    );
  if (!dir) return { message: "Direction not found." };

  const dims = [
    ...new Set(
      String(formData.get("dimensionsRaw") ?? "")
        .split(/[\n,]/)
        .map((s) => s.trim().slice(0, 80))
        .filter(Boolean),
    ),
  ].slice(0, 10);
  if (dims.length === 0) return { message: "Add at least one comparison dimension." };

  const proposedCells: Record<string, string> = {};
  for (const dim of dims) {
    const val = String(formData.get(`proposed__${dim}`) ?? "Undecided").trim().slice(0, 60);
    proposedCells[dim] = val || "Undecided";
  }

  await db
    .update(reviewDirections)
    .set({
      existingReviewDimensions: dims,
      proposedCoverageNote: String(formData.get("proposedCoverageNote") ?? "").trim().slice(0, 100) || null,
      proposedDimensionCells: proposedCells,
      updatedAt: new Date(),
    })
    .where(and(eq(reviewDirections.id, dir.id), eq(reviewDirections.tenantId, ctx.tenant.id)));

  refreshExplore(ctx.basePath, review.id);
  return { success: "Direction comparison columns saved" };
}

export async function saveDirectionExistingReviewAssessment(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "assess existing review for direction" });
  const { review } = access;
  const directionId = String(formData.get("directionId") ?? "");
  const existingReviewId = String(formData.get("existingReviewId") ?? "");
  const rawOverlap = String(formData.get("overlapDecision") ?? "not_assessed");
  const overlapParsed = z.enum(OVERLAP_DECISIONS).safeParse(rawOverlap);
  if (!overlapParsed.success) return { message: "Choose a valid overlap classification." };

  const [[dir], [er]] = await Promise.all([
    db
      .select()
      .from(reviewDirections)
      .where(
        and(
          eq(reviewDirections.id, directionId),
          eq(reviewDirections.tenantId, ctx.tenant.id),
          eq(reviewDirections.reviewId, review.id),
        ),
      ),
    db
      .select({ id: reviewExistingReviews.id })
      .from(reviewExistingReviews)
      .where(
        and(
          eq(reviewExistingReviews.id, existingReviewId),
          eq(reviewExistingReviews.tenantId, ctx.tenant.id),
          eq(reviewExistingReviews.reviewId, review.id),
        ),
      ),
  ]);
  if (!dir) return { message: "Direction not found." };
  if (!er) return { message: "Existing review not found." };

  const dims =
    dir.existingReviewDimensions && dir.existingReviewDimensions.length > 0
      ? dir.existingReviewDimensions
      : review.existingReviewDimensions.length > 0
        ? review.existingReviewDimensions
        : DEFAULT_EXISTING_REVIEW_DIMENSIONS;

  const matrixCells: Record<string, string> = {};
  const evidenceNotes: Record<string, string> = {};
  dims.forEach((dim, idx) => {
    const val = String(formData.get(`cell__${idx}`) ?? "").trim().slice(0, 80);
    const note = String(formData.get(`note__${idx}`) ?? "").trim().slice(0, 400);
    if (val) matrixCells[dim] = val;
    if (note) evidenceNotes[dim] = note;
  });

  const contributionNote = String(formData.get("contributionNote") ?? "").trim().slice(0, 800) || null;

  await db
    .insert(reviewDirectionExistingReviews)
    .values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      directionId: dir.id,
      existingReviewId: er.id,
      overlapDecision: overlapParsed.data,
      matrixCells,
      evidenceNotes,
      contributionNote,
    })
    .onConflictDoUpdate({
      target: [reviewDirectionExistingReviews.directionId, reviewDirectionExistingReviews.existingReviewId],
      set: {
        overlapDecision: overlapParsed.data,
        matrixCells,
        evidenceNotes,
        contributionNote,
        updatedAt: new Date(),
      },
    });

  refreshExplore(ctx.basePath, review.id);
  return { success: "Direction-specific review comparison saved" };
}
