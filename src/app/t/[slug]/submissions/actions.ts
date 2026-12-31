// =============================================================
// SUBMISSION ACTIONS — strictly tenant-scoped.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, count, eq, isNotNull, max } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "@/db";
import {
  comments,
  DECISIONS,
  groupMembers,
  manuscriptVersions,
  projects,
  reviewDecisions,
  submissionAuthors,
  submissions,
  tenantMemberships,
  users,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { requireTenantAccess, toTenantScope } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant-core";
import { getEffectiveGroupPermissions } from "@/lib/rbac";
import type { FormState } from "@/lib/form-state";
import { notify } from "@/lib/notify";
import {
  ACTION_LABEL,
  DECISION_LABEL,
  PIPELINE_ACTIONS,
  SUBMISSION_STATUS_LABEL,
  checkAction,
  statusAfterDecision,
  type SubmissionStatus,
} from "@/lib/pipeline";
import { rateLimit } from "@/lib/rate-limit";
import { parseDateInput } from "@/lib/dates";
import { researchDestination } from "@/lib/drive-policy";
import { claimDriveFile, registeredDriveFile } from "@/lib/research-drive";
import { isResearchDriveKey, MAX_RESEARCH_UPLOAD } from "@/lib/storage-drive-key";
import { deleteFile, inspectFile, removeFolder, saveFile } from "@/lib/storage";
import { MAX_PDF_BYTES, safeFileName, tenantUploadPrefix } from "@/lib/uploads";
import {
  filterValidTenantUsers,
  getAuthorIds,
  getPipelineState,
  getTenantSubmissionAccess,
  isTenantVenue,
} from "@/lib/submissions";
import { denyAccess } from "@/lib/security-log";

function refresh(basePath: string, submissionId?: string) {
  revalidatePath(`${basePath}/submissions`);
  if (submissionId) revalidatePath(`${basePath}/submissions/${submissionId}`);
  revalidatePath(`${basePath}/venues`);
  revalidatePath(`${basePath}/dashboard`);
}

async function loadSubmission(formData: FormData) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantSubmissionAccess(ctx, String(formData.get("submissionId") ?? ""));
  if (!access) notFound();
  if (!access.canView) return denyAccess(ctx.user, "view submission", ctx.tenant.id);
  return { ctx, ...access };
}

const DetailsSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(300, "Keep the title under 300 characters"),
  abstract: z.string().trim().max(5000, "Keep the abstract under 5000 characters"),
  projectId: z.string().max(100),
  venueId: z.string().max(100),
  researchArea: z.string().max(60),
});

function readDetails(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    abstract: String(formData.get("abstract") ?? ""),
    projectId: String(formData.get("projectId") ?? ""),
    venueId: String(formData.get("venueId") ?? ""),
    researchArea: String(formData.get("researchArea") ?? ""),
  };
}

async function checkRefs(
  ctx: TenantContext,
  groupId: string,
  d: { projectId: string; venueId: string; researchArea: string },
  coAuthorIds: string[],
  currentArea?: string | null,
) {
  const errors: Record<string, string[]> = {};
  if (d.researchArea && d.researchArea !== currentArea && !ctx.tenant.researchAreas.includes(d.researchArea)) {
    errors.researchArea = ["Choose a research area from the list"];
  }
  if (d.projectId) {
    const [p] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, d.projectId), eq(projects.tenantId, ctx.tenant.id), eq(projects.groupId, groupId)));
    if (!p) errors.projectId = ["Choose a project from this group"];
  }
  if (d.venueId) {
    if (!(await isTenantVenue(ctx.tenant.id, d.venueId))) {
      errors.venueId = ["Choose a venue from this workspace"];
    }
  }
  if (coAuthorIds.length) {
    const validTenantIds = new Set(await filterValidTenantUsers(ctx.tenant.id, coAuthorIds));
    const members = await db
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
      .where(eq(groupMembers.groupId, groupId));
    const inGroup = new Set(members.map((m) => m.userId));
    if (coAuthorIds.some((id) => !validTenantIds.has(id) || !inGroup.has(id))) {
      errors.coAuthorIds = ["Co-authors must be active members of the group"];
    }
  }
  return Object.keys(errors).length ? errors : null;
}

