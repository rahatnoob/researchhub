import { and, count, eq, sum } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { researchDriveFiles, reviewStudies, zoteroFiles } from "@/db/schema";
import { ATTACHMENT_TYPES, TEXT_CHECK_BYTES, detectAttachment, extensionOf, tenantAttachmentPrefix } from "@/lib/attachments";
import { appUrl } from "@/lib/config";
import { decrypt, encrypt } from "@/lib/crypto";
import { researchDestination } from "@/lib/drive-policy";
import { getTenantLibraryAccess } from "@/lib/library";
import { driveOAuth, personalDrive } from "@/lib/personal-drive";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { openDriveUpload, sendDrivePart } from "@/lib/research-drive";
import { getTenantReviewAccess } from "@/lib/reviews";
import { DRIVE_UPLOAD_PART, MAX_RESEARCH_UPLOAD, researchDriveKey } from "@/lib/storage-drive-key";
import { getTenantSubmissionAccess } from "@/lib/submissions";
import { loadTenantTaskAccess } from "@/lib/tasks";
import { getTenantApiAccess, type TenantContext } from "@/lib/tenant";
import { QUOTA } from "@/lib/zotero";
import { tenantStudyPdfPrefix, tenantUploadPrefix } from "@/lib/uploads";

const metadata = z.object({
  kind: z.enum(["attachment", "manuscript", "study", "library"]),
  id: z.string().min(1).max(100),
  studyId: z.string().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(200).refine((value) => !/[\x00-\x1f\x7f/\\]/.test(value)),
  size: z.number().int().positive().max(MAX_RESEARCH_UPLOAD),
});

type Metadata = z.infer<typeof metadata>;
type Ticket = {
  metadata: Metadata;
  userId: string;
  tenantId: string;
  connectionId: string;
  expires: number;
  session: string;
  pathname: string;
  contentType: string;
};

function fail(status: number, error: string) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

function json(value: unknown) {
  return Response.json(value, { headers: { "Cache-Control": "no-store" } });
}

async function uploadTarget(ctx: TenantContext, data: Metadata) {
  const tenantId = ctx.tenant.id;
  if (data.kind === "library") {
    const group = data.id === "personal" ? null : await getTenantLibraryAccess(ctx, data.id);
    if (data.id !== "personal" && !group?.canAdd) return null;
    return { groupId: group?.group.id ?? null, prefix: "zotero/library/" };
  }
  if (data.kind === "attachment") {
    const loaded = await loadTenantTaskAccess(ctx, data.id);
    return loaded?.canView && loaded.canAttach
      ? { groupId: loaded.project.groupId, prefix: tenantAttachmentPrefix(tenantId, loaded.task.id) }
      : null;
  }
  if (data.kind === "manuscript") {
    const access = await getTenantSubmissionAccess(ctx, data.id);
    return access?.canEdit && access.submission.status !== "published"
      ? { groupId: access.submission.groupId, prefix: tenantUploadPrefix(tenantId, access.submission.id) }
      : null;
  }
  const access = await getTenantReviewAccess(ctx, data.id);
  if (!access?.canView || !access.canContribute || !data.studyId) return null;
  const [study] = await db.select().from(reviewStudies).where(and(
    eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, data.id), eq(reviewStudies.id, data.studyId),
  ));
  if (!study || (study.pdfFilePath && study.pdfUploadedById && study.pdfUploadedById !== ctx.user.id && !access.canManage)) return null;
  return { groupId: access.review.groupId, prefix: tenantStudyPdfPrefix(tenantId, access.review.id) + study.id + "/" };
}

async function destinationFor(ctx: TenantContext, metadata: Metadata, groupId: string | null) {
  if (metadata.kind === "library" && groupId === null) {
    const connection = await personalDrive(ctx.user.id);
    if (connection?.sealedToken) return { type: "drive", connection } as const;
    return { type: "unavailable", message: "Connect your individual Google Drive before uploading." } as const;
  }
  return researchDestination(ctx.user.id, ctx.tenant.id, groupId);
}

