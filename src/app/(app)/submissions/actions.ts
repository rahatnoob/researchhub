// =============================================================
// SUBMISSION ACTIONS
//   createSubmission  – any group member starts a paper
//   updateSubmission  – authors/managers edit details (drafting or revision only)
//   uploadVersion     – authors/managers upload a PDF (v1, v2, ...)
//   runPipelineAction – every status change, checked by src/lib/pipeline.ts
// Every action re-checks permissions here on the server.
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
  venues,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { requireUser } from "@/lib/auth";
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
import { getSettings } from "@/lib/settings";
import { deleteFile, inspectFile, saveFile } from "@/lib/storage";
import { MAX_PDF_BYTES, safeFileName, uploadPrefix } from "@/lib/uploads";
import { getAuthorIds, getPipelineState, getSubmissionAccess } from "@/lib/submissions";
import { denyAccess } from "@/lib/security-log";

function refresh(submissionId?: string) {
  revalidatePath("/submissions");
  if (submissionId) revalidatePath(`/submissions/${submissionId}`);
  revalidatePath("/venues");
  revalidatePath("/dashboard");
}

// Load a submission named in the form; unknown → 404, can't see it → /forbidden
async function loadSubmission(formData: FormData) {
  const user = await requireUser();
  const access = await getSubmissionAccess(user, String(formData.get("submissionId") ?? ""));
  if (!access) notFound();
  if (!access.canView) return denyAccess(user, "view submission");
  return { user, ...access };
}

// ---------------- shared field checks ----------------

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

// The project must belong to the group, the venue must exist, and
// co-authors must be members of the group. Returns field errors or null.
async function checkRefs(
  groupId: string,
  d: { projectId: string; venueId: string; researchArea: string },
  coAuthorIds: string[],
  currentArea?: string | null,
) {
  const errors: Record<string, string[]> = {};
  // Blank, the paper's current area, or one from the admin's list
  if (d.researchArea && d.researchArea !== currentArea && !(await getSettings()).researchAreas.includes(d.researchArea)) {
    errors.researchArea = ["Choose a research area from the list"];
  }
  if (d.projectId) {
    const [p] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, d.projectId), eq(projects.groupId, groupId)));
    if (!p) errors.projectId = ["Choose a project from this group"];
  }
  if (d.venueId) {
    const [v] = await db.select({ id: venues.id }).from(venues).where(eq(venues.id, d.venueId));
    if (!v) errors.venueId = ["Choose a venue from the list"];
  }
  if (coAuthorIds.length) {
    const members = await db.select({ userId: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
    const inGroup = new Set(members.map((m) => m.userId));
    if (coAuthorIds.some((id) => !inGroup.has(id))) errors.coAuthorIds = ["Co-authors must be members of the group"];
  }
  return Object.keys(errors).length ? errors : null;
}

// ---------------- CREATE ----------------

export async function createSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const values = { ...readDetails(formData), groupId };
  const coAuthorIds = [...new Set(formData.getAll("coAuthorIds").map(String))].filter((id) => id !== user.id);

  // Only members of the group can start a paper in it
  const [membership] = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, user.id)));
  const parsed = DetailsSchema.safeParse(values);
  if (!parsed.success || !membership) {
    const errors: Record<string, string[] | undefined> = parsed.success ? {} : z.flattenError(parsed.error).fieldErrors;
    if (!membership) errors.groupId = ["Choose one of your groups"];
    return { errors, values };
  }
  const d = parsed.data;
  const refErrors = await checkRefs(groupId, d, coAuthorIds);
  if (refErrors) return { errors: refErrors, values };

  const id = await db.transaction(async (tx) => {
    const [s] = await tx
      .insert(submissions)
      .values({
        groupId,
        projectId: d.projectId || null,
        venueId: d.venueId || null,
        researchArea: d.researchArea || null,
        title: d.title,
        abstract: d.abstract || null,
        correspondingAuthorId: user.id,
      })
      .returning({ id: submissions.id });
    // The creator is author #1 (and the corresponding author)
    await tx.insert(submissionAuthors).values(
      [user.id, ...coAuthorIds].map((userId, i) => ({ submissionId: s.id, userId, authorOrder: i + 1 })),
    );
    await logActivity(
      { actorId: user.id, action: `started paper "${d.title}"`, entityType: "submission", entityId: s.id, groupId, projectId: d.projectId || null },
      tx,
    );
    return s.id;
  });

  refresh();
  redirect(`/submissions/${id}`);
}