// ---------------- CREATE ----------------

export async function createSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const groupId = String(formData.get("groupId") ?? "");
  const values = { ...readDetails(formData), groupId };
  const coAuthorIds = [...new Set(formData.getAll("coAuthorIds").map(String))].filter((id) => id !== ctx.user.id);

  // Members with create_submissions + view_group on a group in THIS tenant can start a paper in it
  const resolved = await getEffectiveGroupPermissions(toTenantScope(ctx), groupId);
  const allowedGroup = resolved.exists && resolved.permissions.has("view_group") && resolved.permissions.has("create_submissions");
  const parsed = DetailsSchema.safeParse(values);
  if (!parsed.success || !allowedGroup) {
    const errors: Record<string, string[] | undefined> = parsed.success ? {} : z.flattenError(parsed.error).fieldErrors;
    if (!allowedGroup) errors.groupId = ["You don't have permission to create submissions in this group"];
    return { errors, values };
  }
  const d = parsed.data;
  const refErrors = await checkRefs(ctx, groupId, d, coAuthorIds);
  if (refErrors) return { errors: refErrors, values };

  const id = await db.transaction(async (tx) => {
    const [s] = await tx
      .insert(submissions)
      .values({
        tenantId: ctx.tenant.id,
        groupId,
        projectId: d.projectId || null,
        venueId: d.venueId || null,
        researchArea: d.researchArea || null,
        title: d.title,
        abstract: d.abstract || null,
        correspondingAuthorId: ctx.user.id,
      })
      .returning({ id: submissions.id });
    await tx.insert(submissionAuthors).values(
      [ctx.user.id, ...coAuthorIds].map((userId, i) => ({ submissionId: s.id, userId, authorOrder: i + 1 })),
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `started paper "${d.title}"`,
        entityType: "submission",
        entityId: s.id,
        groupId,
        projectId: d.projectId || null,
      },
      tx,
    );
    return s.id;
  });

  refresh(ctx.basePath);
  redirect(`${ctx.basePath}/submissions/${id}`);
}

// ---------------- EDIT DETAILS ----------------

