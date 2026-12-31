"use client";

import { useActionState } from "react";
import { Turnstile } from "@/components/turnstile";
import { Button, Field } from "@/components/ui";
import { register } from "../actions";

type BotCheck = { mode: "real" | "mock" | "off"; siteKey?: string };

export function RegisterForm({ botCheck, next }: { botCheck: BotCheck; next?: string }) {
  const [state, formAction, pending] = useActionState(register, undefined);
  const v = state?.values;
  const e = state?.errors;

  return (
    <form action={formAction} className="mt-6 space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      {state?.message && (
        <div role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {state.message}
        </div>
      )}

      <Field label="Full name" name="name" autoComplete="name" defaultValue={v?.name} errors={e?.name} required />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        defaultValue={v?.email}
        errors={e?.email}
        required
      />
      <Field
        label="Designation (optional)"
        name="designation"
        placeholder="e.g. MSc Student, Research Assistant"
        defaultValue={v?.designation}
        errors={e?.designation}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        hint="At least 10 characters, with a letter and a number."
        errors={e?.password}
        required
      />
      <Field
        label="Confirm password"
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        errors={e?.confirmPassword}
        required
      />

      <Turnstile {...botCheck} resetKey={state} />

      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Creating account..." : "Create account"}
      </Button>
    </form>
  );
}
