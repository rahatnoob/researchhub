// =============================================================
// GROUP INVITE ANSWERS (accept / decline)
// Called from the "Pending invitations" box on /groups.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupInvites, groupMembers, researchGroups } from "@/db/schema";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { emailEnabled } from "@/lib/config";

const InviteIdSchema = z.object({ inviteId: z.string().min(1).max(100) });

// Find the invite and make sure it really belongs to the logged-in
// user and hasn't been answered yet. Returns undefined otherwise,
// so nobody can accept someone else's invite by guessing its id.
async function loadOwnPendingInvite(user: CurrentUser, formData: FormData) {
  const parsed = InviteIdSchema.safeParse({ inviteId: formData.get("inviteId") });
  if (!parsed.success) return undefined;

  const [invite] = await db.select().from(groupInvites).where(eq(groupInvites.id, parsed.data.inviteId));
  if (!invite) return undefined;
  if (invite.email.toLowerCase() !== user.email.toLowerCase()) return undefined;
  if (invite.status !== "pending") return undefined;
  return invite;
}

export async function acceptInvite(formData: FormData) {
  const user = await requireUser();
  // An invite goes to an email address, so only someone who proved
  // they own that address may accept it. (requireUser's "verify" gate already
  // stops unverified users; this makes the rule explicit here too.)
  if (!user.emailVerified && emailEnabled()) return { message: "Verify your email address before accepting invites." };
  const invite = await loadOwnPendingInvite(user, formData);
  if (!invite) return; // nothing to do; the page refresh will show the real state

  const [group] = await db.select().from(researchGroups).where(eq(researchGroups.id, invite.groupId));
  if (!group) return;

  // A transaction = all of these happen together, or none do
  await db.transaction(async (tx) => {
    // onConflictDoNothing: if they're somehow already a member, don't crash
    await tx.insert(groupMembers).values({ groupId: group.id, userId: user.id, role: "member" }).onConflictDoNothing();
    await tx.update(groupInvites).set({ status: "accepted" }).where(eq(groupInvites.id, invite.id));
    await notify({ userIds: [group.supervisorId], message: `${user.name} joined ${group.name}`, link: `/groups/${group.id}`, actorId: user.id, groupId: group.id }, tx);
    await logActivity({
      actorId: user.id,
      action: `joined group ${group.name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    }, tx);
  });

  revalidatePath("/groups");
  revalidatePath(`/groups/${group.id}`);
  revalidatePath("/dashboard");
}

export async function declineInvite(formData: FormData) {
  const user = await requireUser();
  const invite = await loadOwnPendingInvite(user, formData);
  if (!invite) return;

  await db.update(groupInvites).set({ status: "declined" }).where(eq(groupInvites.id, invite.id));

  revalidatePath("/groups");
  revalidatePath(`/groups/${invite.groupId}`);
  revalidatePath("/dashboard");
}
