// =============================================================
// CREATE GROUP (tenant admins only)
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import { groupMembers, researchGroups } from "@/db/schema";
import { requireTenantPermission } from "@/lib/tenant";
import { isValidTenantSupervisor } from "@/lib/groups";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";

const GroupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  description: z.string().trim().max(1000, "Keep the description under 1000 characters"),
  supervisorId: z.string().min(1, "Choose a supervisor").max(100),
});

export async function createGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_groups");

  const values = {
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    supervisorId: String(formData.get("supervisorId") ?? ""),
  };
  const parsed = GroupSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  const { name, description, supervisorId } = parsed.data;

  // The dropdown only lists supervisors in this tenant, but re-check server-side
  if (!(await isValidTenantSupervisor(ctx.tenant.id, supervisorId))) {
    return { errors: { supervisorId: ["Choose an active supervisor in this workspace"] }, values };
  }

  const groupId = await db.transaction(async (tx) => {
    const [group] = await tx
      .insert(researchGroups)
      .values({
        tenantId: ctx.tenant.id,
        name,
        description: description || null,
        supervisorId,
      })
      .returning({ id: researchGroups.id });
    // The supervisor is also a member, with the "lead" role
    await tx.insert(groupMembers).values({ groupId: group.id, userId: supervisorId, role: "lead" });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created group ${name}`,
        entityType: "group",
        entityId: group.id,
        groupId: group.id,
      },
      tx,
    );
    return group.id;
  });

  revalidatePath(`${ctx.basePath}/groups`);
  redirect(`${ctx.basePath}/groups/${groupId}`);
}
