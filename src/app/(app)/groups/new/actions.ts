// =============================================================
// CREATE GROUP (admins only)
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupMembers, researchGroups, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";

const GroupSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  description: z.string().trim().max(1000, "Keep the description under 1000 characters"),
  supervisorId: z.string().min(1, "Choose a supervisor").max(100),
});

export async function createGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireRole("admin"); // checked here, not just by hiding the button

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

  // The dropdown only lists supervisors, but a tampered form could send any id
  const [supervisor] = await db.select({ role: users.role }).from(users).where(eq(users.id, supervisorId));
  if (supervisor?.role !== "supervisor") {
    return { errors: { supervisorId: ["Choose a user with the supervisor role"] }, values };
  }

  const groupId = await db.transaction(async (tx) => {
    const [group] = await tx
      .insert(researchGroups)
      .values({ name, description: description || null, supervisorId })
      .returning({ id: researchGroups.id });
    // The supervisor is also a member, with the "lead" role
    await tx.insert(groupMembers).values({ groupId: group.id, userId: supervisorId, role: "lead" });
    await logActivity({
      actorId: admin.id,
      action: `created group ${name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    }, tx);
    return group.id;
  });

  revalidatePath("/groups");
  redirect(`/groups/${groupId}`); // redirect() must be outside try/transaction blocks
}
