// =============================================================
// MANUSCRIPT OUTLINE, TARGET VENUES (OPTION C) & PROMOTE TO
// PAPER SUBMISSION ACTIONS (Phase 4 — Guide §27 & §28)
// Strictly tenant-, group-, and cross-entity-checked.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  REVIEW_PHASES,
  TARGET_VENUE_STATUSES,
  VENUE_REVIEW_POLICIES,
  groupMembers,
  literatureReviews,
  reviewChecklists,
  reviewManuscriptVersions,
  reviewStudies,
  reviewTargetVenues,
  submissionAuthors,
  submissionReferences,
  submissions,
  tenantMemberships,
  users,
  venues,
  type ReviewManuscriptDraft,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { MANUSCRIPT_SECTIONS, submissionPackageChecklistRows } from "@/lib/review-synthesis";
import { requireReviewAccess } from "@/lib/review-access";
import { denyAccess } from "@/lib/security-log";
import { isTenantVenue, getTenantSubmissionAccess } from "@/lib/submissions";

async function loadReview(formData: FormData) {
  return requireReviewAccess(formData, { actionLabel: "modify review manuscript" });
}

function refreshManuscript(basePath: string, reviewId: string, groupId?: string) {
  refreshReviewLayout(basePath, reviewId, groupId);
  revalidatePath(`${basePath}/submissions`);
}

// ---------------- MANUSCRIPT DRAFT (§27) ----------------

export async function saveManuscriptDraft(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const draft: ReviewManuscriptDraft = {};
  for (const sec of MANUSCRIPT_SECTIONS) {
    const val = String(formData.get(sec.key) ?? "").trim();
    if (val.length > 50000) return { message: sec.heading + " exceeds 50,000 characters." };
    if (val) draft[sec.key] = val;
  }

  const version = Number(formData.get("version"));
  const saved =
    formData.has("version") &&
    version === review.manuscriptVersion &&
    (await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(literatureReviews)
        .set({ manuscriptDraft: draft, manuscriptVersion: version + 1, updatedAt: new Date() })
        .where(
          and(
            eq(literatureReviews.id, review.id),
            eq(literatureReviews.tenantId, ctx.tenant.id),
            eq(literatureReviews.manuscriptVersion, version),
          ),
        )
        .returning({ id: literatureReviews.id });
      if (!updated) return false;
      await tx
        .insert(reviewManuscriptVersions)
        .values({ reviewId: review.id, version, draft: review.manuscriptDraft, createdById: ctx.user.id });
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: "updated manuscript outline draft",
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
      return true;
    }));
  if (!saved) return { message: "Another author saved a newer version. Copy your edits and reload before merging." };
  refreshManuscript(ctx.basePath, review.id);
  return { success: "Manuscript draft saved" };
}

// ---------------- TARGET VENUES SHORTLIST (OPTION C, §28) ----------------

const OptionalUrl = z.union([
  z.url({ protocol: /^https?$/, error: "Enter a full URL starting with https://" }).max(500),
  z.literal(""),
]);

const TargetVenueSchema = z.object({
  venueId: z.string().max(100),
  name: z.string().trim().max(200),
  venueType: z.string().trim().max(40),
  website: OptionalUrl,
  acceptsReviews: z.enum(VENUE_REVIEW_POLICIES),
  scopeFit: z.string().trim().max(500),
  indexingStatus: z.string().trim().max(200),
  feeNote: z.string().trim().max(200),
  methodExpectations: z.string().trim().max(400),
  authorGuidelinesUrl: OptionalUrl,
  status: z.enum(TARGET_VENUE_STATUSES),
  notes: z.string().trim().max(1000),
});

