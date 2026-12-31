import Link from "next/link";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { turnstileProps } from "@/lib/turnstile-props";
import { Card } from "@/components/ui";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const [params, settings] = await Promise.all([searchParams, getPlatformSettingsCached()]);
  const primary = !settings.multiTenantEnabled ? await getPrimaryTenantCached() : null;
  const next = typeof params.next === "string" && params.next ? params.next : undefined;

  const description = primary
    ? primary.registrationMode === "domains"
      ? `Create your ${primary.name} account. Restricted to ${primary.allowedDomains.map((d) => `@${d}`).join(", ")} emails (or invited members).`
      : primary.registrationMode === "invite"
        ? `Create your ${primary.name} account. Registration is by invitation only.`
        : `Create your ${primary.name} account.`
    : "Create your ResearchHub account to join or create a research workspace.";

  return (
    <>
      <Card padding="p-6 sm:p-8">
        <h1 className="text-xl font-semibold text-slate-900">Create your account</h1>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
        <RegisterForm botCheck={turnstileProps()} next={next} />
      </Card>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{" "}
        <Link
          href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}
          className="font-medium text-indigo-600 hover:text-indigo-700"
        >
          Log in
        </Link>
      </p>
    </>
  );
}
