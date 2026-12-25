// =============================================================
// GROUP PERMISSIONS
// Who may see or change a research group. Every group page and
// every group server action calls these ON THE SERVER, because a
// hidden button doesn't stop someone calling an action directly.
//
//   canManageGroup(user, group)  → admin, or the group's supervisor
//   canViewGroup(user, groupId)  → admin, supervisor, or a member
// =============================================================

import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { groupInvites, groupMembers, researchGroups } from "@/db/schema";
import type { CurrentUser } from "./auth";

// Managers can invite/remove members and edit the group.
// Takes the group row we already loaded, so it needs no extra query.
export function canManageGroup(user: CurrentUser, group: { supervisorId: string }) {
  return user.role === "admin" || group.supervisorId === user.id;
}

// Viewers can open the group's page. Returns false for unknown groups too.
// One query: the group, joined with this user's membership row (if any).
export async function canViewGroup(user: CurrentUser, groupId: string) {
  if (user.role === "admin") return true;

  const [row] = await db
    .select({ supervisorId: researchGroups.supervisorId, memberId: groupMembers.userId })
    .from(researchGroups)
    .leftJoin(groupMembers, and(eq(groupMembers.groupId, researchGroups.id), eq(groupMembers.userId, user.id)))
    .where(eq(researchGroups.id, groupId));
  return !!row && (row.supervisorId === user.id || row.memberId === user.id);
}

// Load one group by id (or undefined if it doesn't exist)
export async function getGroup(groupId: string) {
  const [group] = await db.select().from(researchGroups).where(eq(researchGroups.id, groupId));
  return group;
}

// Invites waiting for this user's answer. Invites are matched by
// email, so someone invited before they registered still sees them.
export async function getPendingInvites(email: string) {
  return db.query.groupInvites.findMany({
    where: and(eq(groupInvites.email, email.toLowerCase()), eq(groupInvites.status, "pending")),
    with: {
      group: { columns: { id: true, name: true } },
      invitedBy: { columns: { name: true } },
    },
    orderBy: (inv, { desc }) => [desc(inv.createdAt)],
  });
}
