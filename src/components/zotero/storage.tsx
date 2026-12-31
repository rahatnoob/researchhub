import { and, desc, eq, gt, inArray, isNull, or, sum } from "drizzle-orm";
import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/db";
import { driveConnections, groupPdfPublications, groupPdfTransfers, researchDriveFiles, researchGroups, zoteroKeys as keys, zoteroFiles as files } from "@/db/schema";
import { managedDriveScope, researchDestination } from "@/lib/drive-policy";
import { getUserTenants } from "@/lib/tenant-core";
import { LibraryPdfUpload } from "./library-upload";
import { requireUser } from "@/lib/auth";
import { storageReady, PART, QUOTA, storageScope } from "@/lib/zotero";
import { personalDrive } from "@/lib/personal-drive";
import { MigrateLegacyPdf } from "./migrate-legacy";
import { TransferControls } from "./transfer-controls";
import { isResearchDriveKey } from "@/lib/storage-drive-key";
import { PdfPublicationControls } from "./publication-controls";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Card, PageHeader } from "@/components/ui";
import { removeBackup } from "./actions";
import { Keys, Download } from "./controls";

export async function ZoteroStorage({
  groupId = null,
  file,
  page = 1,
}: {
  groupId?: string | null;
  file?: string;
  page?: number;
}) {
  const user = await requireUser();
  const access = await storageScope(user.id, groupId);
  if (!access) notFound();
  const scope = groupId ?? "";
  const group = groupId ? await db.query.researchGroups.findFirst({ where: eq(researchGroups.id, groupId) }) : null;
  const destination = await researchDestination(user.id, group?.tenantId ?? null, groupId);
  const storageAvailable = destination.type === "drive" || (destination.type === "legacy" && storageReady());
  const [key] = await db
    .select({ expires: keys.expires })
    .from(keys)
    .where(and(eq(keys.owner, user.id), eq(keys.scope, scope), eq(keys.sessionVersion, user.sessionVersion)));
  const active = !!key && key.expires > new Date();
  const [usage] = await db
    .select({ used: sum(files.size) })
    .from(files)
    .where(eq(files.owner, user.id));
  const current = Number.isSafeInteger(page) && page > 0 && page <= 100000 ? page : 1;
  const rows = await db
    .select()
    .from(files)
    .where(
      and(
        groupId ? eq(files.groupId, groupId) : and(isNull(files.groupId), eq(files.owner, user.id)),
        file ? eq(files.id, file) : undefined,
      ),
    )
    .orderBy(desc(files.createdAt), desc(files.id))
    .limit(26)
    .offset(file ? 0 : (current - 1) * 25);
  if (file && !rows.length) notFound();
  const slug = groupId ? access.path.split("/")[2] : (await getUserTenants(user.id))[0]?.tenant.slug;
  const [publicationRows, admin] = slug && rows.length
    ? await Promise.all([
        db.select().from(groupPdfPublications).where(inArray(groupPdfPublications.fileId, rows.map((row) => row.id))),
        groupId ? managedDriveScope(slug, groupId) : null,
      ])
    : [[], null];
  const publications = new Map(publicationRows.map((publication) => [publication.fileId, publication]));
  const personal = groupId && slug && rows.length ? await personalDrive(user.id) : null;
  const ownedKeys = personal && rows.length ? await db.select({ key: researchDriveFiles.key }).from(researchDriveFiles).where(and(
    inArray(researchDriveFiles.key, rows.flatMap((row) => row.parts[0] ? [row.parts[0]] : [])),
    eq(researchDriveFiles.connectionId, personal.id),
  )) : [];
  const ownStorage = new Set(ownedKeys.map(({ key }) => key));
  const offers = groupId && slug && rows.length ? await db.select({
    fileId: groupPdfTransfers.fileId, transferId: groupPdfTransfers.transferId, uploaderId: groupPdfTransfers.uploaderId,
    started: groupPdfTransfers.received, kind: groupPdfTransfers.kind, destination: driveConnections.scope,
    recipientId: groupPdfTransfers.recipientId,
  }).from(groupPdfTransfers).leftJoin(driveConnections, eq(driveConnections.id, groupPdfTransfers.destinationConnectionId)).where(and(
    inArray(groupPdfTransfers.fileId, rows.map((row) => row.id)),
    or(eq(groupPdfTransfers.uploaderId, user.id), eq(groupPdfTransfers.recipientId, user.id), eq(groupPdfTransfers.requestedBy, user.id)),
    gt(groupPdfTransfers.expiresAt, new Date()),
  )) : [];
  const transfers = new Map(offers.map((offer) => [offer.fileId, {
    transferId: offer.transferId, role: offer.recipientId === user.id ? "recipient" as const : "uploader" as const,
    started: offer.started > 0, policy: offer.kind === "policy", destination: offer.destination ?? undefined,
  }]));
  return (
    <>
      <PageHeader
        title={groupId ? "Zotero group PDFs" : "Zotero storage"}
        description={
          groupId
            ? "Only ResearchHub group members with library access can open these links."
            : "Personal attachment backups are private to your account."
        }
        actions={
          <Link
            className="text-sm text-indigo-700 underline"
            href={file ? access.path : access.path.replace(/\/zotero$/, "")}
          >
            ← {file ? "All files" : groupId ? "Group library" : "My account"}
          </Link>
        }
      />
      {!file && access.canAdd && (
        <Card className="mb-5 space-y-4 text-sm">
          <h2 className="font-semibold">{groupId ? "Share a PDF with this group" : "Connect Google Drive and Zotero"}</h2>
          <p>
            {groupId
              ? "Use the connector’s share command with a group key and a PDF. Attach the resulting URL to your Zotero group item. Native Zotero group syncing cannot use WebDAV."
              : "Run the local connector on each computer. It serves your Google Drive folder over WebDAV and saves versioned copies here. Keep Zotero data sync enabled. Never place the Zotero database itself in Drive."}
          </p>
          <div className="flex flex-wrap gap-4">
            <a className="font-medium text-indigo-700 underline" href="/zotero-setup.txt">
              Setup instructions
            </a>
            <a download className="font-medium text-indigo-700 underline" href="/researchhub-zotero.mjs">
              Download connector
            </a>
          </div>
          <p>
            {active ? "Key expires " + key.expires.toISOString().slice(0, 10) : "No active connector key"}. Keys expire after
            90 days.{" "}
            {groupId
              ? "This key only manages uploads you make to this group."
              : "This key can read and upload personal backups."}
          </p>
          {!storageAvailable && (
            <p role="alert">
              {destination.type === "unavailable" ? destination.message : "Private storage is unavailable. Contact your workspace admin."}
            </p>
          )}
          {(storageAvailable || active) && <Keys scope={scope} active={active} />}
          <p className="text-xs text-slate-600">
            Your uploads across all libraries use {(Number(usage.used) / 1048576).toFixed(1)} of {QUOTA / 1048576} MiB. Each
            file can be up to 95 MiB.
          </p>
        </Card>
      )}
      {!file && access.canAdd && slug && destination.type === "drive" && (
        <Card className="mb-5"><LibraryPdfUpload slug={slug} groupId={groupId} /></Card>
      )}
      <Card>
        <h2 className="font-semibold">{groupId ? "Shared PDFs" : "Library PDFs and backup history"}</h2>
        {!rows.length && <p className="mt-2 text-sm">No files here yet.</p>}
        {rows.slice(0, 25).map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 py-3">
            <div className="min-w-0">
              <strong className="break-all text-sm">{row.name}</strong>
              <p className="text-xs text-slate-600">
                {row.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC · {row.size.toLocaleString("en-US")} bytes
              </p>
              {(groupId || row.personalLibrary) && row.size === row.received && (
                <a className="text-sm text-indigo-700 underline" href={`/api/zotero?id=${encodeURIComponent(row.id)}&view=1`}
                  target="_blank" rel="noopener noreferrer">Open PDF</a>
              )}
              {row.size === row.received ? (
                <Download
                  id={row.id}
                  name={row.name}
                  digest={row.digest}
                  size={row.size}
                  part={PART}
                  link={groupId ? access.path + "?file=" + row.id : undefined}
                />
              ) : (
                <p className="text-sm">Incomplete upload</p>
              )}
              {(groupId || row.personalLibrary) && slug && row.size === row.received && isResearchDriveKey(row.parts[0] ?? "") && (
                <PdfPublicationControls slug={slug} groupId={groupId ?? "personal"} fileId={row.id}
                  owner={row.owner === user.id && access.canAdd} admin={!!admin} grant={publications.get(row.id)} />
              )}
              {access.canAdd && row.owner === user.id && destination.type === "drive" && row.received === row.size &&
                row.parts.length > 0 && !isResearchDriveKey(row.parts[0]) && <MigrateLegacyPdf id={row.id} />}
              {groupId && slug && row.size === row.received && isResearchDriveKey(row.parts[0] ?? "") && (
                <TransferControls slug={slug} groupId={groupId} fileId={row.id}
                  owner={row.owner === user.id && access.canAdd && ownStorage.has(row.parts[0])}
                  admin={!!admin} size={row.size} offer={transfers.get(row.id)} />
              )}
            </div>
            {(row.owner === user.id || access.canManage) && (
              <ActionForm action={removeBackup}>
                <input type="hidden" name="scope" value={scope} />
                <input type="hidden" name="id" value={row.id} />
                <ConfirmButton
                  variant="danger"
                  message="Remove this ResearchHub copy permanently? Any links to it will stop working."
                >
                  Remove
                </ConfirmButton>
              </ActionForm>
            )}
          </div>
        ))}
        {!file && (
          <div className="mt-3 flex gap-3 text-sm text-indigo-700">
            {current > 1 && <Link href={access.path + "?page=" + (current - 1)}>Previous</Link>}
            {rows.length > 25 && <Link href={access.path + "?page=" + (current + 1)}>Next</Link>}
          </div>
        )}
      </Card>
    </>
  );
}
