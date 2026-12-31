"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { driveConnections, groupStoragePolicies, individualStorageOverrides, STORAGE_MODES, workspaceStoragePolicies } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { managedDriveScope, storagePolicyContext } from "@/lib/drive-policy";
import type { FormState } from "@/lib/form-state";
import { driveOAuth } from "@/lib/personal-drive";
import { rateLimit } from "@/lib/rate-limit";
import { getTenantApiAccess } from "@/lib/tenant";

export async function saveManagedStorage(_: FormState, form: FormData): Promise<FormState> {
  if (!driveOAuth()) return { message: "Google Drive is unavailable." };
  const slug = String(form.get("slug") ?? "").slice(0, 100);
  const groupId = String(form.get("groupId") ?? "").slice(0, 100) || undefined;
  const target = await managedDriveScope(slug, groupId);
  if (!target) return { message: "You do not have permission to manage this storage." };
  const { ctx } = target;
  const limit = await rateLimit("settings", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };
  const operation = form.get("operation");
  if (operation === "disconnect") {
    await db.update(driveConnections).set({ sealedToken: null })
      .where(and(eq(driveConnections.scope, target.scope), eq(driveConnections.scopeId, target.id)));
    await logActivity({
      tenantId: ctx.tenant.id, actorId: ctx.user.id, groupId, action: "disconnected Google Drive", entityType: "storage", entityId: target.id,
    });
    revalidatePath(target.path);
    return { success: "Drive disconnected." };
  }
  if (operation !== "save") return { message: "Invalid storage action." };
  const mode = form.get("mode");
  const parsed = z.enum(STORAGE_MODES).safeParse(mode);
  if (!parsed.success && (!groupId || mode !== "inherit")) return { message: "Choose a storage mode." };

  const updated = await db.transaction(async (tx) => {
    if (groupId) {
      const policy = await storagePolicyContext(ctx.tenant.id, groupId, ctx.user.id, tx);
      if (!policy.workspace?.allowGroupOverride) return false;
      if (parsed.success) {
        await tx.insert(groupStoragePolicies).values({ groupId, mode: parsed.data })
          .onConflictDoUpdate({ target: groupStoragePolicies.groupId, set: { mode: parsed.data } });
      } else {
        await tx.delete(groupStoragePolicies).where(eq(groupStoragePolicies.groupId, groupId));
      }
    } else if (parsed.success) {
      const policy = {
        mode: parsed.data,
        allowGroupOverride: form.get("allowGroupOverride") === "on",
        allowIndividualOverride: form.get("allowIndividualOverride") === "on",
      };
      await tx.insert(workspaceStoragePolicies).values({ tenantId: ctx.tenant.id, ...policy })
        .onConflictDoUpdate({ target: workspaceStoragePolicies.tenantId, set: policy });
    }
    await logActivity({
      tenantId: ctx.tenant.id, actorId: ctx.user.id, groupId, action: "updated Drive storage policy", entityType: "storage", entityId: target.id,
    }, tx);
    return true;
  });
  if (!updated) return { message: "The workspace does not allow group storage overrides." };
  revalidatePath(target.path);
  return { success: "Storage policy saved for new uploads." };
}

export async function saveIndividualStorage(_: FormState, form: FormData): Promise<FormState> {
  if (!driveOAuth()) return { message: "Google Drive is unavailable." };
  const access = await getTenantApiAccess(String(form.get("slug") ?? "").slice(0, 100));
  if (!access.ok) return { message: "Workspace unavailable." };
  const { ctx } = access;
  const limit = await rateLimit("settings", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };
  const saved = await db.transaction(async (tx) => {
    const policy = await storagePolicyContext(ctx.tenant.id, null, ctx.user.id, tx);
    if (!policy.workspace?.allowIndividualOverride) return false;
    if (form.get("individual") === "on") {
      await tx.insert(individualStorageOverrides).values({ tenantId: ctx.tenant.id, userId: ctx.user.id }).onConflictDoNothing();
    } else {
      await tx.delete(individualStorageOverrides).where(and(
        eq(individualStorageOverrides.tenantId, ctx.tenant.id), eq(individualStorageOverrides.userId, ctx.user.id),
      ));
    }
    return true;
  });
  if (!saved) return { message: "This workspace does not allow individual storage overrides." };
  revalidatePath(ctx.basePath + "/storage");
  return { success: "Storage preference saved for new uploads." };
}
