// =============================================================
// GROUP INVITE ANSWERS (accept / decline) — tenant-scoped.
// Called from the "Pending invitations" box on /t/[slug]/groups.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupInvites } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { acceptGroupInviteWithTenant } from "@/lib/tenant-core";
import { notify } from "@/lib/notify";
import { emailEnabled } from "@/lib/config";

const InviteIdSchema = z.object({ inviteId: z.string().min(1).max(100) });

export async function acceptInvite(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  const parsed = InviteIdSchema.safeParse({ inviteId: formData.get("inviteId") });
  if (!parsed.success) return;

  // Ensure the invite belongs to THIS tenant before accepting
  const [invite] = await db
    .select({ id: groupInvites.id, tenantId: groupInvites.tenantId })
    .from(groupInvites)
    .where(and(eq(groupInvites.id, parsed.data.inviteId), eq(groupInvites.tenantId, ctx.tenant.id)));
  if (!invite) return;

  const result = await acceptGroupInviteWithTenant(ctx.user, invite.id, {
    requireVerifiedEmail: emailEnabled(),
  });
  if (!result.ok) {
    if (result.reason === "email_unverified") {
      return { message: "Verify your email address before accepting invites." };
    }
    return;
  }

  await notify({
    tenantId: ctx.tenant.id,
    tenantName: ctx.tenant.name,
    userIds: [result.group.supervisorId],
    message: `${ctx.user.name} joined ${result.group.name}`,
    link: `${ctx.basePath}/groups/${result.group.id}`,
    actorId: ctx.user.id,
  });

  revalidatePath(`${ctx.basePath}/groups`);
  revalidatePath(`${ctx.basePath}/groups/${result.group.id}`);
  revalidatePath(`${ctx.basePath}/dashboard`);
}

export async function declineInvite(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  const parsed = InviteIdSchema.safeParse({ inviteId: formData.get("inviteId") });
  if (!parsed.success) return;

  const [invite] = await db
    .select()
    .from(groupInvites)
    .where(
      and(
        eq(groupInvites.id, parsed.data.inviteId),
        eq(groupInvites.tenantId, ctx.tenant.id),
      ),
    );
  if (!invite) return;
  if (invite.email.toLowerCase() !== ctx.user.email.toLowerCase()) return;
  if (invite.status !== "pending") return;

  await db
    .update(groupInvites)
    .set({ status: "declined" })
    .where(and(eq(groupInvites.id, invite.id), eq(groupInvites.tenantId, ctx.tenant.id)));

  revalidatePath(`${ctx.basePath}/groups`);
  revalidatePath(`${ctx.basePath}/groups/${invite.groupId}`);
  revalidatePath(`${ctx.basePath}/dashboard`);
}
