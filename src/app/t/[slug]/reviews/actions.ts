// =============================================================
// REVIEW COLLECTION ACTIONS — create & delete systematic reviews.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  REVIEW_FEATURE_KEYS,
  REVIEW_FRAMEWORKS,
  REVIEW_SCREENING_MODES,
  REVIEW_STARTING_POINTS,
  REVIEW_TITLE_STYLES,
  literatureReviews,
  reviewChecklists,
  reviewDirections,
  reviewProtocolImports,
  reviewQuestions,
  reviewStudies,
  studyPdfHistory,
  type ReviewEnabledFeatures,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { prismaChecklistRows } from "@/lib/prisma";
import { parseMultilineProtocolItems } from "@/lib/protocol-import";
import { getTenantGroupsWithPermission } from "@/lib/rbac";
import { LEAN_REVIEW_FEATURES, initialChecklistRows } from "@/lib/review-templates";
import { getTenantReviewAccess, reviewableTenantGroups } from "@/lib/reviews";
import { denyAccess } from "@/lib/security-log";
import { deleteFile } from "@/lib/storage";
import { requireTenantAccess } from "@/lib/tenant";
import { toTenantScope } from "@/lib/tenant-core";

const CreateReviewSchema = z.object({
  groupId: z.string().trim().min(1, "Choose a research group").max(100),
  startingPoint: z.enum(REVIEW_STARTING_POINTS),
  importMethod: z.enum(["upload", "structured", "manual"]),
  topic: z
    .string()
    .trim()
    .min(5, "Describe the research problem or topic (at least 5 characters)")
    .max(500, "Keep the topic under 500 characters"),
  title: z
    .string()
    .trim()
    .min(3, "Working title must be at least 3 characters")
    .max(200, "Keep the title under 200 characters"),
  titleStyle: z.enum(REVIEW_TITLE_STYLES, "Choose a title style"),
  frameworkType: z.enum(REVIEW_FRAMEWORKS, "Choose a framework"),
  screeningMode: z.enum(REVIEW_SCREENING_MODES, "Choose a screening mode"),
  researchArea: z.string().max(60),
  initialQuestions: z.string().max(4000),
  objective: z.string().trim().max(1000),
});

