import QRCode from "qrcode";
import { and, count, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { recoveryCodes, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { admin2faRequired, totpAvailable } from "@/lib/config";
import { hasAnyActiveTenantAdminRole } from "@/lib/tenant-core";
import { decryptTotpSecret, totpUri } from "@/lib/totp";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { Card, PageHeader } from "@/components/ui";
import { startTwoStepSetup } from "./actions";
import { ConfirmTwoStepForm, DisableTwoStepForm, RegenerateCodesForm } from "./two-step-forms";

export const metadata = { title: "Two-step login" };

export default async function TwoStepPage() {
  const user = await requireUser({ allowTwoStepSetup: true });
  const required = admin2faRequired() && (user.isSuperAdmin || (await hasAnyActiveTenantAdminRole(user.id)));

  if (!totpAvailable()) {
    return (
      <>
        <PageHeader title="Two-step login" />
        <Card className="max-w-xl">
          <p className="text-sm text-slate-600">Two-step login isn&apos;t available on this site yet. A platform admin needs to finish the setup checklist.</p>
        </Card>
      </>
    );
  }

  const [[row], [unusedCodes]] = await Promise.all([
    db.select({ secret: users.totpSecret }).from(users).where(eq(users.id, user.id)),
    db
      .select({ n: count() })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, user.id), isNull(recoveryCodes.usedAt))),
  ]);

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
          <div className="space-y-6">
            <div className="space-y-2">
              <p className="text-sm text-slate-700">
                <span className="font-medium text-emerald-700">Two-step login is on.</span> Lost your phone? Log in with a recovery code.
              </p>
              <p className="text-xs text-slate-500">
                Unused recovery codes remaining: <strong className="text-slate-800">{unusedCodes.n}</strong>
              </p>
            </div>
            <div className="border-t border-slate-100 pt-4">
              <h2 className="mb-1 font-semibold text-slate-900">Regenerate recovery codes</h2>
              <p className="mb-3 text-sm text-slate-600">
                Creates 10 fresh recovery codes and invalidates any previous ones.
              </p>
              <RegenerateCodesForm />
            </div>
            <div className="border-t border-slate-100 pt-4">
              {required ? (
                <p className="text-sm text-slate-600">Admins must keep two-step login on.</p>
              ) : (
                <>
                  <h2 className="mb-3 font-semibold text-slate-900">Turn it off</h2>
                  <DisableTwoStepForm />
                </>
              )}
            </div>
          </div>
        ) : row?.secret ? (
          await SetupSteps(row.secret, user.email)
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              You&apos;ll need an authenticator app, such as Google Authenticator, Microsoft Authenticator, 2FAS or Aegis.
            </p>
            <ActionForm action={startTwoStepSetup}>
              <SubmitButton pendingText="Starting...">Set up two-step login</SubmitButton>
            </ActionForm>
          </div>
        )}
      </Card>
    </>
  );
}

async function SetupSteps(encrypted: string, email: string) {
  const secret = decryptTotpSecret(encrypted);
  const qr = await QRCode.toDataURL(totpUri(secret, email, "ResearchHub"), { margin: 1, width: 200 });
  const grouped = secret.match(/.{1,4}/g)?.join(" ") ?? secret;
  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-semibold text-slate-900">1. Scan this QR code with your app</h2>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL, not a file Next.js could optimise */}
        <img src={qr} alt="QR code for your authenticator app" width={200} height={200} className="mt-3 rounded-md bg-white ring-1 ring-slate-200" />
        <p className="mt-3 text-sm text-slate-600">Can&apos;t scan? Type this key into the app instead:</p>
        <p data-testid="totp-key" className="mt-1 font-mono text-sm break-all text-slate-900">
          {grouped}
        </p>
      </div>
      <div>
        <h2 className="mb-3 font-semibold text-slate-900">2. Enter the code the app shows</h2>
        <ConfirmTwoStepForm />
      </div>
    </div>
  );
}