// ---------------- EDIT DETAILS ----------------

export async function updateSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, submission, canEdit } = await loadSubmission(formData);
  if (!canEdit) return denyAccess(user, "edit submission");
  if (submission.status !== "drafting" && submission.status !== "revision") {
    return { message: "Details can only be changed while drafting or revising." };
  }

  const values = readDetails(formData);
  // The venue is reviewing this paper, so it can't be swapped during a revision.
  // The form's field is switched off then, and browsers don't send such fields.
  if (submission.status === "revision") {
    const current = submission.venueId ?? "";
    if (formData.has("venueId") && values.venueId !== current) {
      return { errors: { venueId: ["The venue can't be changed while the paper is in revision"] }, values: { ...values, venueId: current } };
    }
    values.venueId = current;
  }
  const coAuthorIds = [...new Set(formData.getAll("coAuthorIds").map(String))].filter(
    (id) => id !== submission.correspondingAuthorId,
  );
  const parsed = DetailsSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const refErrors = await checkRefs(submission.groupId, d, coAuthorIds, submission.researchArea);
  if (refErrors) return { errors: refErrors, values };

  const venueChanged = (d.venueId || null) !== submission.venueId;
  const saved = await db.transaction(async (tx) => {
    // Only if the paper hasn't moved on since we checked its status above
    const updated = await tx
      .update(submissions)
      .set({
        title: d.title,
        abstract: d.abstract || null,
        projectId: d.projectId || null,
        venueId: d.venueId || null,
        researchArea: d.researchArea || null,
        // A different venue needs a fresh approval from the supervisor
        ...(venueChanged && { approvedById: null, approvedAt: null }),
      })
      .where(and(eq(submissions.id, submission.id), eq(submissions.status, submission.status)))
      .returning({ id: submissions.id });
    if (!updated.length) return false;
    // The corresponding author stays #1; co-authors follow in the order chosen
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
        actorId: user.id,
        action: venueChanged && submission.approvedById ? `edited paper "${d.title}" (venue changed, approval cleared)` : `edited paper "${d.title}"`,
        entityType: "submission",
        entityId: submission.id,
        groupId: submission.groupId,
        projectId: d.projectId || null,
      },
      tx,
    );
    return true;
  });
  if (!saved) return { message: "Someone changed this paper a moment ago. Refresh the page and try again." };

  refresh(submission.id);
  return { success: venueChanged && submission.approvedById ? "Saved. The venue changed, so approval was cleared." : "Saved" };
}

// ---------------- UPLOAD A MANUSCRIPT VERSION ----------------
// Two ways in, depending on where files are stored (src/lib/storage.ts):
//   • local disk (development, tests): the form sends the PDF to uploadVersion
//   • Vercel Blob (live site): the browser uploads the PDF straight to Blob,
//     then calls registerUploadedVersion, which checks the stored file
// Both end in addVersionRow, which picks the version number ON THE SERVER.

const NoteSchema = z.string().trim().max(500, "Keep the note under 500 characters");
const FileNameSchema = z.string().trim().min(1).max(200);

// Who may upload: authors and managers, and never once the paper is Published
async function loadUploadTarget(formData: FormData) {
  const loaded = await loadSubmission(formData);
  if (!loaded.canEdit) return denyAccess(loaded.user, "upload to submission");
  return loaded;
}

