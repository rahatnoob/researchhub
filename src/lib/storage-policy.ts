import type { STORAGE_MODES } from "@/db/schema";

type Mode = (typeof STORAGE_MODES)[number];

export type PolicyContext = {
  workspace: { mode: Mode; allowGroupOverride: boolean; allowIndividualOverride: boolean } | null;
  groupMode?: Mode;
  individualOverride: boolean;
};

export function selectDriveScope(
  context: { tenantId: string; groupId: string | null; userId: string },
  policy: PolicyContext,
) {
  const { workspace, groupMode, individualOverride } = policy;
  if (!workspace) return null;
  if (workspace.allowIndividualOverride && individualOverride) {
    return { scope: "individual" as const, id: context.userId };
  }
  const mode = workspace.allowGroupOverride && context.groupId && groupMode ? groupMode : workspace.mode;
  if (mode === "individual") return { scope: mode, id: context.userId };
  if (mode === "group" && context.groupId) return { scope: mode, id: context.groupId };
  // A workspace-wide record has no group storage account.
  return { scope: "workspace" as const, id: context.tenantId };
}