export async function updateSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, submission, canEdit, isManager } = await loadSubmission(formData);
  const stageEditable =
    submission.status === "drafting" ||
    submission.status === "internal_review" ||
    submission.status === "revision";
  if (!canEdit || (!stageEditable && !isManager)) {
    return isManager || canEdit
      ? { message: "Details can only be changed while drafting, in internal review, or revising." }
      : denyAccess(ctx.user, "edit submission", ctx.tenant.id);
  }

  const values = {
    ...readDetails(formData),
    doi: String(formData.get("doi") ?? ""),
    submittedAt: String(formData.get("submittedAt") ?? ""),
  };
  const coAuthorIds = [...new Set(formData.getAll("coAuthorIds").map(String))].filter(
    (id) => id !== submission.correspondingAuthorId,
  );
  const parsed = DetailsSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const refErrors = await checkRefs(ctx, submission.groupId, d, coAuthorIds, submission.researchArea);
  if (refErrors) return { errors: refErrors, values };

  const extraErrors: Record<string, string[]> = {};
  let doiPatch: { doi?: string | null } = {};
  if (submission.status === "published" && formData.has("doi")) {
    const trimmedDoi = values.doi.trim();
    if (trimmedDoi) {
      const checked = DoiSchema.safeParse(trimmedDoi);
      if (!checked.success) extraErrors.doi = [checked.error.issues[0].message];
      else doiPatch = { doi: checked.data };
    } else {
      doiPatch = { doi: null };
    }
  }
  let submittedAtPatch: { submittedAt?: Date | null } = {};
  const canEditSubmittedAt =
    submission.submittedAt !== null ||
    submission.status === "submitted" ||
    submission.status === "under_review" ||
    submission.status === "revision" ||
    submission.status === "accepted" ||
    submission.status === "published";
  if (canEditSubmittedAt && formData.has("submittedAt")) {
    const rawDate = values.submittedAt.trim();
    if (rawDate) {
      const parsedDate = parseDateInput(rawDate);
      if (!parsedDate) extraErrors.submittedAt = ["Enter a valid date"];
      else submittedAtPatch = { submittedAt: parsedDate };
    } else {
      submittedAtPatch = { submittedAt: null };
    }
  }
  if (Object.keys(extraErrors).length) return { errors: extraErrors, values };

  const venueChanged = (d.venueId || null) !== submission.venueId;
  await db.transaction(async (tx) => {
    await tx
      .update(submissions)
      .set({
        title: d.title,
        abstract: d.abstract || null,
        projectId: d.projectId || null,
        venueId: d.venueId || null,
        researchArea: d.researchArea || null,
        ...doiPatch,
        ...submittedAtPatch,
        ...(venueChanged && { approvedById: null, approvedAt: null }),
      })
      .where(and(eq(submissions.id, submission.id), eq(submissions.tenantId, ctx.tenant.id)));
    await tx.delete(submissionAuthors).where(eq(submissionAuthors.submissionId, submission.id));
    await tx.insert(submissionAuthors).values(
      [submission.correspondingAuthorId, ...coAuthorIds].map((userId, i) => ({
        submissionId: submission.id,
        userId,
        authorOrder: i + 1,
      })),
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action:
          venueChanged && submission.approvedById
            ? `edited paper "${d.title}" (venue changed, approval cleared)`
            : `edited paper "${d.title}"`,
        entityType: "submission",
        entityId: submission.id,
        groupId: submission.groupId,
        projectId: d.projectId || null,
      },
      tx,
    );
  });

  refresh(ctx.basePath, submission.id);
  revalidatePath(`${ctx.basePath}/groups/${submission.groupId}`);
  return {
    success: venueChanged && submission.approvedById ? "Saved. The venue changed, so approval was cleared." : "Saved",
  };
}

// ---------------- DELETE SUBMISSION ----------------