export async function addTargetVenue(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = TargetVenueSchema.safeParse({
    venueId: String(formData.get("venueId") ?? ""),
    name: String(formData.get("name") ?? ""),
    venueType: String(formData.get("venueType") ?? ""),
    website: String(formData.get("website") ?? "").trim(),
    acceptsReviews: String(formData.get("acceptsReviews") ?? "unknown"),
    scopeFit: String(formData.get("scopeFit") ?? ""),
    indexingStatus: String(formData.get("indexingStatus") ?? ""),
    feeNote: String(formData.get("feeNote") ?? ""),
    methodExpectations: String(formData.get("methodExpectations") ?? ""),
    authorGuidelinesUrl: String(formData.get("authorGuidelinesUrl") ?? "").trim(),
    status: String(formData.get("status") ?? "candidate"),
    notes: String(formData.get("notes") ?? ""),
  });
  if (!parsed.success) {
    return { message: "Please check the target venue details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  let linkedVenue: typeof venues.$inferSelect | null = null;
  if (d.venueId) {
    if (!(await isTenantVenue(ctx.tenant.id, d.venueId))) {
      return { message: "Selected workspace venue does not belong to this workspace." };
    }
    const [row] = await db
      .select()
      .from(venues)
      .where(and(eq(venues.id, d.venueId), eq(venues.tenantId, ctx.tenant.id)));
    linkedVenue = row ?? null;
  }

  const finalName = d.name || linkedVenue?.name || "";
  if (finalName.length < 2) {
    return { message: "Select a workspace venue or enter a venue name." };
  }

  const targetId = String(formData.get("targetId") ?? "");
  const saved = await db.transaction(async (tx) => {
    const values = {
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      venueId: linkedVenue?.id ?? null,
      name: finalName,
      venueType: d.venueType || linkedVenue?.type || "journal",
      website: d.website || linkedVenue?.url || null,
      acceptsReviews:
        d.acceptsReviews !== "unknown" ? d.acceptsReviews : (linkedVenue?.acceptsSystematicReviews ?? "unknown"),
      scopeFit: d.scopeFit || null,
      indexingStatus: d.indexingStatus || linkedVenue?.indexingNote || null,
      feeNote: d.feeNote || linkedVenue?.openAccessFeeNote || null,
      methodExpectations: d.methodExpectations || linkedVenue?.methodExpectations || null,
      authorGuidelinesUrl: d.authorGuidelinesUrl || null,
      status: d.status,
      notes: d.notes || null,
    };
    if (targetId) {
      const [updated] = await tx
        .update(reviewTargetVenues)
        .set(values)
        .where(
          and(
            eq(reviewTargetVenues.id, targetId),
            eq(reviewTargetVenues.reviewId, review.id),
            eq(reviewTargetVenues.tenantId, ctx.tenant.id),
          ),
        )
        .returning();
      if (!updated) return false;
    } else await tx.insert(reviewTargetVenues).values({ ...values, createdById: ctx.user.id });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${targetId ? "edited" : "added"} target venue "${finalName}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return true;
  });

  refreshManuscript(ctx.basePath, review.id);
  if (!saved) return { message: "Venue not found." };
  if (targetId) return { success: "Target venue updated" };
  return { success: `Added "${finalName}" to target venues` };
}

export async function updateTargetVenueStatus(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const targetId = String(formData.get("targetId") ?? "");
  const statusParsed = z.enum(TARGET_VENUE_STATUSES).safeParse(String(formData.get("status") ?? ""));
  if (!statusParsed.success) return { message: "Choose a valid shortlist status." };

  await db
    .update(reviewTargetVenues)
    .set({ status: statusParsed.data, updatedAt: new Date() })
    .where(
      and(
        eq(reviewTargetVenues.id, targetId),
        eq(reviewTargetVenues.tenantId, ctx.tenant.id),
        eq(reviewTargetVenues.reviewId, review.id),
      ),
    );
  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshManuscript(ctx.basePath, review.id);
  return { success: "Target venue status updated" };
}

export async function deleteTargetVenue(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const targetId = String(formData.get("targetId") ?? "");

  const [deleted] = await db
    .delete(reviewTargetVenues)
    .where(
      and(
        eq(reviewTargetVenues.id, targetId),
        eq(reviewTargetVenues.tenantId, ctx.tenant.id),
        eq(reviewTargetVenues.reviewId, review.id),
      ),
    )
    .returning({ name: reviewTargetVenues.name });
  if (!deleted) return { message: "Target venue not found." };

  refreshManuscript(ctx.basePath, review.id);
  return { success: `Removed "${deleted.name}"` };
}

// ---------------- §28 SUBMISSION PACKAGE CHECKLIST ----------------

export async function updateSubmissionPackageItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const itemId = String(formData.get("itemId") ?? "");
  const mode = String(formData.get("mode") ?? "toggle");
  const note = String(formData.get("note") ?? "")
    .trim()
    .slice(0, 300);

  const template = submissionPackageChecklistRows(review.id).find((row) => row.itemKey === itemId);
  if (!template) return { message: "Checklist item not found." };
  await db.insert(reviewChecklists).values(template).onConflictDoNothing();
  const [item] = await db
    .select()
    .from(reviewChecklists)
    .where(
      and(
        eq(reviewChecklists.itemKey, itemId),
        eq(reviewChecklists.reviewId, review.id),
        eq(reviewChecklists.kind, "submission_package"),
      ),
    );
  if (!item) return { message: "Checklist item not found." };

  if (mode === "note") {
    await db
      .update(reviewChecklists)
      .set({ note: note || null, updatedById: ctx.user.id, updatedAt: new Date() })
      .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));
    refreshManuscript(ctx.basePath, review.id);
    return { success: "Note saved" };
  }

  const nextDone = !item.done;
  await db
    .update(reviewChecklists)
    .set({ done: nextDone, updatedById: ctx.user.id, updatedAt: new Date() })
    .where(and(eq(reviewChecklists.id, item.id), eq(reviewChecklists.reviewId, review.id)));

  refreshManuscript(ctx.basePath, review.id);
  return { success: nextDone ? "Checklist item marked done" : "Checklist item unchecked" };
}

