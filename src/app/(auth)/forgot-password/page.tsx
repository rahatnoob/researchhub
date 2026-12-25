// /forgot-password — ask for a password reset link by email.
// Always gives the same answer, so it can't be used to find out who has an account.
import Link from "next/link";
import { turnstileProps } from "@/lib/turnstile-props";
import { Card } from "@/components/ui";
import { ForgotForm } from "./forgot-form";

export const metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Forgot your password?</h1>
        <p className="mt-1 text-sm text-slate-600">Enter your account&apos;s email and we&apos;ll send you a link to choose a new one.</p>
        <ForgotForm botCheck={turnstileProps()} />
      </Card>
      <p className="mt-6 text-center text-sm text-slate-600">
        <Link href="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
          Back to log in
        </Link>
      </p>
    </>
  );
}