// Save the new version's row. The number is "highest so far + 1". If two
// uploads race, the unique index on (submission, version) refuses the
// second insert, and we simply try again with the next number.
// The supervisor's approval is for the PDF they read. So a new version
// uploaded during internal review clears the approval: the supervisor
// must approve the new file before the paper can be marked submitted.
async function addVersionRow(
  user: { id: string },
  submission: { id: string; title: string; groupId: string; projectId: string | null },
  supervisorId: string,
  file: { key: (version: number) => Promise<string>; fileName: string; note: string },
): Promise<{ version: number; approvalCleared: boolean }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const [last] = await db
      .select({ v: max(manuscriptVersions.version) })
      .from(manuscriptVersions)
      .where(eq(manuscriptVersions.submissionId, submission.id));
    const version = (last?.v ?? 0) + 1;
    const key = await file.key(version);
    try {
      return await db.transaction(async (tx) => {
        await tx.insert(manuscriptVersions).values({
          submissionId: submission.id,
          version,
          fileName: file.fileName,
          filePath: key,
          note: file.note || null,
          uploadedById: user.id,
        });
        await logActivity(
          {
            actorId: user.id,
            action: `uploaded v${version} of "${submission.title}"`,
            entityType: "submission",
            entityId: submission.id,
            groupId: submission.groupId,
            projectId: submission.projectId,
          },
          tx,
        );
        // Only an approved paper still in internal review loses its approval
        const cleared = await tx
          .update(submissions)
          .set({ approvedById: null, approvedAt: null })
          .where(
            and(
              eq(submissions.id, submission.id),
              eq(submissions.status, "internal_review"),
              isNotNull(submissions.approvedById),
            ),
          )
          .returning({ id: submissions.id });
        if (cleared.length) {
          await logActivity(
            {
              actorId: user.id,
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
              userIds: [supervisorId],
              message: `A new version of "${submission.title}" was uploaded after your approval. Please review it again.`,
              link: `/submissions/${submission.id}`,
              actorId: user.id,
              groupId: submission.groupId,
            },
            tx,
          );
        }
        return { version, approvalCleared: cleared.length > 0 };
      });
    } catch (err) {
      if (!String(err).includes("UNIQUE")) throw err;
      // someone else took this number a moment ago: loop and take the next one
    }
  }
  throw new Error("Could not pick a version number");
}

// The message after an upload (says so when the approval was cleared)
function uploadedMessage({ version, approvalCleared }: { version: number; approvalCleared: boolean }) {
  return approvalCleared
    ? `Version ${version} uploaded. The approval was cleared: the supervisor must approve this new version.`
    : `Version ${version} uploaded`;
}

export async function uploadVersion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, submission, group } = await loadUploadTarget(formData);
  if (submission.status === "published") return { message: "This paper is published; no more versions can be added." };

  const note = NoteSchema.safeParse(formData.get("note") ?? "");
  const file = formData.get("file");
  const values = { note: String(formData.get("note") ?? "") };
  if (!(file instanceof File) || file.size === 0) return { errors: { file: ["Choose a PDF file"] }, values };
  if (file.size > MAX_PDF_BYTES) return { errors: { file: ["The file is bigger than 20 MB"] }, values };
  if (!note.success) return { errors: { note: [note.error.issues[0].message] }, values };

  // At most 20 uploads per hour per user
  const limit = await rateLimit("upload", `register:${user.id}`, user.id);
  if (!limit.ok) return { message: limit.message, values };

  // Check BOTH what the browser says it is AND the first bytes: every real PDF
  // starts with "%PDF". A text file renamed to .pdf fails the second check.
  const isPdfType = file.type === "application/pdf" && /\.pdf$/i.test(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const magic = new TextDecoder().decode(bytes.slice(0, 4));
  if (!isPdfType || magic !== "%PDF") return { errors: { file: ["Only PDF files can be uploaded"] }, values };

  const added = await addVersionRow(user, submission, group.supervisorId, {
    fileName: file.name.slice(0, 200),
    note: note.data,
    key: async (v) => {
      const key = `${uploadPrefix(submission.id)}v${v}-${safeFileName(file.name)}.pdf`;
      await saveFile(key, bytes);
      return key;
    },
  });

  refresh(submission.id);
  return { success: uploadedMessage(added) };
}

