"use server";

import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  REVIEW_FRAMEWORKS,
  literatureReviews,
  reviewCriteria,
  reviewProtocolChanges,
  reviewProtocolImports,
  reviewQuestions,
  type ProtocolImportItem,
  type ProtocolImportItemStatus,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import {
  extractProtocolDraftFromText,
  parseMultilineProtocolItems,
  summarizeProtocolImport,
} from "@/lib/protocol-import";
import { extractProtocolPagesFromFile } from "@/lib/protocol-pdf";
import { requireReviewAccess } from "@/lib/review-access";
import { denyAccess } from "@/lib/security-log";
import { deleteFile, saveFile } from "@/lib/storage";

const MAX_PROTOCOL_UPLOAD = 10 * 1024 * 1024;

function refreshProtocolPaths(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

function getEditableGuard(locked: boolean, canManage: boolean, user: Parameters<typeof denyAccess>[0], tenantId: string) {
  if (locked && !canManage) {
    return denyAccess(user, "import into locked review protocol", tenantId);
  }
  return null;
}

export async function startProtocolImport(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "import protocol" });
  const { review } = access;
  const blocked = getEditableGuard(!!review.protocolLockedAt, access.canManage, ctx.user, ctx.tenant.id);
  if (blocked) return blocked;

  const method = String(formData.get("sourceMethod") ?? "upload") === "structured" ? "structured" : "upload";
  let fileName: string | null = null;
  let filePath: string | null = null;
  let extractedText = "";
  let warning: string | undefined;

  if (method === "upload") {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return { message: "Choose a protocol file (.pdf, .txt, or .md) to extract." };
    }
    if (file.size > MAX_PROTOCOL_UPLOAD) {
      return { message: "Protocol files must be 10 MB or smaller." };
    }
    const safeName = file.name.slice(0, 120).replace(/[^\w.\- ]+/g, "_");
    const extMatch = /\.(pdf|txt|md)$/i.exec(safeName);
    if (!extMatch) {
      return { message: "Upload a .pdf, .txt, or .md protocol file, or switch to structured/manual entry." };
    }
    const ext = extMatch[1].toLowerCase();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const extracted = await extractProtocolPagesFromFile(safeName, bytes);
    warning = extracted.warning;
    extractedText = extracted.pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
    fileName = safeName;
    filePath = `protocol-imports/${ctx.tenant.id}/${review.id}/${crypto.randomUUID()}.${ext}`;
    const contentType =
      ext === "pdf" ? "application/pdf" : ext === "md" ? "text/markdown" : "text/plain";
    await saveFile(filePath, bytes, contentType);
  } else {
    const raw = String(formData.get("protocolText") ?? "").trim();
    if (raw.length < 10) {
      return { message: "Paste your protocol text (at least 10 characters) or switch to manual entry." };
    }
    extractedText = raw.slice(0, 60000);
    fileName = "Structured entry";
  }

  const { items } = extractProtocolDraftFromText(extractedText);

  await db.insert(reviewProtocolImports).values({
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    sourceMethod: method,
    fileName,
    filePath,
    extractedText: extractedText.slice(0, 60000),
    items,
    status: "draft",
    createdById: ctx.user.id,
  });

  refreshProtocolPaths(ctx.basePath, review.id);
  return {
    success: warning
      ? `Draft saved with notice: ${warning}`
      : "Protocol extracted — verify each critical field before applying.",
  };
}