export async function createReview(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const groups = await reviewableTenantGroups(ctx);
  if (groups.length === 0) {
    return denyAccess(ctx.user, "create review (no accessible group)", ctx.tenant.id);
  }

  const rawTopic = String(formData.get("topic") ?? "").trim();
  const rawTitle = String(formData.get("title") ?? "").trim();
  const suggestedTitle =
    rawTitle || (rawTopic.length >= 5 ? `${rawTopic.slice(0, 90).replace(/[.\s]+$/, "")}: A Systematic Review` : "");

  const values = {
    groupId: String(formData.get("groupId") ?? ""),
    startingPoint: String(formData.get("startingPoint") ?? "idea"),
    importMethod: String(formData.get("importMethod") ?? "upload"),
    topic: rawTopic,
    title: suggestedTitle,
    titleStyle: String(formData.get("titleStyle") ?? "descriptive"),
    frameworkType: String(formData.get("frameworkType") ?? "picoc"),
    screeningMode: String(formData.get("screeningMode") ?? "single"),
    researchArea: String(formData.get("researchArea") ?? ""),
    initialQuestions: String(formData.get("initialQuestions") ?? ""),
    objective: String(formData.get("objective") ?? ""),
  };

  const parsed = CreateReviewSchema.safeParse(values);
  const group = groups.find((g) => g.id === values.groupId);
  if (!parsed.success || !group) {
    const errors: Record<string, string[] | undefined> = parsed.success
      ? {}
      : z.flattenError(parsed.error).fieldErrors;
    if (!group) errors.groupId = ["Choose a research group you belong to"];
    return { errors, values };
  }

  const d = parsed.data;
  if (d.researchArea && !ctx.tenant.researchAreas.includes(d.researchArea)) {
    return { errors: { researchArea: ["Choose a research area from the list"] }, values };
  }

  // Only supervisors/managers of the target group can enable optional workflow modules on creation.
  // Regular researchers always start with the Lean SLR defaults; supervisors can customize anytime.
  const manageableGroups = await getTenantGroupsWithPermission(toTenantScope(ctx), "manage_reviews");
  const canConfigureFeatures = manageableGroups.some((g) => g.id === group.id);
  const enabledFeatures: ReviewEnabledFeatures = { ...LEAN_REVIEW_FEATURES };
  if (canConfigureFeatures && formData.get("featuresConfigured") === "1") {
    const chosen = new Set(formData.getAll("features").map((v) => String(v)));
    for (const key of REVIEW_FEATURE_KEYS) {
      enabledFeatures[key] = chosen.has(key);
    }
  }

  const parsedQuestions = d.startingPoint === "questions" ? parseMultilineProtocolItems(d.initialQuestions, "RQ") : [];
  const initialPhase = d.startingPoint === "idea" ? "exploratory" : "protocol_draft";

  const reviewId = await db.transaction(async (tx) => {
    const directionId = crypto.randomUUID();
    const [created] = await tx
      .insert(literatureReviews)
      .values({
        tenantId: ctx.tenant.id,
        groupId: group.id,
        title: d.title,
        topic: d.topic,
        titleStyle: d.titleStyle,
        frameworkType: d.frameworkType,
        screeningMode: d.screeningMode,
        researchArea: d.researchArea || null,
        objective: d.objective || null,
        enabledFeatures,
        phase: initialPhase,
        startingPoint: d.startingPoint,
        primaryDirectionId: directionId,
        protocolReadinessVersion: 2,
        createdById: ctx.user.id,
      })
      .returning({ id: literatureReviews.id });

    await tx.insert(reviewDirections).values({
      id: directionId,
      tenantId: ctx.tenant.id,
      reviewId: created.id,
      title: d.title.slice(0, 160),
      problemStatement: d.topic,
      status: "primary",
      position: 0,
      createdById: ctx.user.id,
    });

    if (parsedQuestions.length > 0) {
      await tx.insert(reviewQuestions).values(
        parsedQuestions.map((q, idx) => ({
          reviewId: created.id,
          code: q.code,
          question: q.text,
          position: idx,
        })),
      );
    }

    await tx
      .insert(reviewChecklists)
      .values([...initialChecklistRows(created.id), ...prismaChecklistRows(created.id)])
      .onConflictDoNothing();

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created systematic review ${d.title}`,
        entityType: "review",
        entityId: created.id,
        groupId: group.id,
      },
      tx,
    );
    return created.id;
  });

  revalidatePath(`${ctx.basePath}/reviews`);
  revalidatePath(`${ctx.basePath}/groups/${group.id}`);
  if (d.startingPoint === "questions") {
    redirect(`${ctx.basePath}/reviews/${reviewId}/protocol`);
  }
  if (d.startingPoint === "existing_protocol") {
    if (d.importMethod === "manual") {
      redirect(`${ctx.basePath}/reviews/${reviewId}/protocol`);
    }
    redirect(`${ctx.basePath}/reviews/${reviewId}/protocol/import?method=${d.importMethod}`);
  }
  redirect(`${ctx.basePath}/reviews/${reviewId}`);
}

export async function deleteReview(formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantReviewAccess(ctx, String(formData.get("reviewId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(ctx.user, "delete review", ctx.tenant.id);
  const { review } = access;

  const history = await db.select({pdfFilePath:studyPdfHistory.path}).from(studyPdfHistory)
    .innerJoin(reviewStudies,eq(studyPdfHistory.studyId,reviewStudies.id))
    .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
  const pdfRows = await db
    .select({ pdfFilePath: reviewStudies.pdfFilePath })
    .from(reviewStudies)
    .where(and(eq(reviewStudies.reviewId, review.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
  const importRows = await db
    .select({ pdfFilePath: reviewProtocolImports.filePath })
    .from(reviewProtocolImports)
    .where(and(eq(reviewProtocolImports.reviewId, review.id), eq(reviewProtocolImports.tenantId, ctx.tenant.id)));

  await db.transaction(async (tx) => {
    await tx
      .delete(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted systematic review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  // Delete attached study PDFs and imported protocol files from storage only after the DB commit succeeds
  const pdfPaths = [...pdfRows, ...history, ...importRows].map((r) => r.pdfFilePath).filter((p): p is string => !!p);
  if (pdfPaths.length > 0) {
    await Promise.allSettled(pdfPaths.map((p) => deleteFile(p)));
  }

  revalidatePath(`${ctx.basePath}/reviews`);
  revalidatePath(`${ctx.basePath}/groups/${review.groupId}`);
  redirect(`${ctx.basePath}/reviews`);
}
