import { LegacyResearchFiles } from "@/components/drive/legacy-files";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { DriveConnectionButton } from "@/components/drive/connect-button";
import { DriveStatus } from "@/components/drive/settings";
import { IndividualPolicyForm } from "@/components/drive/forms";
import { driveOAuth, personalDrive } from "@/lib/personal-drive";
import { storagePolicyContext } from "@/lib/drive-policy";
import { requireTenantAccess } from "@/lib/tenant";

export default async function StoragePage({ params, searchParams }: PageProps<"/t/[slug]/storage">) {
  const { slug } = await params;
  const ctx = await requireTenantAccess(slug);
  const query = await searchParams;
  const enabled = !!driveOAuth();
  const [policy, connection] = enabled
    ? await Promise.all([storagePolicyContext(ctx.tenant.id, null, ctx.user.id), personalDrive(ctx.user.id)])
    : [null, null];
  return (
    <>
      <PageHeader title="Drive storage" description={ctx.tenant.name} />
      <Card className="max-w-xl space-y-3">
        {!enabled ? <p>Google Drive is unavailable.</p> : (
          <>
            <DriveStatus value={typeof query.drive === "string" ? query.drive : undefined} />
            <p>{connection?.sealedToken ? "Your Drive is connected." : "Connect your Drive for personal Zotero sync and individual storage."}</p>
            {connection?.sealedToken
              ? <Link href="/account/zotero" className="underline">Manage your Drive connection</Link>
              : <DriveConnectionButton scope="member" slug={slug} />}
            {policy?.workspace?.allowIndividualOverride
              ? <IndividualPolicyForm slug={slug} enabled={policy.individualOverride} />
              : <p>This workspace manages storage for shared research files.</p>}
          </>
        )}
      </Card>
      {policy?.workspace && (
        <LegacyResearchFiles ctx={ctx}
          kind={query.migration === "study" || query.migration === "attachment" ? query.migration : "manuscript"}
          cursor={typeof query.after === "string" ? query.after.slice(0, 100) : ""} />
      )}
    </>
  );
}
