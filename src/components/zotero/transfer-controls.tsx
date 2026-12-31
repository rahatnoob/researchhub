import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Field } from "@/components/ui";
import { AcceptPdfTransfer } from "./accept-transfer";
import { offerGroupPdfTransfer } from "./transfer-actions";

export function TransferControls({ slug, groupId, fileId, owner, admin, size, offer }: {
  slug: string; groupId: string; fileId: string; owner: boolean; admin: boolean; size: number;
  offer?: { transferId: string; role: "uploader" | "recipient"; started: boolean; policy: boolean; destination?: string };
}) {
  const fields = (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="fileId" value={fileId} />
    </>
  );
  if (offer) {
    return (
      <div className="mt-2 space-y-2 text-sm">
        {offer.role === "recipient" ? (
          <>
            <p>{offer.policy
              ? `A group admin requested moving this ${(size / 1048576).toFixed(1)} MiB PDF to the ${offer.destination ?? "selected"} Drive. Its link and audience stay the same.`
              : "The uploader offered you this PDF. Accepting copies it to your individual Drive and keeps the existing ResearchHub link."}</p>
            <AcceptPdfTransfer slug={slug} groupId={groupId} fileId={fileId} transferId={offer.transferId} started={offer.started}
              policyMove={offer.policy} />
          </>
        ) : <p>Transfer offered. The original Drive copy stays in place after the transfer.</p>}
        <ActionForm action={offerGroupPdfTransfer}>
          {fields}
          <ConfirmButton variant="secondary" name="operation" value="cancel" message="Close this transfer offer?">
            {offer.role === "recipient" ? "Decline transfer" : "Cancel transfer"}
          </ConfirmButton>
        </ActionForm>
      </div>
    );
  }
  return (owner || admin) && (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer">Move or transfer this PDF</summary>
      {owner && (
        <ActionForm action={offerGroupPdfTransfer} className="mt-2 space-y-2">
          {fields}
          <Field name="recipient" type="email" label="Group member’s ResearchHub email" required maxLength={254} />
          <ConfirmButton variant="secondary" name="operation" value="offer"
            message="Offer to transfer this PDF? The recipient must accept before its storage changes.">
            Offer transfer
          </ConfirmButton>
        </ActionForm>
      )}
      {admin && (
        <ActionForm action={offerGroupPdfTransfer} className="mt-2">
          {fields}
          <ConfirmButton variant="secondary" name="operation" value="policy"
            message="Request moving this PDF to the Drive selected by the current policy? The uploader will review the destination and confirm the copy.">
            Request move to policy Drive
          </ConfirmButton>
        </ActionForm>
      )}
    </details>
  );
}
