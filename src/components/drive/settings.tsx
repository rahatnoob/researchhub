import { Card } from "@/components/ui";
import { scopedDrive, driveOAuth } from "@/lib/personal-drive";
import { storagePolicyContext } from "@/lib/drive-policy";
import { ManagedPolicyForm } from "./forms";
import { DriveConnectionButton } from "./connect-button";

export function DriveStatus({ value }: { value?: string }) {
  const status = value === "connected" ? "Google Drive connected."
    : value === "different-account" ? "Reconnect the same Google account to preserve access to existing files."
    : value === "failed" ? "Google Drive could not be connected. Try again." : null;
  return status ? <p role="status" className="text-sm">{status}</p> : null;
}

export async function ManagedDriveSettings({ slug, tenantId, groupId, userId, status }: {
  slug: string; tenantId: string; groupId?: string; userId: string; status?: string;
}) {
  if (!driveOAuth()) return null;
  const scope = groupId ? "group" : "workspace";
  const [policy, connection] = await Promise.all([
    storagePolicyContext(tenantId, groupId ?? null, userId),
    scopedDrive(scope, groupId ?? tenantId),
  ]);
  const connected = !!connection?.sealedToken;
  return (
    <Card className="mb-6 max-w-2xl space-y-3">
      <h2 className="font-semibold">Google Drive storage</h2>
      <p className="text-sm">Policy changes apply to new uploads in supported workflows. The account holder can access files directly in Drive.</p>
      {!policy.workspace && <p className="text-sm">This workspace still uses its existing storage.</p>}
      <DriveStatus value={status} />
      <p className="text-sm">{connected ? "Drive connected" : "Drive disconnected"}</p>
      {!connected && (groupId
        ? <DriveConnectionButton scope="group" slug={slug} groupId={groupId} />
        : <DriveConnectionButton scope="workspace" slug={slug} />)}
      <ManagedPolicyForm slug={slug} groupId={groupId} policy={policy} connected={connected} />
    </Card>
  );
}
