"use client";

import { useActionState } from "react";
import { Button, SelectField } from "@/components/ui";
import { ConfirmButton } from "@/components/confirm-button";
import type { PolicyContext } from "@/lib/storage-policy";
import { saveIndividualStorage, saveManagedStorage } from "./actions";

export function ManagedPolicyForm({ slug, groupId, policy, connected }: {
  slug: string; groupId?: string; policy: PolicyContext; connected: boolean;
}) {
  const [state, action, pending] = useActionState(saveManagedStorage, {});
  const maySave = !groupId || !!policy.workspace?.allowGroupOverride;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      {groupId && <input type="hidden" name="groupId" value={groupId} />}
      <SelectField label={groupId ? "Group storage mode" : "Workspace default"} name="mode"
        disabled={!maySave} defaultValue={groupId ? policy.groupMode ?? "inherit" : policy.workspace?.mode ?? "individual"}
        options={[
          ...(groupId ? [{ value: "inherit", label: "Use workspace default" }] : []),
          { value: "individual", label: "Uploader’s Google Drive" },
          { value: "group", label: "Group Google Drive" },
          { value: "workspace", label: "Workspace Google Drive" },
        ]} />
      {!groupId && (
        <div className="space-y-2">
          <label className="block"><input type="checkbox" name="allowGroupOverride"
            defaultChecked={policy.workspace?.allowGroupOverride} /> Allow group admins to override the default</label>
          <label className="block"><input type="checkbox" name="allowIndividualOverride"
            defaultChecked={policy.workspace?.allowIndividualOverride} /> Allow members to choose their own Drive</label>
        </div>
      )}
      {!maySave && <p className="text-sm">This workspace manages the group’s storage mode.</p>}
      <div className="flex flex-wrap gap-2">
        {maySave && <Button type="submit" name="operation" value="save" disabled={pending}>Save policy</Button>}
        {connected && <ConfirmButton variant="secondary" name="operation" value="disconnect"
          message="Disconnect this Drive? Files on this connection will be unavailable until it is reconnected.">Disconnect Drive</ConfirmButton>}
      </div>
      {(state?.message || state?.success) && <p role="status">{state?.message ?? state?.success}</p>}
    </form>
  );
}

export function IndividualPolicyForm({ slug, enabled }: { slug: string; enabled: boolean }) {
  const [state, action, pending] = useActionState(saveIndividualStorage, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="slug" value={slug} />
      <label className="block"><input type="checkbox" name="individual" defaultChecked={enabled} /> Use my Drive for new uploads in this workspace</label>
      <Button type="submit" disabled={pending}>Save preference</Button>
      {(state?.message || state?.success) && <p role="status">{state?.message ?? state?.success}</p>}
    </form>
  );
}