export async function updateProtocolImportItem(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "verify imported protocol" });
  const { review } = access;
  const blocked = getEditableGuard(!!review.protocolLockedAt, access.canManage, ctx.user, ctx.tenant.id);
  if (blocked) return blocked;

  const importId = String(formData.get("importId") ?? "");
  const fieldKey = String(formData.get("fieldKey") ?? "");
  const decision = String(formData.get("decision") ?? "confirm");
  const editedValue = formData.has("value") ? String(formData.get("value") ?? "").trim().slice(0, 2000) : null;

  const [session] = await db
    .select()
    .from(reviewProtocolImports)
    .where(
      and(
        eq(reviewProtocolImports.id, importId),
        eq(reviewProtocolImports.tenantId, ctx.tenant.id),
        eq(reviewProtocolImports.reviewId, review.id),
      ),
    );
  if (!session) return { message: "Import session not found." };
  if (session.status === "applied") return { message: "This import has already been applied." };

  const items: ProtocolImportItem[] = session.items.map((item) => {
    if (item.fieldKey !== fieldKey) return item;
    if (decision === "reject") {
      return { ...item, status: "rejected" as ProtocolImportItemStatus };
    }
    if (decision === "edit") {
      const nextVal = editedValue ?? item.value;
      return {
        ...item,
        value: nextVal,
        status: (nextVal ? "manual" : "missing") as ProtocolImportItemStatus,
      };
    }
    const nextVal = editedValue !== null ? editedValue : item.value;
    if (!nextVal) {
      return { ...item, value: "", status: "missing" as ProtocolImportItemStatus };
    }
    return {
      ...item,
      value: nextVal,
      status: "confirmed" as ProtocolImportItemStatus,
    };
  });

  const summary = summarizeProtocolImport(items);
  await db
    .update(reviewProtocolImports)
    .set({
      items,
      status: summary.readyToApply ? "verified" : "draft",
      updatedAt: new Date(),
    })
    .where(and(eq(reviewProtocolImports.id, session.id), eq(reviewProtocolImports.tenantId, ctx.tenant.id)));

  refreshProtocolPaths(ctx.basePath, review.id);
  return { success: decision === "reject" ? "Field rejected" : decision === "edit" ? "Field saved" : "Field confirmed" };
}

export async function bulkConfirmRoutineImportItems(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "confirm routine protocol metadata" });
  const { review } = access;
  const blocked = getEditableGuard(!!review.protocolLockedAt, access.canManage, ctx.user, ctx.tenant.id);
  if (blocked) return blocked;

  const importId = String(formData.get("importId") ?? "");
  const [session] = await db
    .select()
    .from(reviewProtocolImports)
    .where(
      and(
        eq(reviewProtocolImports.id, importId),
        eq(reviewProtocolImports.tenantId, ctx.tenant.id),
        eq(reviewProtocolImports.reviewId, review.id),
      ),
    );
  if (!session) return { message: "Import session not found." };
  if (session.status === "applied") return { message: "This import has already been applied." };

  let changed = 0;
  // Strictly NEVER bulk-confirm critical fields or ambiguous fields.
  const items: ProtocolImportItem[] = session.items.map((item) => {
    if (!item.critical && item.status === "suggested" && item.value.trim()) {
      changed += 1;
      return { ...item, status: "confirmed" as ProtocolImportItemStatus };
    }
    return item;
  });

  const summary = summarizeProtocolImport(items);
  await db
    .update(reviewProtocolImports)
    .set({
      items,
      status: summary.readyToApply ? "verified" : "draft",
      updatedAt: new Date(),
    })
    .where(and(eq(reviewProtocolImports.id, session.id), eq(reviewProtocolImports.tenantId, ctx.tenant.id)));

  refreshProtocolPaths(ctx.basePath, review.id);
  return {
    success:
      changed > 0
        ? `Confirmed ${changed} routine metadata field${changed === 1 ? "" : "s"}. Critical fields still require individual verification.`
        : "No routine suggested metadata fields awaiting bulk confirmation.",
  };
}

