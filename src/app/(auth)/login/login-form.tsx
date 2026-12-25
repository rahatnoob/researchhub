// "use client" = this component runs in the browser (it needs
// interactivity: showing errors, the loading state, demo buttons).
"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { Button, Field } from "@/components/ui";
import { login } from "../actions";

// Sample accounts from the seed data (password123 for all)
const DEMO_ACCOUNTS = [
  { label: "Admin", email: "admin@lab.test" },
  { label: "Supervisor", email: "kamal@lab.test" },
  { label: "Researcher", email: "arif@lab.test" },
];

export function LoginForm({ next, showDemo }: { next?: string; showDemo: boolean }) {
  // state = what the server action returned (errors etc.)
  // pending = true while the server is checking the password
  const [state, formAction, pending] = useActionState(login, undefined);
  const formRef = useRef<HTMLFormElement>(null);

  function fillDemo(email: string) {
    const form = formRef.current;
    if (!form) return;
    (form.elements.namedItem("email") as HTMLInputElement).value = email;
    (form.elements.namedItem("password") as HTMLInputElement).value = "password123";
  }

  return (
    <>
      <form ref={formRef} action={formAction} className="mt-6 space-y-4">
        {next && <input type="hidden" name="next" value={next} />}

        {state?.message && (
          <div role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
            {state.message}
          </div>
        )}

        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@university.edu"
          defaultValue={state?.values?.email}
          errors={state?.errors?.email}
          required
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          errors={state?.errors?.password}
          required
        />
        <p className="-mt-2 text-right text-sm">
          <Link href="/forgot-password" className="font-medium text-indigo-600 hover:text-indigo-700">
            Forgot password?
          </Link>
        </p>

        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Logging in..." : "Log in"}
        </Button>
      </form>

      {/* Handy for trying the app. Only shown when NEXT_PUBLIC_SHOW_DEMO_LOGINS=true. */}
      {showDemo && (
        <div className="mt-6 border-t border-slate-200 pt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Demo accounts</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                key={a.email}
                type="button"
                onClick={() => fillDemo(a.email)}
                className="rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
