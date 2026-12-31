"use client";

import { useActionState, useState } from "react";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import type { FormState } from "@/lib/form-state";
import { deleteManuscriptVersion, updateVersionNote } from "../actions";

export function VersionControls({
  tenantSlug,
  submissionId,
  versionId,
  version,
  note,
  canEditNote,
  canDelete,
}: {
  tenantSlug: string;
  submissionId: string;
  versionId: string;
  version: number;
  note: string | null;
  canEditNote: boolean;
  canDelete: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: FormState, fd: FormData) => {
    const res = await updateVersionNote(prev, fd);
    if (res?.success) setEditing(false);
    return res;
  }, undefined);
  useResultToast(state, { inlineErrors: true });

  if (!canEditNote && !canDelete) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canEditNote && !editing && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`Edit note for v${version}`}
          className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
        >
          Edit note
        </button>
      )}
      {canDelete && !editing && (
        <ActionForm action={deleteManuscriptVersion}>
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="submissionId" value={submissionId} />
          <input type="hidden" name="versionId" value={versionId} />
          <ConfirmButton
            variant="ghost"
            className="px-1.5 py-0.5 text-xs text-rose-600 hover:bg-rose-50"
            message={`Delete version v${version}? The PDF file will be permanently removed.`}
            aria-label={`Delete v${version}`}
          >
            Delete
          </ConfirmButton>
        </ActionForm>
      )}
      {editing && (
        <form action={formAction} className="mt-1 flex w-full flex-wrap items-center gap-2">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="submissionId" value={submissionId} />
          <input type="hidden" name="versionId" value={versionId} />
          <label htmlFor={`version-note-${versionId}`} className="sr-only">
            Note for v{version}
          </label>
          <input
            id={`version-note-${versionId}`}
            name="note"
            maxLength={500}
            defaultValue={state?.values?.note ?? note ?? ""}
            placeholder="Version note (optional)"
            className="min-w-[180px] flex-1 rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
          />
          <Button type="submit" disabled={pending} className="px-2 py-1 text-xs">
            {pending ? "Saving..." : "Save"}
          </Button>
          <Button type="button" variant="secondary" onClick={() => setEditing(false)} className="px-2 py-1 text-xs">
            Cancel
          </Button>
          <FormMessage error={state?.errors?.note?.[0] ?? state?.message} />
        </form>
      )}
    </div>
  );
}
