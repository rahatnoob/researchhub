"use server";
import { toTenantScope } from "@/lib/tenant-core";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import {
  literatureReviews,
  reviewCriteria,
  reviewObjectives,
  reviewQuestions,
  reviewStudies,
  reviewProtocolChanges,
  reviewChecklists,
} from "@/db/schema";
import { requireReviewAccess } from "@/lib/review-access";
import { initialChecklistRows } from "@/lib/review-templates";
import { prismaChecklistRows } from "@/lib/prisma";
import { getTenantGroupsWithPermission } from "@/lib/rbac";
import { logActivity } from "@/lib/activity";
import { sections, readSection } from "./sections";

export async function editRecord(fd: FormData) {
  const { ctx, access } = await requireReviewAccess(fd);
  const { review } = access;
  const section = sections.find((s) => s.key === fd.get("section"));
  if (!section) return { message: "Unknown section." };
  const { table, fields } = section;
  const error = await db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(literatureReviews)
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          eq(literatureReviews.groupId, review.groupId),
        ),
      );
    if (!current) return "Review has moved. Refresh and try again.";
    const rationale = String(fd.get("rationale") ?? "").trim();
    const locked = section.protocol && current.protocolLockedAt;
    if (locked && (!access.canManage || !rationale || rationale.length > 500))
      return "A manager must provide an amendment rationale of up to 500 characters.";
    const rows = await readSection(tx, section, review.id, ctx.tenant.id);
    const index = rows.findIndex((r) => r.id === fd.get("recordId"));
    const row = rows[index];
    if (!row) return "Record no longer available.";
    const previous: Record<string, unknown> = row;
    const changes: Record<string, string | number | null> = {};
    const diff: string[] = [];
    for (const f of fields) {
      const value = String(fd.get(f.key) ?? "").trim();
      if (!value && f.required) return f.label + " is required.";
      if (value.length > (f.max ?? 2000) || (value && f.options && !f.options.includes(value)))
        return "Invalid " + f.label.toLowerCase() + ".";
      if (f.year && value && !/^[12][0-9]{3}$/.test(value)) return "Enter a four-digit year.";
      if (value === String(previous[f.key] ?? "")) continue;
      if (
        f.key === "code" &&
        rows.some((other) => "code" in other && other.id !== row.id && other.code.toLowerCase() === value.toLowerCase())
      )
        return "This code is already in use.";
      changes[f.key] = !value ? null : f.year || f.key === "readingPass" ? Number(value) : value;
      diff.push(f.label + " · " + (previous[f.key] ?? "—") + " → " + (value || "—"));
    }
    if (
      section.key === "existing" &&
      Number(fd.get("coverageEndYear")) &&
      Number(fd.get("coverageStartYear")) > Number(fd.get("coverageEndYear"))
    )
      return "Coverage end must follow the start.";
    if (
      section.key === "links" &&
      changes.stance &&
      rows.some(
        (r) => "gapId" in r && r.gapId === previous.gapId && r.studyId === previous.studyId && r.stance === changes.stance,
      )
    )
      return "That evidence link already exists.";
    const target = Number(fd.get("position")) - 1;
    if (!Number.isInteger(target) || target < 0 || target >= rows.length) return "Choose a valid position.";
    if (target !== index) {
      rows.splice(index, 1);
      rows.splice(target, 0, row);
      for (const [i, item] of rows.entries())
        if (item.position !== i)
          await tx
            .update(table)
            .set({ position: i })
            .where(and(eq(table.id, item.id), eq(table.reviewId, review.id)));
      diff.push("Position · " + (index + 1) + " → " + (target + 1));
    }
    if (!diff.length) return "Nothing changed.";
    if (Object.keys(changes).length)
      await tx
        .update(table)
        .set(changes)
        .where(and(eq(table.id, row.id), eq(table.reviewId, review.id)));
    if (locked)
      await tx
        .insert(reviewProtocolChanges)
        .values({
          reviewId: review.id,
          changedById: ctx.user.id,
          section: section.label,
          rationale,
          whatChanged: String(previous.code ?? previous.label ?? row.id) + " · " + diff.join("\n"),
        });
    await tx.update(literatureReviews).set({ updatedAt: new Date() }).where(eq(literatureReviews.id, review.id));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        groupId: review.groupId,
        actorId: ctx.user.id,
        entityType: "review",
        entityId: review.id,
        action: "updated " + section.label + " in " + review.title,
      },
      tx,
    );
  });
  if (error) return { message: error };
  revalidatePath(ctx.basePath + "/reviews/" + review.id, "layout");
  return { success: "Changes saved" };
}

