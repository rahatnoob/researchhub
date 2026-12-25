"use client";

import { useActionState } from "react";
import { Turnstile } from "@/components/turnstile";
import { Button, Field, FormMessage } from "@/components/ui";
import { forgotPassword } from "../actions";

export function ForgotForm({ botCheck }: { botCheck: { mode: "real" | "mock" | "off"; siteKey?: string } }) {
  const [state, formAction, pending] = useActionState(forgotPassword, undefined);
  if (state?.success) {
    return (
      <div role="status" className="mt-6 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        {state.success}
      </div>
    );
  }
  return (
    <form action={formAction} className="mt-6 space-y-4">
      <FormMessage error={state?.message} />
      <Field label="Email" name="email" type="email" autoComplete="email" required defaultValue={state?.values?.email} errors={state?.errors?.email} />
      <Turnstile {...botCheck} resetKey={state} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Sending..." : "Send reset link"}
      </Button>
    </form>
  );
}
