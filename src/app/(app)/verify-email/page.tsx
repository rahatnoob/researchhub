// =============================================================
// /verify-email — "Check your inbox". After signing up, every page
// sends the user here until they click the link in the email
// (see the "verify" gate in src/lib/auth.ts).
// =============================================================

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { Card, PageHeader } from "@/components/ui";
import { resendVerification } from "./actions";

export const metadata = { title: "Verify your email" };

export default async function VerifyEmailPage() {
  const user = await requireUser({ allowUnverified: true });
  if (user.gate !== "verify") redirect("/dashboard");

  return (
    <>
      <PageHeader title="Check your inbox" description="One more step before you can use the app." />
      <Card className="max-w-xl">
        <p className="text-sm text-slate-700">
          We sent a confirmation link to <strong className="font-medium text-slate-900">{user.email}</strong>. Click it to
          finish setting up your account. The link works for 24 hours.
        </p>
        <p className="mt-3 text-sm text-slate-600">
          Nothing arrived? Check your spam folder, or send a new link (up to 3 per hour). If your email address is wrong,
          log out and register again, or ask your lab admin.
        </p>
        <ActionForm action={resendVerification} className="mt-4">
          <SubmitButton variant="secondary" pendingText="Sending...">
            Resend link
          </SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