// ---------------- PROMOTE REVIEW TO PAPER SUBMISSION ----------------

export async function promoteReviewToSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (!access.canCreateSubmissions && !access.canManage) {
    return denyAccess(ctx.user, "promote review to submission", ctx.tenant.id);
  }

  const abstract = review.manuscriptDraft?.abstract || review.objective || review.topic;
  if (abstract.length > 5000 || review.title.length > 300)
    return { message: "Shorten the title to 300 characters and abstract to 5,000 before promotion." };
  if (!review.protocolLockedAt) return { message: "Lock the protocol before promotion." };
  if (review.submissionId) {
    return { message: "This review is already linked to a paper submission." };
  }

  const rawVenueId = String(formData.get("venueId") ?? "").trim();
  let venueId: string | null = null;
  if (rawVenueId) {
    if (!(await isTenantVenue(ctx.tenant.id, rawVenueId))) {
      return { message: "Selected venue does not belong to this workspace." };
    }
    venueId = rawVenueId;
  }

  const created = await db.transaction(async (tx) => {
    const [freshReview] = await tx
      .select({ submissionId: literatureReviews.submissionId, phase: literatureReviews.phase })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (!freshReview || freshReview.submissionId) return null;

    const activeMembers = await tx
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
      .innerJoin(users, and(eq(users.id, groupMembers.userId), eq(users.disabled, false)))
      .where(eq(groupMembers.groupId, review.groupId));

    const authorIds = [ctx.user.id, ...activeMembers.map((m) => m.userId).filter((id) => id !== ctx.user.id)];

    const [sub] = await tx
      .insert(submissions)
      .values({
        tenantId: ctx.tenant.id,
        groupId: review.groupId,
        projectId: review.projectId,
        venueId,
        title: review.title,
        abstract,
        status: "drafting",
        researchArea: review.researchArea,
        correspondingAuthorId: ctx.user.id,
      })
      .returning();

    const manuscriptIdx = REVIEW_PHASES.indexOf("manuscript");
    const currentIdx = REVIEW_PHASES.indexOf(freshReview.phase);
    const nextPhase = currentIdx < manuscriptIdx ? ("manuscript" as const) : freshReview.phase;

    const [linked] = await tx
      .update(literatureReviews)
      .set({ submissionId: sub.id, phase: nextPhase, updatedAt: new Date() })
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          isNull(literatureReviews.submissionId),
        ),
      )
      .returning({ id: literatureReviews.id });

    if (!linked) {
      await tx.delete(submissions).where(eq(submissions.id, sub.id));
      return null;
    }

    await tx.insert(submissionAuthors).values(
      authorIds.map((userId, idx) => ({
        submissionId: sub.id,
        userId,
        authorOrder: idx + 1,
      })),
    );

    const includedStudies = await tx
      .select({ referenceId: reviewStudies.referenceId })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "included"),
        ),
      );

    if (includedStudies.length > 0) {
      await tx
        .insert(submissionReferences)
        .values(
          includedStudies.map((s) => ({
            submissionId: sub.id,
            referenceId: s.referenceId,
          })),
        )
        .onConflictDoNothing();
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `promoted review to paper submission "${sub.title.slice(0, 60)}" (${includedStudies.length} references copied)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: "created submission from systematic review",
        entityType: "submission",
        entityId: sub.id,
        groupId: review.groupId,
      },
      tx,
    );

    return { id: sub.id, refCount: includedStudies.length };
  });

  if (!created) {
    return { message: "This review is already linked to a paper submission." };
  }

  refreshManuscript(ctx.basePath, review.id, review.groupId);
  return {
    success: `Promoted to paper submission (${created.refCount} included reference${created.refCount === 1 ? "" : "s"} copied).`,
  };
}

export async function syncSubmission(formData: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(formData, { requireManager: true });
  if (!review.submissionId) return { message: "No linked submission." };
  const linked = await getTenantSubmissionAccess(ctx, review.submissionId);
  if (!linked?.canEdit || linked.group.id !== review.groupId)
    return { message: "Editing this submission is not permitted." };
  const abstract = review.manuscriptDraft.abstract || review.objective || review.topic;
  if (abstract.length > 5000 || review.title.length > 300)
    return { message: "Shorten the title to 300 characters and abstract to 5,000 before syncing." };
  const [updated] = await db
    .update(submissions)
    .set({ title: review.title, abstract })
    .where(
      and(
        eq(submissions.id, review.submissionId),
        eq(submissions.groupId, review.groupId),
        eq(submissions.tenantId, ctx.tenant.id),
        eq(submissions.status, "drafting"),
      ),
    )
    .returning();
  if (!updated) return { message: "Only drafting submissions can be synchronized." };
  refreshManuscript(ctx.basePath, review.id);
  revalidatePath(ctx.basePath + "/submissions/" + updated.id);
  return { success: "Submission title and abstract synchronized" };
}

export async function reorderVenue(formData: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await loadReview(formData);
  await db.transaction(async (tx) => {
    const targets = await tx
      .select()
      .from(reviewTargetVenues)
      .where(and(eq(reviewTargetVenues.reviewId, review.id), eq(reviewTargetVenues.tenantId, ctx.tenant.id)))
      .orderBy(reviewTargetVenues.position, reviewTargetVenues.createdAt, reviewTargetVenues.id);
    const index = targets.findIndex((t) => t.id === formData.get("targetId"));
    const neighbor = index + (formData.get("move") === "up" ? -1 : 1);
    if (index < 0 || !targets[neighbor]) return;
    [targets[index], targets[neighbor]] = [targets[neighbor], targets[index]];
    for (const [position, t] of targets.entries())
      if (t.position !== position)
        await tx.update(reviewTargetVenues).set({ position }).where(eq(reviewTargetVenues.id, t.id));
  });
  refreshManuscript(ctx.basePath, review.id);
  return { success: "Shortlist reordered" };
}
