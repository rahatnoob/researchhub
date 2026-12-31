import Link from "next/link";
import { redirect } from "next/navigation";
import { logout } from "@/app/(auth)/actions";
import { getPlatformSettingsCached, requireTenantAccess } from "@/lib/tenant";
import { Button, Card, PageHeader } from "@/components/ui";

export const metadata = { title: "Workspace suspended" };

export default async function SuspendedPage({ params }: PageProps<"/t/[slug]/suspended">) {
  const [{ slug }, settings] = await Promise.all([params, getPlatformSettingsCached()]);
  const ctx = await requireTenantAccess(slug, { allowSuspended: true });
  if (ctx.tenant.status === "active") redirect(`/t/${ctx.tenant.slug}/dashboard`);

  return (
    <>
      <PageHeader title={`${ctx.tenant.name} is suspended`} />
      <Card className="space-y-4">
        <p className="text-sm text-slate-700">
          {settings.multiTenantEnabled
            ? "Access to this workspace is temporarily suspended by the platform administrator. Your data is safe, and you can still use your other workspaces."
            : "Access to this workspace is temporarily suspended by the platform administrator. Your data is safe — contact a platform super-admin to restore access."}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {settings.multiTenantEnabled && (
            <Link href="/workspaces" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
              ← Back to your workspaces
            </Link>
          )}
          <form action={logout}>
            <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">
              Log out
            </Button>
          </form>
        </div>
      </Card>
    </>
  );
}
