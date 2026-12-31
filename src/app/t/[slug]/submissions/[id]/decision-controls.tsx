"use client";

import { useActionState } from "react";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog, useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { toDateInput } from "@/lib/dates";
import { deleteReviewDecision, updateReviewDecision } from "../actions";

const DECISIONS = [
  { value: "minor_revision", label: "Minor revision" },
  { value: "major_revision", label: "Major revision" },
  { value: "accept", label: "Accept" },
  { value: "reject", label: "Reject" },
];

export function DecisionControls({
  tenantSlug,
  submissionId,
  decisionId,
  round,
  decision,
  reviewerComments,
  receivedAt,
  canEdit,
  canDelete,
}: {
  tenantSlug: string;
  submissionId: string;
  decisionId: string;
  round: number;
  decision: string;
  reviewerComments: string | null;
  receivedAt: Date;
  canEdit: boolean;
  canDelete: boolean;
}) {
  if (!canEdit && !canDelete) return null;

  return (
    <div className="mt-1.5 flex items-center gap-2">
      {canEdit && (
        <Dialog
          trigger="Edit"
          title={`Edit round ${round} decision`}
          variant="secondary"
          triggerClassName="px-1.5 py-0.5 text-xs text-indigo-600 hover:bg-indigo-50"
        >
          <EditDecisionForm
            tenantSlug={tenantSlug}
            submissionId={submissionId}
            decisionId={decisionId}
            decision={decision}
            reviewerComments={reviewerComments}
            receivedAt={receivedAt}
          />
        </Dialog>
      )}
      {canDelete && (
        <ActionForm action={deleteReviewDecision}>
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="submissionId" value={submissionId} />
          <input type="hidden" name="decisionId" value={decisionId} />
          <ConfirmButton
            variant="ghost"
            className="px-1.5 py-0.5 text-xs text-rose-600 hover:bg-rose-50"
            message={`Delete round ${round} review decision? This can't be undone.`}
            aria-label={`Delete round ${round}`}
          >
            Delete
          </ConfirmButton>
        </ActionForm>
      )}
    </div>
  );
}

function EditDecisionForm({
  tenantSlug,
  submissionId,
  decisionId,
  decision,
  reviewerComments,
  receivedAt,
}: {
  tenantSlug: string;
  submissionId: string;
  decisionId: string;
  decision: string;
  reviewerComments: string | null;
  receivedAt: Date;
}) {
  const [state, formAction, pending] = useActionState(updateReviewDecision, undefined);
  useResultToast(state, { inlineErrors: true });
  useCloseOnSuccess(state);

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="decisionId" value={decisionId} />
      <SelectField
        id={`decision-${decisionId}`}
        label="Round decision"
        name="decision"
        required
        options={DECISIONS}
        defaultValue={state?.values?.decision ?? decision}
        errors={state?.errors?.decision}
      />
      <TextAreaField
        id={`comments-${decisionId}`}
        label="Reviewer comments (optional)"
        name="reviewerComments"
        rows={4}
        defaultValue={state?.values?.reviewerComments ?? reviewerComments ?? ""}
        errors={state?.errors?.reviewerComments}
      />
      <Field
        id={`received-${decisionId}`}
        label="Date received"
        name="receivedAt"
        type="date"
        defaultValue={state?.values?.receivedAt ?? toDateInput(receivedAt)}
        errors={state?.errors?.receivedAt}
      />
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending} className="px-3 py-1.5">
        {pending ? "Saving..." : "Save decision"}
      </Button>
    </form>
  );
}
