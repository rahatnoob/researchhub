import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { logout } from "@/app/(auth)/actions";
import { getCurrentUser } from "@/lib/auth";
import { emailEnabled } from "@/lib/config";
import { tenantLogoUrl } from "@/lib/settings";
import { evaluateJoinEligibility } from "@/lib/tenant-core";
import {
  getPlatformSettingsCached,
  getPrimaryTenantCached,
  getTenantBySlugCached,
  isTenantEnabledByPlatform,
} from "@/lib/tenant";
import { ActionForm } from "@/components/action-form";
import { Logo } from "@/components/logo";
import { SubmitButton } from "@/components/submit-button";
import { ToastProvider } from "@/components/toast";
import { Button, Card, primaryLinkClass, secondaryLinkClass } from "@/components/ui";
import { joinWorkspaceAction } from "./actions";

export async function generateMetadata({ params }: PageProps<"/join/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await getTenantBySlugCached(slug);
  if (!tenant) return { title: "Workspace not found" };
  const logo = tenantLogoUrl(tenant);
  return {
    title: `Join ${tenant.name}`,
    description: tenant.description ?? `Join ${tenant.name} on ResearchHub`,
    ...(logo && { icons: { icon: [{ url: logo, type: tenant.logoType ?? undefined }] } }),
  };
}

export default async function JoinWorkspacePage({ params }: PageProps<"/join/[slug]">) {
  const { slug } = await params;
  const tenant = await getTenantBySlugCached(slug);
  if (!tenant) notFound();
  if (tenant.slug !== slug) redirect(`/join/${tenant.slug}`);

  const [user, settings] = await Promise.all([getCurrentUser(), getPlatformSettingsCached()]);
  const enabledByPlatform = await isTenantEnabledByPlatform(tenant.id, settings);
  const primary = !enabledByPlatform ? await getPrimaryTenantCached() : null;
  const nextPath = `/join/${tenant.slug}`;

  const policyNote =
    tenant.registrationMode === "domains"
      ? `Restricted to ${tenant.allowedDomains.map((d) => `@${d}`).join(", ")} email addresses (or invited members).`
      : tenant.registrationMode === "invite"
        ? "Invitation only."
        : "Open to any ResearchHub account.";

  const eligibility =
    user && enabledByPlatform && tenant.status === "active"
      ? await evaluateJoinEligibility(tenant, user, { requireVerifiedEmail: emailEnabled() })
      : null;

  const backHref = settings.multiTenantEnabled ? "/workspaces" : "/";
  const backLabel = settings.multiTenantEnabled ? "← Back to workspaces" : "← Back";

  return (
    <ToastProvider>
      <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-8">
        <Logo tenant={tenant} withText withDescription />
      </div>
      <div className="w-full max-w-md">
        <Card padding="p-6 sm:p-8" className="space-y-4">
          <h1 className="text-xl font-semibold text-slate-900">Join {tenant.name}</h1>
          <p className="text-sm text-slate-600">{policyNote}</p>

          {!enabledByPlatform ? (
            <div className="space-y-3">
              <div role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                This workspace is currently unavailable because single-tenant mode is enabled.
              </div>
              {primary && (
                <Link href="/" className={`${primaryLinkClass} w-full`}>
                  Go to {primary.name} →
                </Link>
              )}
            </div>
          ) : tenant.status !== "active" ? (
            <div role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              This workspace is currently suspended and isn&apos;t accepting new members.
            </div>
          ) : !user ? (
            <div className="flex flex-col gap-2 pt-2">
              <Link href={`/login?next=${encodeURIComponent(nextPath)}`} className={`${primaryLinkClass} w-full`}>
                Log in to join
              </Link>
              <Link href={`/register?next=${encodeURIComponent(nextPath)}`} className={`${secondaryLinkClass} w-full`}>
                Create an account
              </Link>
            </div>
          ) : eligibility?.allowed ? (
            <ActionForm action={joinWorkspaceAction} className="pt-2">
              <input type="hidden" name="slug" value={tenant.slug} />
              <SubmitButton className="w-full" pendingText="Joining...">
                Join {tenant.name}
              </SubmitButton>
            </ActionForm>
          ) : eligibility?.reason === "already_member" ? (
            <Link href={`/t/${tenant.slug}/dashboard`} className={`${primaryLinkClass} w-full`}>
              Open workspace →
            </Link>
          ) : eligibility?.reason === "membership_disabled" ? (
            <div className="space-y-3">
              <div role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
                Your access to this workspace has been disabled. Contact the workspace admin.
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
                <Link href={backHref} className="font-medium text-indigo-600 hover:underline">
                  {backLabel}
                </Link>
                <form action={logout}>
                  <Button type="submit" variant="ghost" className="px-2 py-1 text-xs">
                    Log out
                  </Button>
                </form>
              </div>
            </div>
          ) : eligibility?.reason === "email_unverified" ? (
            <div className="space-y-3">
              <p className="text-sm text-amber-800">Please verify your email address ({user.email}) before joining.</p>
              <Link href="/verify-email" className={`${secondaryLinkClass} w-full`}>
                Verify my email
              </Link>
            </div>
          ) : eligibility?.reason === "domain_not_allowed" ? (
            <div className="space-y-3">
              <div role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Your email ({user.email}) doesn&apos;t match this workspace&apos;s allowed domains.
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
                <Link href={backHref} className="font-medium text-indigo-600 hover:underline">
                  {backLabel}
                </Link>
                <form action={logout}>
                  <Button type="submit" variant="ghost" className="px-2 py-1 text-xs">
                    Log out
                  </Button>
                </form>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                You need an invitation to join {tenant.name}. Ask a workspace admin or group supervisor to invite {user.email}.
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
                <Link href={backHref} className="font-medium text-indigo-600 hover:underline">
                  {backLabel}
                </Link>
                <form action={logout}>
                  <Button type="submit" variant="ghost" className="px-2 py-1 text-xs">
                    Log out
                  </Button>
                </form>
              </div>
            </div>
          )}
        </Card>
      </div>
    </main>
    </ToastProvider>
  );
}
