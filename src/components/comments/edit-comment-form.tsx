"use client";

import { useActionState, useState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import type { FormState } from "@/lib/form-state";
import { updateComment } from "./actions";

export function CommentBodyEditor({
  tenantSlug,
  commentId,
  body,
  canEdit,
  children,
}: {
  tenantSlug: string;
  commentId: string;
  body: string;
  canEdit: boolean;
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: FormState, fd: FormData) => {
    const res = await updateComment(prev, fd);
    if (res?.success) setEditing(false);
    return res;
  }, undefined);
  useResultToast(state, { inlineErrors: true });

  if (!editing) {
    return (
      <>
        {children}
        {canEdit && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="mt-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            Edit
          </button>
        )}
      </>
    );
  }

  return (
    <form action={formAction} className="mt-1 space-y-2">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="commentId" value={commentId} />
      <label htmlFor={`edit-comment-${commentId}`} className="sr-only">
        Edit comment
      </label>
      <textarea
        id={`edit-comment-${commentId}`}
        name="body"
        rows={3}
        required
        maxLength={2000}
        defaultValue={state?.values?.body ?? body}
        className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:ring-indigo-500"
      />
      <FormMessage error={state?.errors?.body?.[0] ?? state?.message} />
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending} className="px-2.5 py-1 text-xs">
          {pending ? "Saving..." : "Save"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setEditing(false)} className="px-2.5 py-1 text-xs">
          Cancel
        </Button>
      </div>
    </form>
  );
}
