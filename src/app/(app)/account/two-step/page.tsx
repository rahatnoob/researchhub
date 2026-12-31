// =============================================================
// /account/two-step — set up two-step login (authenticator app).
//   1. Type the current password; then the QR code and key are shown once
//   2. Confirm with a 6-digit code
//   3. Show the 10 recovery codes ONCE (Copy / Download)
// Admins are sent here until they've set it up (the "two-step" gate).
// Sent with no-store + no-referrer (next.config.ts): it shows secrets.
// =============================================================

import { requireUser } from "@/lib/auth";
import { admin2faRequired, totpAvailable } from "@/lib/config";
import { Card, PageHeader } from "@/components/ui";
import { DisableTwoStepForm, StartTwoStepForm } from "./two-step-forms";

export const metadata = { title: "Two-step login" };

export default async function TwoStepPage() {
  const user = await requireUser({ allowTwoStepSetup: true });
  const required = user.role === "admin" && admin2faRequired();

  if (!totpAvailable()) {
    return (
      <>
        <PageHeader title="Two-step login" />
        <Card className="max-w-xl">
          <p className="text-sm text-slate-600">Two-step login isn&apos;t available on this site yet. An admin needs to finish the setup checklist.</p>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Two-step login" description="A code from an app on your phone, as well as your password, every time you log in." />
      {user.gate === "two-step" && (
        <div role="alert" className="mb-6 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
          Admin accounts must use two-step login. Please set it up to continue.
        </div>
      )}
      <Card className="max-w-xl">
        {user.totpEnabled ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              <span className="font-medium text-emerald-700">Two-step login is on.</span> Lost your phone? Log in with a recovery code.
            </p>
            {required ? (
              <p className="text-sm text-slate-600">Admins must keep two-step login on.</p>
            ) : (
              <>
                <h2 className="font-semibold text-slate-900">Turn it off</h2>
                <DisableTwoStepForm />
              </>
            )}
          </div>
        ) : (
          <StartTwoStepForm />
        )}
      </Card>
    </>
  );
}
