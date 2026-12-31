// =============================================================
// /verify-email/<token> — the link from a "confirm your email" or
// "confirm your new email" message.
// Both work only when logged in as the account they were made for.
// The page is sent with no-store and no-referrer (next.config.ts), so the
// token isn't cached or leaked to other sites.
// =============================================================

import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { findEmailToken } from "@/lib/email-tokens";
import { Card } from "@/components/ui";
import { ConfirmEmailForm } from "./confirm-form";

export const metadata = { title: "Confirm your email" };

export default async function ConfirmEmailPage({ params }: PageProps<"/verify-email/[token]">) {
  const { token } = await params;
  const found = await findEmailToken(token, ["verify", "change_email"]);

  if (!found.ok) {
    const why =
      found.reason === "expired"
        ? "This link has expired (links work for 24 hours)."
        : found.reason === "used"
          ? "This link was already used."
          : "This link isn't valid. Check that you copied the whole address.";
    return (
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Link not valid</h1>
        <p className="mt-2 text-sm text-slate-600">{why}</p>
        <p className="mt-4 text-sm text-slate-600">
          Log in and use <strong>Resend link</strong> to get a new one.{" "}
          <Link href="/verify-email" className="font-medium text-indigo-600 hover:text-indigo-700">
            Resend a link
          </Link>
        </p>
      </Card>
    );
  }

  const isChange = found.purpose === "change_email";

  // The action checks this again: hiding the button isn't security
  const current = await getCurrentUser();
  if (current?.id !== found.userId) {
    return (
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">{current ? "This link is for a different account" : "Log in first"}</h1>
        {current ? (
          <p className="mt-2 text-sm text-slate-600">
            Log out, log in to the account this link was sent for, then open the link again.{" "}
            <Link href="/dashboard" className="font-medium text-indigo-600 hover:text-indigo-700">
              Go to the dashboard
            </Link>
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">
              {isChange
                ? "To use this email address, log in to the account you're changing. If you didn't ask for this, you can ignore the email."
                : "To confirm your email, log in with the account you signed up with. If you didn't create an account, you can ignore the email."}
            </p>
            <Link
              href={`/login?next=${encodeURIComponent(`/verify-email/${token}`)}`}
              className="mt-6 inline-flex items-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              Log in to continue
            </Link>
          </>
        )}
      </Card>
    );
  }

  return (
    <Card padding="p-6 sm:p-8">
      <h1 className="text-xl font-semibold text-slate-900">{isChange ? "Confirm your new email" : "Confirm your email"}</h1>
      <p className="mt-2 text-sm text-slate-600">
        {isChange ? `Use ${found.newEmail} as your account's email address?` : "Click the button to confirm your email address."}
      </p>
      <ConfirmEmailForm token={token} label={isChange ? "Use this email" : "Confirm my email"} />
    </Card>
  );
}
