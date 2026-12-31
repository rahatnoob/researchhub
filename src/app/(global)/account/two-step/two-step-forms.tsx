"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button, Field, FormMessage } from "@/components/ui";
import { confirmTwoStep, disableTwoStep, regenerateRecoveryCodes } from "./actions";

// Step 2: type a code from the app. On success, step 3 shows the recovery codes once.
export function ConfirmTwoStepForm() {
  const [state, formAction, pending] = useActionState(confirmTwoStep, undefined);
  if (state?.codes) return <RecoveryCodes codes={state.codes} />;
  return (
    <form action={formAction} className="space-y-4">
      <FormMessage error={state?.message} />
      <Field label="6-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} required errors={state?.errors?.code} />
      <Button type="submit" disabled={pending}>
        {pending ? "Checking..." : "Turn on two-step login"}
      </Button>
    </form>
  );
}

function RecoveryCodes({ codes, heading = "Two-step login is on." }: { codes: string[]; heading?: string }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");
  // A download link made in the browser (a "blob:" address; the CSP allows it for downloads)
  const download = () => {
    const url = URL.createObjectURL(new Blob([`ResearchHub recovery codes\nEach code works once.\n\n${text}\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "researchhub-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-4">
      <div role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        {heading}
      </div>
      <div>
        <h3 className="font-medium text-slate-900">Save your recovery codes</h3>
        <p className="mt-1 text-sm text-slate-600">
          If you lose your phone, each code lets you log in once. They are shown <strong>only now</strong>. Keep them somewhere safe.
        </p>
      </div>
      <ul aria-label="Recovery codes" className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 p-3 font-mono text-sm text-slate-900 ring-1 ring-slate-200">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false))}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button type="button" variant="secondary" onClick={download}>
          Download
        </Button>
        <Link href="/account" className="inline-flex items-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          Done
        </Link>
      </div>
    </div>
  );
}

export function DisableTwoStepForm() {
  const [state, formAction, pending] = useActionState(disableTwoStep, undefined);
  if (state?.success) {
    return (
      <div className="space-y-3">
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {state.success} Logging in now needs only your password.
        </p>
        <Link href="/account" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
          Back to my account
        </Link>
      </div>
    );
  }
  return (
    <form action={formAction} className="space-y-4">
      <FormMessage error={state?.message} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required errors={state?.errors?.password} />
      <Field label="Code from your app" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} required errors={state?.errors?.code} />
      <Button type="submit" variant="danger" disabled={pending}>
        {pending ? "Turning off..." : "Turn off two-step login"}
      </Button>
    </form>
  );
}

export function RegenerateCodesForm() {
  const [state, formAction, pending] = useActionState(regenerateRecoveryCodes, undefined);
  if (state?.codes) return <RecoveryCodes codes={state.codes} heading={state.success ?? "New recovery codes generated."} />;
  return (
    <form action={formAction} className="space-y-4">
      <FormMessage error={state?.message} />
      <Field id="regen-password" label="Password" name="password" type="password" autoComplete="current-password" required errors={state?.errors?.password} />
      <Field id="regen-code" label="Code from your app" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} required errors={state?.errors?.code} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Generating..." : "Regenerate recovery codes"}
      </Button>
    </form>
  );
}
