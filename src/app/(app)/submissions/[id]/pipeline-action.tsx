// One pipeline button. Actions that need extra input (a comment, a
// decision, a DOI) open a small form in a dialog first. The page only shows the
// actions the state machine allows; the server checks again.
"use client";

import { useActionState } from "react";
import { Dialog, useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import type { PipelineAction } from "@/lib/pipeline";
import { runPipelineAction } from "../actions";

const DECISIONS = [
  { value: "minor_revision", label: "Minor revision" },
  { value: "major_revision", label: "Major revision" },
  { value: "accept", label: "Accept" },
  { value: "reject", label: "Reject" },
];

// `version` = the latest manuscript version shown on the page. "Approve" sends
// it, so the server can refuse if a newer PDF arrived in the meantime.
export function PipelineActionButton({
  submissionId,
  action,
  label,
  version,
}: {
  submissionId: string;
  action: PipelineAction;
  label: string;
  version: number;
}) {
  const [state, formAction, pending] = useActionState(runPipelineAction, undefined);
  useResultToast(state, { inlineErrors: true }); // success as a toast; errors stay inline
  useCloseOnSuccess(state);
  const needsInput = action === "request_changes" || action === "record_decision" || action === "mark_published";

  const form = (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="version" value={version} />
      {action === "request_changes" && (
        <TextAreaField
          label="What should change?"
          name="comment"
          required
          defaultValue={state?.values?.comment}
          errors={state?.errors?.comment}
          hint="Posted to the comment thread for the authors."
        />
      )}
      {action === "record_decision" && (
        <>
          <SelectField
            label="Decision"
            name="decision"
            required
            placeholder="Choose the decision"
            options={DECISIONS}
            defaultValue={state?.values?.decision ?? ""}
            errors={state?.errors?.decision}
          />
          <TextAreaField
            label="Reviewer comments (optional)"
            name="reviewerComments"
            rows={4}
            defaultValue={state?.values?.reviewerComments}
            errors={state?.errors?.reviewerComments}
          />
        </>
      )}
      {action === "mark_published" && (
        <Field label="DOI" name="doi" required placeholder="10.1109/ACCESS.2027.123456" defaultValue={state?.values?.doi} errors={state?.errors?.doi} />
      )}
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending} variant={action === "request_changes" ? "secondary" : "primary"} className="px-3 py-1.5">
        {pending ? "Saving..." : needsInput ? `Confirm: ${label}` : label}
      </Button>
    </form>
  );

  if (!needsInput) return form;
  // Actions that need input open in a dialog (it closes itself after saving)
  return (
    <Dialog
      trigger={label}
      title={label}
      variant={action === "request_changes" ? "secondary" : "primary"}
      triggerClassName="px-3 py-1.5"
    >
      {form}
    </Dialog>
  );
}
