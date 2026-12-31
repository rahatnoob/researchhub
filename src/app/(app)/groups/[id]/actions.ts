// =============================================================
// GROUP DETAIL ACTIONS
// Invite / cancel invite / remove member / edit / delete.
// Every action re-checks permissions here on the server.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  groupInvites,
  groupMembers,
  projects,
  researchGroups,
  submissions,
  users,
} from "@/db/schema";
import { requireRole, requireUser } from "@/lib/auth";
import { canManageGroup, getGroup } from "@/lib/groups";
import { removeFromProjects } from "@/lib/projects";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess } from "@/lib/security-log";

// Load the group named in the form and make sure the user may manage it.
// Unknown group → 404 page. Not allowed → /forbidden.
async function loadManagedGroup(formData: FormData) {
  const user = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const group = await getGroup(groupId);
  if (!group) notFound();
  if (!canManageGroup(user, group)) return denyAccess(user, "manage group");
  return { user, group };
}

// Refresh every page that shows group data
function refreshGroupPages(groupId: string) {
  revalidatePath("/groups");
  revalidatePath(`/groups/${groupId}`);
  revalidatePath("/dashboard");
}

// ---------------- INVITE A MEMBER ----------------

const InviteSchema = z.object({
  email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
});

export async function inviteMember(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, group } = await loadManagedGroup(formData);

  const values = { email: String(formData.get("email") ?? "") };
  const parsed = InviteSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  const { email } = parsed.data;

  // At most 30 invites per hour per user
  const limit = await rateLimit("invite", user.id, user.id);
  if (!limit.ok) return { message: limit.message, values };

  // Does this person already have an account? Are they already in the group?
  const [invitee] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (invitee) {
    const [member] = await db
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, invitee.id)));
    if (member) return { errors: { email: ["This person is already a member"] }, values };
  }

  const [existingInvite] = await db
    .select({ id: groupInvites.id })
    .from(groupInvites)
    .where(and(eq(groupInvites.groupId, group.id), eq(groupInvites.email, email), eq(groupInvites.status, "pending")));
  if (existingInvite) return { errors: { email: ["This email already has a pending invite"] }, values };

  await db.transaction(async (tx) => {
    await tx.insert(groupInvites).values({ groupId: group.id, email, invitedById: user.id });
    // People without an account yet will see the invite after they register with this email
    if (invitee) {
      // groupId null: the invited person isn't in the group yet
      await notify({ userIds: [invitee.id], message: `You've been invited to join ${group.name}`, link: "/groups", actorId: user.id, groupId: null }, tx);
    }
    await logActivity({
      actorId: user.id,
      action: `invited ${email} to ${group.name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    }, tx);
  });

  refreshGroupPages(group.id);
  return {
    success: invitee
      ? `Invitation sent to ${email}`
      : `Invitation saved for ${email}. No account uses this email yet: they'll see it after registering.`,
  };
}

// ---------------- CANCEL AN INVITE ----------------

const InviteIdSchema = z.object({ inviteId: z.string().min(1).max(100) });

export async function cancelInvite(formData: FormData) {
  const { group } = await loadManagedGroup(formData);
  const parsed = InviteIdSchema.safeParse({ inviteId: formData.get("inviteId") });
  if (!parsed.success) return;

  // The invite must belong to THIS group (the user only manages this one)
  await db
    .delete(groupInvites)
    .where(
      and(
        eq(groupInvites.id, parsed.data.inviteId),
        eq(groupInvites.groupId, group.id),
        eq(groupInvites.status, "pending"),
      ),
    );

  refreshGroupPages(group.id);
}

// ---------------- REMOVE A MEMBER ----------------

const MemberSchema = z.object({ userId: z.string().min(1).max(100) });

export async function removeMember(formData: FormData) {
  const { user, group } = await loadManagedGroup(formData);
  const parsed = MemberSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return;
  const { userId } = parsed.data;

  // The supervisor (lead) can't be removed; an admin changes the supervisor instead
  if (userId === group.supervisorId) return;

  const [member] = await db
    .select({ role: groupMembers.role, name: users.name })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
  if (!member || member.role === "lead") return;

  await db.transaction(async (tx) => {
    await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, userId)));
    // Leaving the group also means leaving all of its projects
    const groupProjects = await tx.select({ id: projects.id }).from(projects).where(eq(projects.groupId, group.id));
    await removeFromProjects(
      tx,
      userId,
      groupProjects.map((p) => p.id),
    );
    await logActivity({
      actorId: user.id,
      action: `removed ${member.name} from ${group.name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    }, tx);
  });

  refreshGroupPages(group.id);
  revalidatePath("/projects", "layout");
  revalidatePath("/tasks", "layout");
}

// ---------------- EDIT GROUP ----------------

const EditSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  description: z.string().trim().max(1000, "Keep the description under 1000 characters"),
  supervisorId: z.string().max(100).optional(),
});

export async function updateGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, group } = await loadManagedGroup(formData);

  const values = {
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    supervisorId: String(formData.get("supervisorId") ?? ""),
  };
  const parsed = EditSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  const { name, description } = parsed.data;

  // Only admins may change the supervisor. For anyone else we simply
  // ignore that field, even if a tampered form sends it.
  const newSupervisorId =
    user.role === "admin" && parsed.data.supervisorId && parsed.data.supervisorId !== group.supervisorId
      ? parsed.data.supervisorId
      : null;

  if (newSupervisorId) {
    const [sup] = await db.select({ role: users.role }).from(users).where(eq(users.id, newSupervisorId));
    if (sup?.role !== "supervisor") {
      return { errors: { supervisorId: ["Choose a user with the supervisor role"] }, values };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .update(researchGroups)
      .set({ name, description: description || null, ...(newSupervisorId && { supervisorId: newSupervisorId }) })
      .where(eq(researchGroups.id, group.id));

    if (newSupervisorId) {
      // Old lead stays in the group as a normal member...
      await tx
        .update(groupMembers)
        .set({ role: "member" })
        .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.role, "lead")));
      // ...and the new supervisor becomes lead (added if they weren't a member yet)
      await tx
        .insert(groupMembers)
        .values({ groupId: group.id, userId: newSupervisorId, role: "lead" })
        .onConflictDoUpdate({ target: [groupMembers.groupId, groupMembers.userId], set: { role: "lead" } });
    }

    await logActivity({
      actorId: user.id,
      action: newSupervisorId ? `edited group ${name} and changed its supervisor` : `edited group ${name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    }, tx);
  });

  refreshGroupPages(group.id);
  return { success: "Group updated" };
}

// ---------------- DELETE GROUP (admins only) ----------------

export async function deleteGroup(formData: FormData) {
  const admin = await requireRole("admin");
  const group = await getGroup(String(formData.get("groupId") ?? ""));
  if (!group) notFound();

  // Refuse if real work would be lost. (The page explains why the button is disabled.)
  const [[p], [s]] = await Promise.all([
    db.select({ n: count() }).from(projects).where(eq(projects.groupId, group.id)),
    db.select({ n: count() }).from(submissions).where(eq(submissions.groupId, group.id)),
  ]);
  if (p.n > 0 || s.n > 0) return;

  await db.transaction(async (tx) => {
    // Delete the children first so no foreign key complains
    await tx.delete(groupInvites).where(eq(groupInvites.groupId, group.id));
    await tx.delete(groupMembers).where(eq(groupMembers.groupId, group.id));
    await tx.delete(researchGroups).where(eq(researchGroups.id, group.id));
    await logActivity({
      actorId: admin.id,
      action: `deleted group ${group.name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    }, tx);
  });

  revalidatePath("/groups");
  revalidatePath("/dashboard");
  redirect("/groups");
}
