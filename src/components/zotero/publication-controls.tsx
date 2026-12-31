import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { ConfirmButton } from "@/components/confirm-button";
import type { groupPdfPublications } from "@/db/schema";
import { changePdfPublication } from "./publication-actions";

export function PdfPublicationControls({ slug, groupId, fileId, owner, admin, grant }: {
  slug: string;
  groupId: string;
  fileId: string;
  owner: boolean;
  admin: boolean;
  grant?: typeof groupPdfPublications.$inferSelect;
}) {
  const scope = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="fileId" value={fileId} />
    </>
  );
  return (
    <div className="mt-2 space-y-2 text-sm">
      {grant?.audience && (
        <p>
          <a className="text-indigo-700 underline" href={`/api/library/files/${encodeURIComponent(fileId)}`}>
            {grant.audience === "public" ? "Public PDF link" : "PDF link for signed-in readers"}
          </a>
        </p>
      )}
      {grant?.requestedAudience && (owner || admin) && (
        <p>{grant.requestedAudience === "public" ? "Public access" : "Signed-in access"} awaiting group admin approval.</p>
      )}
      {owner && (
        <ActionForm action={changePdfPublication} className="flex flex-wrap items-center gap-2">
          {scope}
          <select className="rounded border bg-surface px-2 py-1" name="audience" aria-label="Requested audience">
            <option value="registered">Signed-in ResearchHub users</option>
            <option value="public">Anyone with the link</option>
          </select>
          <ConfirmButton variant="secondary" name="operation" value="request"
            message={groupId === "personal"
              ? "Publish this PDF to the selected audience?"
              : "Request wider PDF access? A group admin must review it before readers gain access."}>
            {groupId === "personal" ? "Publish PDF" : "Request publication"}
          </ConfirmButton>
        </ActionForm>
      )}
      {admin && grant?.requestId && (
        <ActionForm action={changePdfPublication} className="flex flex-wrap items-center gap-2">
          {scope}
          <input type="hidden" name="requestId" value={grant.requestId} />
          <ConfirmButton variant="secondary" name="operation" value="approve"
            message={grant.requestedAudience === "public" ? "Allow signed-out visitors to read this PDF?" : "Allow all signed-in ResearchHub users to read this PDF?"}>
            Approve publication
          </ConfirmButton>
          <SubmitButton variant="secondary" name="operation" value="reject">Decline</SubmitButton>
        </ActionForm>
      )}
      {(owner || admin) && (grant?.audience || grant?.requestedAudience) && (
        <ActionForm action={changePdfPublication}>
          {scope}
          <ConfirmButton variant="secondary" name="operation" value="revoke"
            message="Revoke wider publication and cancel any pending request?">
            Revoke wider access
          </ConfirmButton>
        </ActionForm>
      )}
    </div>
  );
}