export async function manageReview(fd: FormData) {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(fd, { requireManager: true });
  const op = String(fd.get("operation"));
  const destination = String(fd.get("groupId") ?? "");
  if (
    op === "move" &&
    !(await getTenantGroupsWithPermission(toTenantScope(ctx), "manage_reviews")).some((g) => g.id === destination)
  )
    return { message: "Choose a group you manage." };
  const result = await db.transaction(async (tx) => {
    const [source] = await tx
      .select()
      .from(literatureReviews)
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          eq(literatureReviews.groupId, review.groupId),
        ),
      );
    if (!source) return { message: "Review has moved." };
    let id = source.id;
    let groupId = source.groupId;
    if (op === "clone") {
      const {
        title,
        tenantId,
        topic,
        titleStyle,
        researchArea,
        frameworkType,
        frameworkData,
        objective,
        searchStrategyNotes,
        plannedDatabases,
        extractionVerificationMode,
        extractionPlan,
        qualityPlan,
        qualityJustification,
        synthesisPlan,
        synthesisApproach,
        screeningMode,
        enabledFeatures,
      } = source;
      id = crypto.randomUUID();
      await tx
        .insert(literatureReviews)
        .values({
          id,
          title: ("Copy of " + title).slice(0, 200),
          tenantId,
          groupId,
          topic,
          titleStyle,
          researchArea,
          frameworkType,
          frameworkData,
          objective,
          searchStrategyNotes,
          plannedDatabases,
          extractionVerificationMode,
          extractionPlan,
          qualityPlan,
          qualityJustification,
          synthesisPlan,
          synthesisApproach,
          screeningMode,
          enabledFeatures,
          protocolReadinessVersion: 2,
          createdById: ctx.user.id,
        });
      await tx.insert(reviewChecklists).values([...initialChecklistRows(id), ...prismaChecklistRows(id)]);
      for (const table of [reviewObjectives, reviewQuestions, reviewCriteria]) {
        const items = await tx.select().from(table).where(eq(table.reviewId, source.id));
        for (const item of items)
          await tx.insert(table).values({ ...item, id: crypto.randomUUID(), reviewId: id, createdAt: new Date() });
      }
    } else if (op === "move") {
      if (
        source.projectId ||
        source.submissionId ||
        (await tx.select({ id: reviewStudies.id }).from(reviewStudies).where(eq(reviewStudies.reviewId, source.id)).limit(1))
          .length
      )
        return {
          message:
            "Linked projects, submissions or studies belong to this group. Duplicate the protocol to start a separate review.",
        };
      groupId = destination;
      await tx.update(literatureReviews).set({ groupId }).where(eq(literatureReviews.id, id));
    } else if (op === "archive" || op === "restore") {
      await tx
        .update(literatureReviews)
        .set({ archivedAt: op === "archive" ? new Date() : null })
        .where(eq(literatureReviews.id, id));
    } else return { message: "Invalid action." };
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        groupId,
        actorId: ctx.user.id,
        entityType: "review",
        entityId: id,
        action:
          ({ clone: "duplicated protocol for ", move: "moved ", archive: "archived ", restore: "restored " }[op] ??
            "updated ") + source.title,
      },
      tx,
    );
    return { id };
  });
  if (result.message) return { message: result.message };
  revalidatePath(ctx.basePath + "/reviews", "layout");
  redirect(ctx.basePath + "/reviews/" + result.id);
}
