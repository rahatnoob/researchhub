import "server-only";
import { z } from "zod";
import { getTenantApiAccess } from "@/lib/tenant";
import { managedDriveScope } from "@/lib/drive-policy";

export const driveTarget = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("individual") }),
  z.object({ scope: z.literal("workspace"), slug: z.string().min(1).max(100) }),
  z.object({ scope: z.literal("group"), slug: z.string().min(1).max(100), groupId: z.string().min(1).max(100) }),
  z.object({ scope: z.literal("member"), slug: z.string().min(1).max(100) }),
]);

export type DriveTarget = z.infer<typeof driveTarget>;

export async function authorizedDriveTarget(target: DriveTarget, userId: string) {
  if (target.scope === "individual") return { scope: "individual" as const, id: userId, path: "/account/zotero" };
  if (target.scope === "member") {
    const access = await getTenantApiAccess(target.slug);
    if (!access.ok || access.ctx.user.id !== userId) return null;
    return { scope: "individual" as const, id: userId, path: access.ctx.basePath + "/storage" };
  }
  const managed = await managedDriveScope(target.slug, target.scope === "group" ? target.groupId : undefined);
  return managed?.ctx.user.id === userId ? managed : null;
}
