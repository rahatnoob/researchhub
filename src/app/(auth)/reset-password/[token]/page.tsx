// =============================================================
// /reset-password/<token> — the link from a "reset your password" email.
// Valid for 30 minutes, once. Opening the page doesn't use the link up;
// only saving a new password does. Sent with no-store + no-referrer.
// =============================================================

import Link from "next/link";
import { findEmailToken } from "@/lib/email-tokens";
import { Card } from "@/components/ui";
import { ResetForm } from "./reset-form";

export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ params }: PageProps<"/reset-password/[token]">) {
  const { token } = await params;
  const found = await findEmailToken(token, ["reset"]);
  return (
    <Card padding="p-6 sm:p-8">
      {found.ok ? (
        <>
          <h1 className="text-xl font-semibold text-slate-900">Choose a new password</h1>
          <p className="mt-1 text-sm text-slate-600">After saving, every device is logged out and you log in again.</p>
          <ResetForm token={token} />
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold text-slate-900">Link not valid</h1>
          <p className="mt-2 text-sm text-slate-600">
            {found.reason === "expired"
              ? "This reset link has expired (links work for 30 minutes)."
              : found.reason === "used"
                ? "This reset link was already used."
                : "This reset link isn't valid."}
          </p>
          <Link href="/forgot-password" className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700">
            Ask for a new link
          </Link>
        </>
      )}
    </Card>
  );
}
