"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button, FormMessage } from "@/components/ui";
import { confirmEmailLink } from "../actions";

export function ConfirmEmailForm({ token, label }: { token: string; label: string }) {
  const [state, formAction, pending] = useActionState(confirmEmailLink, undefined);
  return (
    <form action={formAction} className="mt-6 space-y-4">
      <input type="hidden" name="token" value={token} />
      <FormMessage error={state?.message} />
      {state?.message ? (
        <Link href="/verify-email" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
          Get a new link
        </Link>
      ) : (
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Confirming..." : label}
        </Button>
      )}
    </form>
  );
}
