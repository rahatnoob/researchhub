"use client";

import { useDraftAction, DraftStatus } from "../draft";
import { startTransition, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { editRecord } from "./actions";

// Dispatch without a native form reset so a validation error never discards a draft.
// The parent remounts only when the saved row or its position changes.
export function EditForm({ name, children }: { name: string; children: ReactNode }) {
  const toast = useToast();
  const [state, submit, pending] = useDraftAction(name, async (_, data) => {
    const result = await editRecord(data);
    if (result.message) return result;
    toast.success("Changes saved");
    return { success: "Changes saved" };
  }, undefined);
  const error = state?.message;
  return (
    <form
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      <DraftStatus name={name} />
      <fieldset disabled={pending} className="min-w-0">
        {children}
      </fieldset>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      {pending && (
        <p role="status" className="mt-2 text-sm">
          Saving…
        </p>
      )}
    </form>
  );
}
