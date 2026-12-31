"use client";

import { useActionState, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui";
import { resetGlobalUserPassword, type ResetState } from "./actions";

export function ResetPasswordButton({ userId, name }: { userId: string; name: string }) {
  const [state, formAction, pending] = useActionState<ResetState, FormData>(resetGlobalUserPassword, undefined);
  const [dismissed, setDismissed] = useState(false);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(e) => {
          if (!confirm(`Reset the global password for ${name}? They'll be logged out of all devices and workspaces.`)) {
            e.preventDefault();
          } else {
            setDismissed(false);
          }
        }}
      >
        <input type="hidden" name="userId" value={userId} />
        <Button type="submit" variant="secondary" disabled={pending} className="px-2.5 py-1 text-xs">
          {pending ? "Resetting..." : "Reset password"}
        </Button>
      </form>
      {state?.error && <p className="mt-1 text-xs text-rose-600">{state.error}</p>}
      {state?.tempPassword && !dismissed && (
        <div role="status" className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200 ring-inset">
          <div>Temporary password (shown once):</div>
          <div className="mt-1 flex items-center gap-2">
            <code data-testid="temp-password" className="font-mono font-semibold break-all select-all">
              {state.tempPassword}
            </code>
            <CopyButton text={state.tempPassword} label="Copy" />
          </div>
          <button type="button" onClick={() => setDismissed(true)} className="mt-1 underline">
            Hide
          </button>
        </div>
      )}
    </div>
  );
}