export async function applyProtocolImport(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "apply imported protocol" });
  const { review } = access;
  const blocked = getEditableGuard(!!review.protocolLockedAt, access.canManage, ctx.user, ctx.tenant.id);
  if (blocked) return blocked;

  const importId = String(formData.get("importId") ?? "");
  const rationale = String(formData.get("changeRationale") ?? "").trim().slice(0, 500);
  if (review.protocolLockedAt && !rationale) {
    return { message: "The protocol is locked — provide an amendment rationale before applying verified fields." };
  }

  const [session] = await db
    .select()
    .from(reviewProtocolImports)
    .where(
      and(
        eq(reviewProtocolImports.id, importId),
        eq(reviewProtocolImports.tenantId, ctx.tenant.id),
        eq(reviewProtocolImports.reviewId, review.id),
      ),
    );
  if (!session) return { message: "Import session not found." };
  if (session.status === "applied") return { message: "This import has already been applied." };

  const summary = summarizeProtocolImport(session.items);
  if (!summary.readyToApply) {
    return {
      message: `Verify or reject all ${summary.criticalPending} remaining critical field${summary.criticalPending === 1 ? "" : "s"} before applying.`,
    };
  }

  const usable = new Map<string, string>();
  for (const item of session.items) {
    if ((item.status === "confirmed" || item.status === "manual") && item.value.trim()) {
      usable.set(item.fieldKey, item.value.trim());
    }
  }

  const appliedSections: string[] = [];

  await db.transaction(async (tx) => {
    const patch: Partial<typeof literatureReviews.$inferInsert> = { updatedAt: new Date() };
    if (usable.has("title")) {
      patch.title = usable.get("title")!.slice(0, 200);
      appliedSections.push("title");
    }
    if (usable.has("topic")) {
      patch.topic = usable.get("topic")!.slice(0, 500);
      appliedSections.push("topic");
    }
    if (usable.has("objective")) {
      patch.objective = usable.get("objective")!.slice(0, 1000);
      appliedSections.push("objective");
    }
    if (usable.has("searchStrategyNotes")) {
      patch.searchStrategyNotes = usable.get("searchStrategyNotes")!.slice(0, 2000);
      appliedSections.push("search strategy");
    }
    if (usable.has("plannedDatabases")) {
      patch.plannedDatabases = usable.get("plannedDatabases")!.slice(0, 1000);
      appliedSections.push("planned databases");
    }
    if (usable.has("extractionPlan")) {
      patch.extractionPlan = usable.get("extractionPlan")!.slice(0, 2000);
      appliedSections.push("extraction plan");
    }
    if (usable.has("qualityPlan")) {
      patch.qualityPlan = usable.get("qualityPlan")!.slice(0, 2000);
      appliedSections.push("quality plan");
    }
    if (usable.has("synthesisPlan")) {
      patch.synthesisPlan = usable.get("synthesisPlan")!.slice(0, 2000);
      appliedSections.push("synthesis plan");
    }
    if (usable.has("registryName")) {
      patch.registryName = usable.get("registryName")!.slice(0, 100);
      appliedSections.push("registry name");
    }
    if (usable.has("registryId")) {
      patch.registryId = usable.get("registryId")!.slice(0, 120);
      appliedSections.push("registration ID");
    }
    if (usable.has("registryUrl")) {
      const u = usable.get("registryUrl")!;
      if (/^https?:\/\//i.test(u)) {
        patch.registryUrl = u.slice(0, 500);
        appliedSections.push("registry URL");
      }
    }
    if (usable.has("screeningMode")) {
      const sm = usable.get("screeningMode")!.toLowerCase();
      if (sm === "dual_blind" || /dual|two|independent/.test(sm)) {
        patch.screeningMode = "dual_blind";
        appliedSections.push("screening mode");
      } else if (sm === "single" || /single|one/.test(sm)) {
        patch.screeningMode = "single";
        appliedSections.push("screening mode");
      }
    }
    if (usable.has("frameworkType")) {
      const ft = usable.get("frameworkType")!.toLowerCase();
      if ((REVIEW_FRAMEWORKS as readonly string[]).includes(ft)) {
        patch.frameworkType = ft as (typeof REVIEW_FRAMEWORKS)[number];
        appliedSections.push("framework");
      }
    }

    // Never lock the protocol when applying an import!
    await tx
      .update(literatureReviews)
      .set(patch)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

    if (usable.has("questions")) {
      const existing = await tx
        .select({ code: reviewQuestions.code, position: reviewQuestions.position })
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, review.id));
      const taken = new Set(existing.map((e) => e.code.toLowerCase()));
      let pos = existing.reduce((max, e) => Math.max(max, e.position + 1), 0);
      for (const q of parseMultilineProtocolItems(usable.get("questions")!, "RQ")) {
        let code = q.code;
        let n = 1;
        while (taken.has(code.toLowerCase())) {
          code = `RQ${n++}`;
        }
        taken.add(code.toLowerCase());
        await tx.insert(reviewQuestions).values({
          reviewId: review.id,
          code,
          question: q.text,
          position: pos++,
        });
      }
      appliedSections.push("research questions");
    }

    for (const [key, kind, prefix] of [
      ["inclusionCriteria", "inclusion", "IC"],
      ["exclusionCriteria", "exclusion", "EC"],
    ] as const) {
      if (!usable.has(key)) continue;
      const existing = await tx
        .select({ code: reviewCriteria.code, position: reviewCriteria.position })
        .from(reviewCriteria)
        .where(and(eq(reviewCriteria.reviewId, review.id), eq(reviewCriteria.kind, kind)));
      const taken = new Set(existing.map((e) => e.code.toLowerCase()));
      let pos = existing.reduce((max, e) => Math.max(max, e.position + 1), 0);
      for (const item of parseMultilineProtocolItems(usable.get(key)!, prefix)) {
        let code = item.code;
        let n = 1;
        while (taken.has(code.toLowerCase())) {
          code = `${prefix}${n++}`;
        }
        taken.add(code.toLowerCase());
        await tx.insert(reviewCriteria).values({
          reviewId: review.id,
          kind,
          code,
          description: item.text,
          applicability: "Both stages",
          position: pos++,
        });
      }
      appliedSections.push(`${kind} criteria`);
    }

    if (review.protocolLockedAt) {
      await tx.insert(reviewProtocolChanges).values({
        reviewId: review.id,
        section: "Protocol import",
        whatChanged: `Applied verified imported fields: ${appliedSections.join(", ") || "none"}`,
        rationale,
        changedById: ctx.user.id,
      });
    }

    await tx
      .update(reviewProtocolImports)
      .set({ status: "applied", updatedAt: new Date() })
      .where(and(eq(reviewProtocolImports.id, session.id), eq(reviewProtocolImports.tenantId, ctx.tenant.id)));

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `applied verified protocol import to ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshProtocolPaths(ctx.basePath, review.id);
  return {
    success: "Verified protocol fields applied. Review the Protocol Readiness checklist before locking separately.",
  };
}

export async function discardProtocolImport(formData: FormData): Promise<FormState> {
  const { ctx, access } = await requireReviewAccess(formData, { actionLabel: "discard protocol import" });
  const { review } = access;
  const blocked = getEditableGuard(!!review.protocolLockedAt, access.canManage, ctx.user, ctx.tenant.id);
  if (blocked) return blocked;

  const importId = String(formData.get("importId") ?? "");
  const [deleted] = await db
    .delete(reviewProtocolImports)
    .where(
      and(
        eq(reviewProtocolImports.id, importId),
        eq(reviewProtocolImports.tenantId, ctx.tenant.id),
        eq(reviewProtocolImports.reviewId, review.id),
      ),
    )
    .returning({ filePath: reviewProtocolImports.filePath });
  if (!deleted) return { message: "Import session not found." };
  if (deleted.filePath) await deleteFile(deleted.filePath);

  refreshProtocolPaths(ctx.basePath, review.id);
  return { success: "Import draft discarded" };
}
