import Link from "next/link";
import { getPlatformSettingsCached } from "@/lib/tenant";
import { Card, PageHeader } from "@/components/ui";

export const metadata = { title: "No access" };

export default async function TenantForbiddenPage({ params }: PageProps<"/t/[slug]/forbidden">) {
  const [{ slug }, settings] = await Promise.all([params, getPlatformSettingsCached()]);

  return (
    <>
      <PageHeader title="No access" description="You don't have permission to open this page." />
      <Card className="max-w-lg space-y-3">
        <p className="text-sm text-slate-600">
          Contact your workspace admin or group supervisor if you think you should have access.
        </p>
        <div className="flex flex-wrap gap-4 text-sm font-medium">
          <Link href={`/t/${slug}/dashboard`} className="text-indigo-600 hover:text-indigo-700">
            ← Back to dashboard
          </Link>
          {settings.multiTenantEnabled && (
            <Link href="/workspaces" className="text-slate-600 hover:text-slate-900">
              All workspaces
            </Link>
          )}
        </div>
      </Card>
    </>
  );
}
