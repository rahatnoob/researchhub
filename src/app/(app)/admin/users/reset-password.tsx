// "Reset password" button. The server makes a random temporary password and
// it's shown here ONCE, with a copy button. Give it to the user privately;
// they must change it when they next log in.
"use client";

import { useActionState, useState } from "react";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui";
import { resetUserPassword } from "./actions";

export function ResetPasswordButton({ userId, name }: { userId: string; name: string }) {
  const [state, formAction, pending] = useActionState(resetUserPassword, undefined);
  const [copied, setCopied] = useState(false);

  if (state?.tempPassword) {
    return (
      <div role="status" className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200 ring-inset">
        <p>Temporary password for {state.email} (shown once):</p>
        <div className="mt-1 flex items-center gap-2">
          <code data-testid="temp-password" className="rounded bg-surface px-1.5 py-0.5 font-mono text-sm select-all">
            {state.tempPassword}
          </code>
          <Button
            type="button"
            variant="secondary"
            className="px-2 py-0.5 text-xs"
            onClick={async () => {
              await navigator.clipboard.writeText(state.tempPassword!);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction}>
      <input type="hidden" name="userId" value={userId} />
      {state?.error && <p className="text-xs text-rose-600">{state.error}</p>}
      <ConfirmButton
        variant="secondary"
        disabled={pending}
        className="px-3 py-1.5"
        message={`Reset ${name}'s password? They will be logged out everywhere and must choose a new one.`}
      >
        {pending ? "Resetting..." : "Reset password"}
      </ConfirmButton>
    </form>
  );
}