export async function POST(request: Request, route: RouteContext<"/api/t/[slug]/uploads/drive">) {
  if (request.headers.get("origin") !== appUrl()) return fail(403, "Forbidden");
  const config = driveOAuth();
  if (!config) return fail(503, "Google Drive is unavailable.");
  const { slug } = await route.params;
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return access.response;
  const { ctx } = access;
  const data = metadata.safeParse(await request.json().catch(() => null));
  if (!data.success) return fail(400, "Choose a valid file no larger than 95 MiB.");
  const target = await uploadTarget(ctx, data.data);
  if (!target) return fail(403, "You cannot upload to this record.");
  const limit = await rateLimit("upload", `drive:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);
  const destination = await destinationFor(ctx, data.data, target.groupId);
  if (destination.type === "legacy") return fail(409, "Storage settings changed. Reload before uploading.");
  if (destination.type === "unavailable") return fail(409, destination.message);
  const extension = data.data.kind === "attachment" ? extensionOf(data.data.name) : "pdf";
  if (!extension || (data.data.kind !== "attachment" && !/\.pdf$/i.test(data.data.name))) {
    return fail(400, "That file type is not allowed.");
  }
  const contentType = ATTACHMENT_TYPES[extension].mime;
  try {
    const session = await openDriveUpload(destination.connection, data.data.name, contentType, data.data.size);
    if (!session) return fail(503, "Could not start the Drive upload. Check the connection and available space.");
    const ticket: Ticket = {
      metadata: data.data, userId: ctx.user.id, tenantId: ctx.tenant.id, connectionId: destination.connection.id,
      expires: Date.now() + 30 * 60 * 1000, session, pathname: researchDriveKey(target.prefix, extension), contentType,
    };
    return json({ ticket: encrypt(JSON.stringify(ticket), config.key).toString("base64url") });
  } catch {
    return fail(502, "Could not start the Drive upload.");
  }
}

export async function PUT(request: Request, route: RouteContext<"/api/t/[slug]/uploads/drive">) {
  if (request.headers.get("origin") !== appUrl()) return fail(403, "Forbidden");
  const config = driveOAuth();
  if (!config) return fail(503, "Google Drive is unavailable.");
  const { slug } = await route.params;
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return access.response;
  const { ctx } = access;
  let ticket: Ticket;
  const sealed = request.headers.get("x-upload-ticket") ?? "";
  try {
    if (!sealed || sealed.length > 4096) return fail(400, "Invalid upload ticket.");
    ticket = JSON.parse(decrypt(Buffer.from(sealed, "base64url"), config.key).toString());
  } catch {
    return fail(400, "Invalid upload ticket.");
  }
  if (ticket.userId !== ctx.user.id || ticket.tenantId !== ctx.tenant.id || ticket.expires < Date.now()) {
    return fail(403, "The upload has expired. Select the file again.");
  }
  const target = await uploadTarget(ctx, ticket.metadata);
  if (!target) return fail(403, "You cannot upload to this record.");
  const destination = await destinationFor(ctx, ticket.metadata, target.groupId);
  if (destination.type !== "drive" || destination.connection.id !== ticket.connectionId) {
    return fail(409, "Storage settings changed during the upload. Select the file again.");
  }

  const { size, name, kind } = ticket.metadata;
  const rawOffset = request.headers.get("x-upload-offset") ?? "";
  const offset = Number(rawOffset);
  if (!/^\d+$/.test(rawOffset) || offset >= size || offset % DRIVE_UPLOAD_PART !== 0) return fail(400, "Invalid upload offset.");
  const length = Math.min(DRIVE_UPLOAD_PART, size - offset);
  if (Number(request.headers.get("content-length")) !== length) return fail(400, "Invalid upload length.");
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length !== length) return fail(400, "Invalid upload length.");
  if (!offset) {
    if (kind === "attachment") {
      const kind = detectAttachment(name, bytes.subarray(0, TEXT_CHECK_BYTES), size <= TEXT_CHECK_BYTES);
      if ("error" in kind) return fail(400, kind.error);
    } else if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
      return fail(400, "Choose a valid PDF.");
    }
  }
  const result = await sendDrivePart(ticket.session, bytes, offset, size);
  if (!result) return fail(502, "Google Drive did not confirm the upload. Select the file again.");
  if (!result.fileId) return json({ received: result.received });

  if (kind === "library") {
    const digest = result.digest;
    if (!digest || !/^[a-f0-9]{64}$/i.test(digest)) return fail(502, "Drive did not return a PDF checksum.");
    const saved = await db.transaction(async (tx) => {
      const [existing] = await tx.select({ key: researchDriveFiles.key }).from(researchDriveFiles)
        .where(eq(researchDriveFiles.key, ticket.pathname));
      if (existing) return true;
      const [usage] = await tx.select({ bytes: sum(zoteroFiles.size), count: count() })
        .from(zoteroFiles).where(eq(zoteroFiles.owner, ctx.user.id));
      if (!Number.isFinite(QUOTA) || Number(usage.bytes) + size > QUOTA || usage.count >= 30000) return false;
      await tx.insert(researchDriveFiles).values({
        key: ticket.pathname, connectionId: ticket.connectionId, uploadedBy: ctx.user.id,
        fileId: result.fileId!, size, contentType: "application/pdf", claimedAt: new Date(),
      });
      await tx.insert(zoteroFiles).values({
        owner: ctx.user.id, groupId: target.groupId, personalLibrary: target.groupId === null,
        name, size, digest: digest.toLowerCase(), received: size, parts: [ticket.pathname],
      });
      return true;
    });
    return saved ? json({ received: size, pathname: ticket.pathname }) : fail(413, "ResearchHub storage quota reached.");
  }

  await db.insert(researchDriveFiles).values({
    key: ticket.pathname, connectionId: ticket.connectionId, uploadedBy: ctx.user.id,
    fileId: result.fileId, size, contentType: ticket.contentType,
  }).onConflictDoNothing({ target: researchDriveFiles.key });
  return json({ received: size, pathname: ticket.pathname });
}
