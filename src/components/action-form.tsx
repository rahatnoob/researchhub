// =============================================================
// ACTION FORM — a <form> for server actions that don't have their
// own client form. It shows a toast when the action finishes:
//   • the action returned { message } → an error toast
//   • otherwise → a success toast (the action's { success } text,
//     or the `success` prop)
// Buttons inside can use <SubmitButton> / <ConfirmButton>, which show
// a pending state while the server works.
//
//   <ActionForm action={deleteVenue} success="Venue deleted">…</ActionForm>
// =============================================================
"use client";

import { useActionState, useRef, type ReactNode } from "react";
import type { FormState } from "@/lib/form-state";
import { useToast } from "./toast";

type Props = {
  id?: string;
  action: (formData: FormData) => Promise<FormState | void>;
  success?: string;
  closeDetails?: boolean;
  className?: string;
  children: ReactNode;
};

export function ActionForm({ id, action, success, closeDetails, className, children }: Props) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  // The toast is shown straight from here (not from an effect after the
  // re-render): the action often removes this very form, e.g. "Log out" on
  // a device row, and the message must still appear.
  const [, formAction] = useActionState(async (_prev: FormState, formData: FormData): Promise<FormState> => {
    const result = await action(formData);
    if (result?.message) {
      toast.error(result.message);
      return { message: result.message };
    }
    const text = result?.success ?? success ?? "Done";
    toast.success(text);
    if (closeDetails) {
      const details = formRef.current?.closest("details");
      if (details) details.open = false;
    }
    return { success: text };
  }, undefined);
  return (
    <form ref={formRef} id={id} action={formAction} className={className}>
      {children}
    </form>
  );
}
