// =============================================================
// /verify-email/<token> — the link from a "confirm your email" or
// "confirm your new email" message. Works logged in or out.
// The page is sent with no-store and no-referrer (next.config.ts), so the
// token isn't cached or leaked to other sites.
// =============================================================

import Link from "next/link";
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
