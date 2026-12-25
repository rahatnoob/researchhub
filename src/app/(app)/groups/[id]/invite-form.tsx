// "Invite member" form (managers only — the page decides whether to show it,
// and the server action checks again).
"use client";

import { useActionState } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { inviteMember } from "./actions";

export function InviteForm({ groupId }: { groupId: string }) {
  const [state, formAction, pending] = useActionState(inviteMember, undefined);
  useResultToast(state, { inlineErrors: true }); // success as a toast; errors stay inline
  useCloseOnSuccess(state); // the form sits in the "Invite member" dialog

  return (
    <form action={formAction} className="space-y-3">
      <FormMessage error={state?.message} />
      <input type="hidden" name="groupId" value={groupId} />
      <Field
        label="Email address"
        name="email"
        type="email"
        placeholder="student@university.edu"
        required
        defaultValue={state?.values?.email}
        errors={state?.errors?.email}
        // The app can't check who owns an email address, so an invite to
        // someone without an account goes to whoever registers with it first
        hint="Best: ask them to register first. If this email has no account yet, whoever signs up with it can accept the invite."
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Sending..." : "Send invite"}
      </Button>
    </form>
  );
}
