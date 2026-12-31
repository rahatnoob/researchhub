import Link from "next/link";
import { getPlatformSettingsCached } from "@/lib/tenant";
import { Card, PageHeader } from "@/components/ui";

export const metadata = { title: "No access" };

export default async function ForbiddenPage() {
  const settings = await getPlatformSettingsCached();

  return (
    <>
      <PageHeader title="No access" description="You don't have permission to open this page." />
      <Card className="max-w-lg">
        <p className="text-sm text-slate-600">
          If you believe you should have access to this workspace or resource, contact the workspace admin.
        </p>
        <Link
          href={settings.multiTenantEnabled ? "/workspaces" : "/"}
          className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
          {settings.multiTenantEnabled ? "← Back to your workspaces" : "← Back to workspace"}
        </Link>
      </Card>
    </>
  );
}
