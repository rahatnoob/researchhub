// =============================================================
// /login/two-step — step 2 of logging in for accounts with two-step
// login. Only reachable with the short-lived "pending" cookie that the
// password step sets (src/lib/session.ts).
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { getPendingLogin } from "@/lib/session";
import { Card } from "@/components/ui";
import { TwoStepLoginForm } from "./two-step-form";

export const metadata = { title: "Two-step login" };

export default async function TwoStepLoginPage() {
  if (!(await getPendingLogin())) redirect("/login?expired=1");
  return (
    <>
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Two-step login</h1>
        <p className="mt-1 text-sm text-slate-600">Open your authenticator app and enter the code for this account.</p>
        <TwoStepLoginForm />
      </Card>
      <p className="mt-6 text-center text-sm text-slate-600">
        Lost your phone and your recovery codes? Ask your lab admin to reset two-step login.{" "}
        <Link href="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
          Start again
        </Link>
      </p>
    </>
  );
}