export async function deleteSubmission(formData: FormData): Promise<FormState> {
  const { ctx, submission, isManager } = await loadSubmission(formData);
  const canDelete = isManager || (submission.correspondingAuthorId === ctx.user.id && submission.status === "drafting");
  if (!canDelete) return denyAccess(ctx.user, "delete submission", ctx.tenant.id);

  await db.transaction(async (tx) => {
    await tx.delete(comments).where(eq(comments.submissionId, submission.id));
    await tx
      .delete(submissions)
      .where(and(eq(submissions.id, submission.id), eq(submissions.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted paper "${submission.title}"`,
        entityType: "submission",
        entityId: submission.id,
        groupId: submission.groupId,
        projectId: submission.projectId,
      },
      tx,
    );
  });

  await removeFolder(tenantUploadPrefix(ctx.tenant.id, submission.id));
  refresh(ctx.basePath);
  revalidatePath(`${ctx.basePath}/groups/${submission.groupId}`);
  redirect(`${ctx.basePath}/submissions`);
}

// ---------------- UPLOAD A MANUSCRIPT VERSION ----------------

const NoteSchema = z.string().trim().max(500, "Keep the note under 500 characters");
const FileNameSchema = z.string().trim().min(1).max(200);

async function loadUploadTarget(formData: FormData) {
  const loaded = await loadSubmission(formData);
  if (!loaded.canEdit) return denyAccess(loaded.ctx.user, "upload to submission", loaded.ctx.tenant.id);
  return loaded;
}

async function addVersionRow(
  ctx: TenantContext,
  submission: { id: string; title: string; groupId: string; projectId: string | null },
  supervisorId: string,
  file: { key: (version: number) => Promise<string>; fileName: string; note: string; connectionId?: string },
): Promise<{ version: number; approvalCleared: boolean } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [last] = await db
      .select({ v: max(manuscriptVersions.version) })
      .from(manuscriptVersions)
      .where(eq(manuscriptVersions.submissionId, submission.id));
    const version = (last?.v ?? 0) + 1;
    const key = await file.key(version);
    try {
      return await db.transaction(async (tx) => {
        if (file.connectionId) {
          const destination = await researchDestination(ctx.user.id, ctx.tenant.id, submission.groupId, tx);
          if (destination.type !== "drive" || destination.connection.id !== file.connectionId ||
              !(await claimDriveFile(tx, key, ctx.user.id, file.connectionId))) return null;
        }
        await tx.insert(manuscriptVersions).values({
          submissionId: submission.id,
          version,
          fileName: file.fileName,
          filePath: key,
          note: file.note || null,
          uploadedById: ctx.user.id,
        });
        await logActivity(
          {
            tenantId: ctx.tenant.id,
            actorId: ctx.user.id,
            action: `uploaded v${version} of "${submission.title}"`,
            entityType: "submission",
            entityId: submission.id,
            groupId: submission.groupId,
            projectId: submission.projectId,
          },
          tx,
        );
        const cleared = await tx
          .update(submissions)
          .set({ approvedById: null, approvedAt: null })
          .where(
            and(
              eq(submissions.id, submission.id),
              eq(submissions.tenantId, ctx.tenant.id),
              eq(submissions.status, "internal_review"),
              isNotNull(submissions.approvedById),
            ),
          )
          .returning({ id: submissions.id });
        if (cleared.length) {
          await logActivity(
            {
              tenantId: ctx.tenant.id,
              actorId: ctx.user.id,
              action: `uploaded a new version, so the approval of "${submission.title}" was cleared`,
              entityType: "submission",
              entityId: submission.id,
              groupId: submission.groupId,
              projectId: submission.projectId,
            },
            tx,
          );
          await notify(
            {
              tenantId: ctx.tenant.id,
              tenantName: ctx.tenant.name,
              userIds: [supervisorId],
              message: `A new version of "${submission.title}" was uploaded after your approval. Please review it again.`,
              link: `${ctx.basePath}/submissions/${submission.id}`,
              actorId: ctx.user.id,
            },
            tx,
          );
        }
        return { version, approvalCleared: cleared.length > 0 };
      });
    } catch (err) {
      if (!String(err).includes("UNIQUE")) throw err;
    }
  }
  throw new Error("Could not pick a version number");
}

function uploadedMessage({ version, approvalCleared }: { version: number; approvalCleared: boolean }) {
  return approvalCleared
    ? `Version ${version} uploaded. The approval was cleared: the supervisor must approve this new version.`
    : `Version ${version} uploaded`;
}

export async function uploadVersion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, submission, group } = await loadUploadTarget(formData);
  if (submission.status === "published") return { message: "This paper is published; no more versions can be added." };

  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, submission.groupId);
  if (destination.type !== "legacy") return { message: "Reload to upload using Google Drive." };

  const note = NoteSchema.safeParse(formData.get("note") ?? "");
  const file = formData.get("file");
  const values = { note: String(formData.get("note") ?? "") };
  if (!(file instanceof File) || file.size === 0) return { errors: { file: ["Choose a PDF file"] }, values };
  if (file.size > MAX_PDF_BYTES) return { errors: { file: ["The file is bigger than 20 MB"] }, values };
  if (!note.success) return { errors: { note: [note.error.issues[0].message] }, values };

  const limit = await rateLimit("upload", `register:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message, values };

  const isPdfType = file.type === "application/pdf" && /\.pdf$/i.test(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const magic = new TextDecoder().decode(bytes.slice(0, 4));
  if (!isPdfType || magic !== "%PDF") return { errors: { file: ["Only PDF files can be uploaded"] }, values };

  const added = await addVersionRow(ctx, submission, group.supervisorId, {
    fileName: file.name.slice(0, 200),
    note: note.data,
    key: async (v) => {
      const key = `${tenantUploadPrefix(ctx.tenant.id, submission.id)}v${v}-${safeFileName(file.name)}.pdf`;
      await saveFile(key, bytes);
      return key;
    },
  });

  refresh(ctx.basePath, submission.id);
  return added ? { success: uploadedMessage(added) } : { message: "The upload was already registered or storage settings changed." };
}

export async function registerUploadedVersion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, submission, group } = await loadUploadTarget(formData);
  const pathname = String(formData.get("pathname") ?? "");
  const values = { note: String(formData.get("note") ?? "") };
  const prefix = tenantUploadPrefix(ctx.tenant.id, submission.id);
  const insideFolder = pathname.startsWith(prefix) && /^[a-z0-9._-]{1,120}$/i.test(pathname.slice(prefix.length));
  if (!insideFolder) return { message: "That upload doesn't belong to this submission." };
  const [already] = await db
    .select({ id: manuscriptVersions.id })
    .from(manuscriptVersions)
    .where(eq(manuscriptVersions.filePath, pathname));
  if (already) return { message: "This file was already added." };

  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, submission.groupId);
  if (destination.type === "unavailable") return { message: destination.message };
  const isDrive = isResearchDriveKey(pathname);
  const connectionId = destination.type === "drive" ? destination.connection.id : undefined;
  if (isDrive !== !!connectionId) return { message: "Storage settings changed. Reload before uploading." };
  if (connectionId && !(await registeredDriveFile(pathname, ctx.user.id, connectionId))) {
    return { message: "This Drive upload is unavailable." };
  }

  const fail = async (message: string) => {
    if (!isDrive) await deleteFile(pathname);
    return { message, values };
  };

  if (submission.status === "published") return fail("This paper is published; no more versions can be added.");
  const limit = await rateLimit("upload", `register:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return fail(limit.message);

  const note = NoteSchema.safeParse(formData.get("note") ?? "");
  const fileName = FileNameSchema.safeParse(formData.get("fileName") ?? "");
  if (!note.success) return fail(note.error.issues[0].message);
  if (!fileName.success) return fail("The file needs a name.");

  const info = await inspectFile(pathname, 4);
  if (!info) return { message: "The upload didn't arrive. Please try again.", values };
  if (info.size > (isDrive ? MAX_RESEARCH_UPLOAD : MAX_PDF_BYTES)) return fail("The file exceeds the upload limit.");
  if (new TextDecoder().decode(info.firstBytes) !== "%PDF") return fail("Only PDF files can be uploaded.");

  const added = await addVersionRow(ctx, submission, group.supervisorId, {
    fileName: fileName.data,
    note: note.data,
    key: async () => pathname,
    connectionId,
  });

  refresh(ctx.basePath, submission.id);
  return added ? { success: uploadedMessage(added) } : { message: "The upload was already registered or storage settings changed." };
}

// ---------------- EDIT / DELETE MANUSCRIPT VERSIONS ----------------

export async function updateVersionNote(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, submission } = await loadUploadTarget(formData);
  const versionId = String(formData.get("versionId") ?? "");
  const values = { note: String(formData.get("note") ?? "") };
  const note = NoteSchema.safeParse(values.note);
  if (!note.success) return { errors: { note: [note.error.issues[0].message] }, values };

  const updated = await db
    .update(manuscriptVersions)
    .set({ note: note.data || null })
    .where(and(eq(manuscriptVersions.id, versionId), eq(manuscriptVersions.submissionId, submission.id)))
    .returning({ version: manuscriptVersions.version });
  if (!updated.length) return { message: "That version doesn't exist.", values };

  refresh(ctx.basePath, submission.id);
  return { success: `Updated note for v${updated[0].version}` };
}

export async function deleteManuscriptVersion(formData: FormData): Promise<FormState> {
  const { ctx, submission, canEdit, isManager } = await loadSubmission(formData);
  if (!canEdit) return denyAccess(ctx.user, "delete manuscript version", ctx.tenant.id);
  if (submission.status === "published") return { message: "Published papers cannot have versions deleted." };

  const versionId = String(formData.get("versionId") ?? "");
  const [version] = await db
    .select()
    .from(manuscriptVersions)
    .where(and(eq(manuscriptVersions.id, versionId), eq(manuscriptVersions.submissionId, submission.id)));
  if (!version) return { message: "That version doesn't exist." };
  if (!isManager && version.uploadedById !== ctx.user.id) {
    return denyAccess(ctx.user, "delete manuscript version", ctx.tenant.id);
  }

  const [{ n, latest }] = await db
    .select({ n: count(), latest: max(manuscriptVersions.version) })
    .from(manuscriptVersions)
    .where(eq(manuscriptVersions.submissionId, submission.id));
  if (n <= 1 && submission.status !== "drafting") {
    return { message: "Can't delete the only manuscript version after leaving drafting." };
  }

  const wasLatest = version.version === latest;
  await db.transaction(async (tx) => {
    await tx
      .delete(manuscriptVersions)
      .where(and(eq(manuscriptVersions.id, version.id), eq(manuscriptVersions.submissionId, submission.id)));
    if (wasLatest && submission.status === "internal_review" && submission.approvedById) {
      await tx
        .update(submissions)
        .set({ approvedById: null, approvedAt: null })
        .where(and(eq(submissions.id, submission.id), eq(submissions.tenantId, ctx.tenant.id)));
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `deleted v${version.version} of "${submission.title}" (approval cleared)`,
          entityType: "submission",
          entityId: submission.id,
          groupId: submission.groupId,
          projectId: submission.projectId,
        },
        tx,
      );
    } else {
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `deleted v${version.version} of "${submission.title}"`,
          entityType: "submission",
          entityId: submission.id,
          groupId: submission.groupId,
          projectId: submission.projectId,
        },
        tx,
      );
    }
  });

  await deleteFile(version.filePath);
  refresh(ctx.basePath, submission.id);
  return { success: `Deleted v${version.version}` };
}

// ---------------- PIPELINE (status changes) ----------------

const ActionSchema = z.enum(PIPELINE_ACTIONS);
const CommentSchema = z.string().trim().min(1, "Explain what needs to change").max(2000, "Keep it under 2,000 characters");
const DecisionSchema = z.enum(DECISIONS, "Choose the decision you received");
const ReviewerCommentsSchema = z.string().trim().max(10000, "Keep reviewer comments under 10,000 characters");
const DoiSchema = z
  .string()
  .trim()
  .regex(/^10\.\d{4,9}\/\S+$/, "Enter a DOI like 10.1109/ACCESS.2027.123456");

export async function runPipelineAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, submission, group, isAuthor, isManager } = await loadSubmission(formData);
  const action = ActionSchema.safeParse(formData.get("action"));
  if (!action.success) return { message: "Unknown action." };

  const state = await getPipelineState(submission);
  const reason = checkAction(state, { isAuthor, isManager }, action.data);
  if (reason) return { message: reason };

  const values = {
    comment: String(formData.get("comment") ?? ""),
    decision: String(formData.get("decision") ?? ""),
    reviewerComments: String(formData.get("reviewerComments") ?? ""),
    doi: String(formData.get("doi") ?? ""),
  };
  const authors = await getAuthorIds(submission.id);
  const title = submission.title;
  const link = `${ctx.basePath}/submissions/${submission.id}`;

  let to: SubmissionStatus = submission.status;
  let changes: Partial<typeof submissions.$inferInsert> = {};
  let message: { userIds: string[]; text: string } | null = null;
  let extra: ((tx: Tx) => Promise<void>) | null = null;
  let logText = ACTION_LABEL[action.data].toLowerCase();

  switch (action.data) {
    case "send_for_review":
      to = "internal_review";
      message = { userIds: [group.supervisorId], text: `${ctx.user.name} sent "${title}" for internal review` };
      logText = "sent the paper for internal review";
      break;
    case "approve":
      if (formData.get("version") !== String(state.latestVersion)) {
        return { message: "A new version was uploaded since you opened this page. Refresh the page and check it before approving." };
      }
      changes = { approvedById: ctx.user.id, approvedAt: new Date() };
      message = { userIds: authors, text: `${ctx.user.name} approved "${title}" for submission` };
      logText = "approved the paper for submission";
      break;
    case "request_changes": {
      const comment = CommentSchema.safeParse(values.comment);
      if (!comment.success) return { errors: { comment: [comment.error.issues[0].message] }, values };
      to = "drafting";
      changes = { approvedById: null, approvedAt: null };
      extra = async (tx) => {
        await tx
          .insert(comments)
          .values({ authorId: ctx.user.id, submissionId: submission.id, body: `Changes requested: ${comment.data}` });
      };
      message = { userIds: authors, text: `${ctx.user.name} requested changes on "${title}"` };
      logText = "requested changes on the paper";
      break;
    }
    case "mark_submitted":
      to = "submitted";
      changes = { submittedAt: new Date() };
      message = { userIds: [...authors, group.supervisorId], text: `"${title}" was submitted` };
      logText = "marked the paper as submitted";
      break;
    case "mark_under_review":
      to = "under_review";
      logText = "marked the paper as under review";
      break;
    case "record_decision": {
      const decision = DecisionSchema.safeParse(values.decision);
      const reviewerComments = ReviewerCommentsSchema.safeParse(values.reviewerComments);
      const rawReceivedAt = String(formData.get("receivedAt") ?? "").trim();
      const receivedAt = rawReceivedAt ? parseDateInput(rawReceivedAt) : new Date();
      if (!decision.success) return { errors: { decision: [decision.error.issues[0].message] }, values };
      if (!reviewerComments.success) return { errors: { reviewerComments: [reviewerComments.error.issues[0].message] }, values };
      if (rawReceivedAt && !receivedAt) return { errors: { receivedAt: ["Enter a valid date"] }, values };
      to = statusAfterDecision(decision.data);
      const [{ n }] = await db.select({ n: count() }).from(reviewDecisions).where(eq(reviewDecisions.submissionId, submission.id));
      extra = async (tx) => {
        await tx.insert(reviewDecisions).values({
          submissionId: submission.id,
          round: n + 1,
          decision: decision.data,
          reviewerComments: reviewerComments.data || null,
          receivedAt: receivedAt ?? new Date(),
          latestVersion: state.latestVersion,
        });
      };
      message = {
        userIds: [...authors, group.supervisorId],
        text: `Decision on "${title}": ${DECISION_LABEL[decision.data]}`,
      };
      logText = `recorded a decision (${DECISION_LABEL[decision.data]}, round ${n + 1})`;
      break;
    }
    case "resubmit":
      to = "under_review";
      logText = "resubmitted the revised paper";
      break;
    case "mark_published": {
      const doi = DoiSchema.safeParse(values.doi);
      if (!doi.success) return { errors: { doi: [doi.error.issues[0].message] }, values };
      to = "published";
      changes = { doi: doi.data };
      message = { userIds: [...authors, group.supervisorId], text: `"${title}" was published 🎉` };
      logText = "marked the paper as published";
      break;
    }
    case "start_over":
      to = "drafting";
      changes = { approvedById: null, approvedAt: null, submittedAt: null };
      logText = "started over for another venue";
      break;
  }

  const moved = await db.transaction(async (tx) => {
    const updated = await tx
      .update(submissions)
      .set({ status: to, ...changes })
      .where(
        and(
          eq(submissions.id, submission.id),
          eq(submissions.tenantId, ctx.tenant.id),
          eq(submissions.status, submission.status),
          action.data === "mark_submitted" ? isNotNull(submissions.approvedById) : undefined,
        ),
      )
      .returning({ id: submissions.id });
    if (!updated.length) return false;
    if (extra) await extra(tx);
    if (message) {
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: message.userIds,
          message: message.text,
          link,
          actorId: ctx.user.id,
          kind: to === "internal_review" ? "review" : "status",
        },
        tx,
      );
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${logText}: "${title}"`,
        entityType: "submission",
        entityId: submission.id,
        groupId: submission.groupId,
        projectId: submission.projectId,
      },
      tx,
    );
    return true;
  });
  if (!moved) return { message: "Someone changed this paper a moment ago. Refresh the page and try again." };

  refresh(ctx.basePath, submission.id);
  return { success: to !== submission.status ? `Moved to ${SUBMISSION_STATUS_LABEL[to]}` : "Done" };
}

