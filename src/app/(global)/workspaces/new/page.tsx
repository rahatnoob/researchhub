import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getPlatformSettingsCached } from "@/lib/tenant";
import { turnstileProps } from "@/lib/turnstile-props";
import { Card, PageHeader } from "@/components/ui";
import { NewWorkspaceForm } from "./new-workspace-form";

export const metadata = { title: "Create workspace" };

export default async function NewWorkspacePage() {
  await requireUser();
  const settings = await getPlatformSettingsCached();
  if (!settings.multiTenantEnabled) redirect("/");
  if (!settings.allowSelfServeWorkspaces) redirect("/forbidden");

  return (
    <>
      <PageHeader
        title="Create a workspace"
        description="Start a separate lab or department workspace. You'll become its admin."
      />
      <Card className="max-w-xl">
        <NewWorkspaceForm botCheck={turnstileProps()} />
      </Card>
      <p className="mt-4 text-sm">
        <Link href="/workspaces" className="text-slate-600 hover:text-slate-900">
          ← Back to workspaces
        </Link>
      </p>
    </>
  );
}