// Blob mode: the PDF is already in the store at `pathname`. Check it really
// is what the upload token allowed, then record it. Any failed check deletes
// the stored file, so nothing unchecked stays behind.
export async function registerUploadedVersion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, submission, group } = await loadUploadTarget(formData);
  const pathname = String(formData.get("pathname") ?? "");
  const values = { note: String(formData.get("note") ?? "") };
  const prefix = uploadPrefix(submission.id);
  // Only ever touch files inside THIS submission's folder
  const insideFolder = pathname.startsWith(prefix) && /^[a-z0-9._-]{1,120}$/i.test(pathname.slice(prefix.length));
  if (!insideFolder) return { message: "That upload doesn't belong to this submission." };
  // A file that's already a version can't be registered (or deleted) again
  const [already] = await db
    .select({ id: manuscriptVersions.id })
    .from(manuscriptVersions)
    .where(eq(manuscriptVersions.filePath, pathname));
  if (already) return { message: "This file was already added." };

  const fail = async (message: string) => {
    await deleteFile(pathname);
    return { message, values };
  };

  if (submission.status === "published") return fail("This paper is published; no more versions can be added.");
  const limit = await rateLimit("upload", `register:${user.id}`, user.id);
  if (!limit.ok) return fail(limit.message);

  const note = NoteSchema.safeParse(formData.get("note") ?? "");
  const fileName = FileNameSchema.safeParse(formData.get("fileName") ?? "");
  if (!note.success) return fail(note.error.issues[0].message);
  if (!fileName.success) return fail("The file needs a name.");

  const info = await inspectFile(pathname, 4);
  if (!info) return { message: "The upload didn't arrive. Please try again.", values };
  if (info.size > MAX_PDF_BYTES) return fail("The file is bigger than 20 MB.");
  if (new TextDecoder().decode(info.firstBytes) !== "%PDF") return fail("Only PDF files can be uploaded.");

  const added = await addVersionRow(user, submission, group.supervisorId, {
    fileName: fileName.data,
    note: note.data,
    key: async () => pathname,
  });

  refresh(submission.id);
  return { success: uploadedMessage(added) };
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
  const { user, submission, group, isAuthor, isManager } = await loadSubmission(formData);
  const action = ActionSchema.safeParse(formData.get("action"));
  if (!action.success) return { message: "Unknown action." };

  // The state machine decides; anything it refuses stops here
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
  const link = `/submissions/${submission.id}`;

  let to: SubmissionStatus = submission.status;
  let changes: Partial<typeof submissions.$inferInsert> = {};
  let message: { userIds: string[]; text: string } | null = null;
  let extra: ((tx: Tx) => Promise<void>) | null = null;
  let logText = ACTION_LABEL[action.data].toLowerCase();

  switch (action.data) {
    case "send_for_review":
      to = "internal_review";
      message = { userIds: [group.supervisorId], text: `${user.name} sent "${title}" for internal review` };
      logText = "sent the paper for internal review";
      break;
    case "approve":
      // The approve button sends the version number the supervisor saw. If a
      // newer PDF arrived since the page loaded, they must look at it first.
      if (formData.get("version") !== String(state.latestVersion)) {
        return { message: "A new version was uploaded since you opened this page. Refresh the page and check it before approving." };
      }
      changes = { approvedById: user.id, approvedAt: new Date() };
      message = { userIds: authors, text: `${user.name} approved "${title}" for submission` };
      logText = "approved the paper for submission";
      break;
    case "request_changes": {
      const comment = CommentSchema.safeParse(values.comment);
      if (!comment.success) return { errors: { comment: [comment.error.issues[0].message] }, values };
      to = "drafting";
      changes = { approvedById: null, approvedAt: null };
      // The request is posted to the comment thread, so everyone can see what to fix
      extra = async (tx) => {
        await tx.insert(comments).values({ authorId: user.id, submissionId: submission.id, body: `Changes requested: ${comment.data}` });
      };
      message = { userIds: authors, text: `${user.name} requested changes on "${title}"` };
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
      if (!decision.success) return { errors: { decision: [decision.error.issues[0].message] }, values };
      if (!reviewerComments.success) return { errors: { reviewerComments: [reviewerComments.error.issues[0].message] }, values };
      to = statusAfterDecision(decision.data);
      const [{ n }] = await db.select({ n: count() }).from(reviewDecisions).where(eq(reviewDecisions.submissionId, submission.id));
      extra = async (tx) => {
        await tx.insert(reviewDecisions).values({
          submissionId: submission.id,
          round: n + 1, // rounds are counted automatically
          decision: decision.data,
          reviewerComments: reviewerComments.data || null,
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
    // Only change it if nobody else changed it since we checked: same status,
    // and (for "mark as submitted" and "resubmit") still approved. Otherwise change nothing.
    const updated = await tx
      .update(submissions)
      .set({ status: to, ...changes })
      .where(
        and(
          eq(submissions.id, submission.id),
          eq(submissions.status, submission.status),
          action.data === "mark_submitted" || action.data === "resubmit" ? isNotNull(submissions.approvedById) : undefined,
        ),
      )
      .returning({ id: submissions.id });
    if (!updated.length) return false;
    if (extra) await extra(tx);
    if (message) {
      // Sent for internal review → the supervisor's review request; anything else is a status change
      await notify({ userIds: message.userIds, message: message.text, link, actorId: user.id, groupId: submission.groupId, kind: to === "internal_review" ? "review" : "status" }, tx);
    }
    await logActivity(
      {
        actorId: user.id,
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

  refresh(submission.id);
  return { success: to !== submission.status ? `Moved to ${SUBMISSION_STATUS_LABEL[to]}` : "Done" };
}
