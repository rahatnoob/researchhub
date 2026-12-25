"use client";

import { useActionState } from "react";
import { Button, Field, FormMessage } from "@/components/ui";
import { verifyTwoStepLogin } from "../../actions";

export function TwoStepLoginForm() {
  const [state, formAction, pending] = useActionState(verifyTwoStepLogin, undefined);
  return (
    <form action={formAction} className="mt-6 space-y-4">
      <FormMessage error={state?.message} />
      <Field
        label="Code"
        name="code"
        autoComplete="one-time-code"
        inputMode="text"
        autoFocus
        required
        maxLength={40}
        hint="The 6-digit code from your authenticator app, or one of your recovery codes."
        errors={state?.errors?.code}
      />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Checking..." : "Verify"}
      </Button>
    </form>
  );
}
