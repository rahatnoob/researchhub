// The three forms on /account. Client components so they can show
// errors and "Saved" messages without reloading the page.
"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { changePassword, logoutEverywhere, requestEmailChange, updateProfile } from "./actions";

export function ProfileForm({ name, designation, department }: { name: string; designation: string; department: string }) {
  const [state, formAction, pending] = useActionState(updateProfile, undefined);
  useResultToast(state, { inlineErrors: true }); // success as a toast; errors stay inline
  return (
    <form action={formAction} className="space-y-4">
      <Field label="Full name" name="name" autoComplete="name" maxLength={80} required defaultValue={state?.values?.name ?? name} errors={state?.errors?.name} />
      <Field
        label="Designation (optional)"
        name="designation"
        maxLength={80}
        placeholder="e.g. MSc Student, Assistant Professor"
        defaultValue={state?.values?.designation ?? designation}
        errors={state?.errors?.designation}
      />
      <Field
        label="Department (optional)"
        name="department"
        maxLength={80}
        placeholder="e.g. Computer Science"
        defaultValue={state?.values?.department ?? department}
        errors={state?.errors?.department}
      />
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Save profile"}
      </Button>
    </form>
  );
}

export function PasswordForm() {
  const [state, formAction, pending] = useActionState(changePassword, undefined);
  useResultToast(state, { inlineErrors: true });
  return (
    // key: a successful change empties the form
    <form key={state?.success} action={formAction} className="space-y-4">
      <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required errors={state?.errors?.currentPassword} />
      <Field
        label="New password"
        name="newPassword"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 10 characters, with a letter and a number."
        errors={state?.errors?.newPassword}
      />
      <Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required errors={state?.errors?.confirmPassword} />
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending}>
        {pending ? "Changing..." : "Change password"}
      </Button>
    </form>
  );
}

export function LogoutEverywhereForm() {
  const [state, formAction, pending] = useActionState(logoutEverywhere, undefined);
  useResultToast(state, { inlineErrors: true });
  return (
    <form action={formAction} className="space-y-3">
      <FormMessage error={state?.message} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Logging out..." : "Log out of all devices"}
      </Button>
    </form>
  );
}

export function ChangeEmailForm() {
  const [state, formAction, pending] = useActionState(requestEmailChange, undefined);
  useResultToast(state, { inlineErrors: true });
  return (
    <form key={state?.success} action={formAction} className="space-y-4">
      <Field label="New email" name="newEmail" type="email" autoComplete="email" maxLength={254} required defaultValue={state?.values?.newEmail} errors={state?.errors?.newEmail} />
      <Field id="email-current-password" label="Current password" name="currentPassword" type="password" autoComplete="current-password" required errors={state?.errors?.currentPassword} />
      <FormMessage error={state?.message} success={state?.success} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Sending..." : "Send confirmation link"}
      </Button>
    </form>
  );
}
