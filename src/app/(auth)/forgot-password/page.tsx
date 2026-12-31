// /forgot-password — ask for a password reset link by email.
// Always gives the same answer, so it can't be used to find out who has an account.
import Link from "next/link";
import { emailMode } from "@/lib/config";
import { turnstileProps } from "@/lib/turnstile-props";
import { Card } from "@/components/ui";
import { ForgotForm } from "./forgot-form";

export const metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  const mailOff = emailMode() === "off";

  return (
    <>
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Forgot your password?</h1>
        {mailOff ? (
          <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
            Password reset emails aren&apos;t configured on this site yet. Contact a platform super-admin to reset your password and receive a temporary one.
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-slate-600">
              Enter your account&apos;s email and we&apos;ll send you a link to choose a new one.
            </p>
            <ForgotForm botCheck={turnstileProps()} />
          </>
        )}
      </Card>
      <p className="mt-6 text-center text-sm text-slate-600">
        <Link href="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
          Back to log in
        </Link>
      </p>
    </>
  );
}
