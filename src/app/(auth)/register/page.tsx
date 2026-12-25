import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { turnstileProps } from "@/lib/turnstile-props";
import { Card } from "@/components/ui";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Create account" };

export default async function RegisterPage() {
  // Tell people up front if sign-up is limited (the server enforces it too)
  const settings = await getSettings();
  const limit =
    settings.registrationMode === "domains"
      ? `Use your ${settings.allowedDomains.map((d) => "@" + d).join(" or ")} email address.`
      : settings.registrationMode === "invite"
        ? "Registration is by invitation: use the email address a supervisor invited."
        : null;
  return (
    <>
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Create your account</h1>
        <p className="mt-1 text-sm text-slate-600">
          You&apos;ll join as a researcher. An admin can change your role later.
        </p>
        {limit && <p className="mt-2 rounded-md bg-indigo-50 px-3 py-2 text-sm text-indigo-800">{limit}</p>}
        <RegisterForm botCheck={turnstileProps()} />
      </Card>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
          Log in
        </Link>
      </p>
    </>
  );
}