// ---------------- EDIT / DELETE REVIEW DECISIONS ----------------

export async function updateReviewDecision(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, submission, canEdit } = await loadSubmission(formData);
  if (!canEdit) return denyAccess(ctx.user, "edit review decision", ctx.tenant.id);

  const decisionId = String(formData.get("decisionId") ?? "");
  const [existing] = await db
    .select()
    .from(reviewDecisions)
    .where(and(eq(reviewDecisions.id, decisionId), eq(reviewDecisions.submissionId, submission.id)));
  if (!existing) return { message: "That decision doesn't exist." };

  const values = {
    decision: String(formData.get("decision") ?? ""),
    reviewerComments: String(formData.get("reviewerComments") ?? ""),
    receivedAt: String(formData.get("receivedAt") ?? ""),
  };
  const decision = DecisionSchema.safeParse(values.decision);
  const reviewerComments = ReviewerCommentsSchema.safeParse(values.reviewerComments);
  const rawReceivedAt = values.receivedAt.trim();
  const receivedAt = rawReceivedAt ? parseDateInput(rawReceivedAt) : existing.receivedAt;
  if (!decision.success) return { errors: { decision: [decision.error.issues[0].message] }, values };
  if (!reviewerComments.success) return { errors: { reviewerComments: [reviewerComments.error.issues[0].message] }, values };
  if (rawReceivedAt && !receivedAt) return { errors: { receivedAt: ["Enter a valid date"] }, values };

  const [{ latestRound }] = await db
    .select({ latestRound: max(reviewDecisions.round) })
    .from(reviewDecisions)
    .where(eq(reviewDecisions.submissionId, submission.id));
  const oldTarget = statusAfterDecision(existing.decision);
  const newTarget = statusAfterDecision(decision.data);
  const syncStatus =
    existing.round === latestRound &&
    submission.status !== "published" &&
    submission.status === oldTarget &&
    newTarget !== oldTarget;

  await db.transaction(async (tx) => {
    await tx
      .update(reviewDecisions)
      .set({
        decision: decision.data,
        reviewerComments: reviewerComments.data || null,
        receivedAt: receivedAt ?? existing.receivedAt,
      })
      .where(and(eq(reviewDecisions.id, existing.id), eq(reviewDecisions.submissionId, submission.id)));
    if (syncStatus) {
      await tx
        .update(submissions)
        .set({ status: newTarget })
        .where(and(eq(submissions.id, submission.id), eq(submissions.tenantId, ctx.tenant.id)));
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `edited review decision (round ${existing.round}: ${DECISION_LABEL[decision.data]}) on "${submission.title}"`,
        entityType: "submission",
        entityId: submission.id,
        groupId: submission.groupId,
        projectId: submission.projectId,
      },
      tx,
    );
  });

  refresh(ctx.basePath, submission.id);
  return { success: syncStatus ? `Decision updated. Moved to ${SUBMISSION_STATUS_LABEL[newTarget]}.` : "Decision updated" };
}

export async function deleteReviewDecision(formData: FormData): Promise<FormState> {
  const { ctx, submission, isManager } = await loadSubmission(formData);
  if (!isManager) return denyAccess(ctx.user, "delete review decision", ctx.tenant.id);

  const decisionId = String(formData.get("decisionId") ?? "");
  const [existing] = await db
    .select()
    .from(reviewDecisions)
    .where(and(eq(reviewDecisions.id, decisionId), eq(reviewDecisions.submissionId, submission.id)));
  if (!existing) return { message: "That decision doesn't exist." };

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewDecisions)
      .where(and(eq(reviewDecisions.id, existing.id), eq(reviewDecisions.submissionId, submission.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted review decision (round ${existing.round}) on "${submission.title}"`,
        entityType: "submission",
        entityId: submission.id,
        groupId: submission.groupId,
        projectId: submission.projectId,
      },
      tx,
    );
  });

  refresh(ctx.basePath, submission.id);
  return { success: `Deleted round ${existing.round}` };
}
