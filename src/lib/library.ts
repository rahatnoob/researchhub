// =============================================================
// LIBRARY PERMISSIONS
//   view + add      → anyone who can view the group (members, its supervisor, admins)
//   edit + delete   → whoever added the reference, or a manager (supervisor / admin)
// Outsiders get nothing: pages say 404/forbidden, the API 404/403.
// =============================================================

import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences } from "@/db/schema";
import type { CurrentUser } from "./auth";
import { canManageGroup, canViewGroup, getGroup } from "./groups";

export async function getLibraryAccess(user: CurrentUser, groupId: string) {
  const group = await getGroup(groupId.slice(0, 100));
  if (!group) return null;
  const canView = await canViewGroup(user, group.id);
  return { group, canView, canAdd: canView, canManage: canView && canManageGroup(user, group) };
}

export async function getReferenceAccess(user: CurrentUser, referenceId: string) {
  const [ref] = await db.select().from(libraryReferences).where(eq(libraryReferences.id, referenceId.slice(0, 100)));
  if (!ref) return null;
  const access = await getLibraryAccess(user, ref.groupId);
  if (!access?.canView) return null; // outsiders: as if it didn't exist
  return { ref, ...access, canEdit: access.canManage || ref.addedById === user.id };
}
