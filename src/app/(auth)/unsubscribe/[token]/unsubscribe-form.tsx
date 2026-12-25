"use client";

import { useActionState } from "react";
import { Button, FormMessage } from "@/components/ui";
import { unsubscribe } from "../actions";

export function UnsubscribeForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(unsubscribe, undefined);
  if (state?.success) return <p role="status" className="mt-4 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{state.success}</p>;
  return (
    <form action={formAction} className="mt-6 space-y-3">
      <input type="hidden" name="token" value={token} />
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Unsubscribing..." : "Unsubscribe"}
      </Button>
    </form>
  );
}
