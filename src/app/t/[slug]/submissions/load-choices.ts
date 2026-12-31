// Data for the submission form's dropdowns: tenant-scoped groups
// with their active members and projects, plus this tenant's venues.
import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, projects, researchGroups, tenantMemberships, users, venues } from "@/db/schema";
import type { GroupChoice } from "./submission-form";

export async function loadGroupChoices(tenantId: string, groupIds: string[]): Promise<GroupChoice[]> {
  if (groupIds.length === 0) return [];
  const [groups, members, groupProjects] = await Promise.all([
    db
      .select({ id: researchGroups.id, name: researchGroups.name })
      .from(researchGroups)
      .where(and(eq(researchGroups.tenantId, tenantId), inArray(researchGroups.id, groupIds)))
      .orderBy(asc(researchGroups.name)),
    db
      .select({ groupId: groupMembers.groupId, id: users.id, name: users.name })
      .from(groupMembers)
      .innerJoin(
        tenantMemberships,
        and(
          eq(tenantMemberships.tenantId, tenantId),
          eq(tenantMemberships.userId, groupMembers.userId),
          eq(tenantMemberships.disabled, false),
        ),
      )
      .innerJoin(users, and(eq(groupMembers.userId, users.id), eq(users.disabled, false)))
      .where(inArray(groupMembers.groupId, groupIds))
      .orderBy(asc(users.name)),
    db
      .select({ groupId: projects.groupId, id: projects.id, name: projects.title })
      .from(projects)
      .where(and(eq(projects.tenantId, tenantId), inArray(projects.groupId, groupIds)))
      .orderBy(asc(projects.title)),
  ]);
  return groups.map((g) => ({
    ...g,
    members: members.filter((m) => m.groupId === g.id).map(({ id, name }) => ({ id, name })),
    projects: groupProjects.filter((p) => p.groupId === g.id).map(({ id, name }) => ({ id, name })),
  }));
}

export async function loadVenueChoices(tenantId: string) {
  return db
    .select({ id: venues.id, name: venues.name })
    .from(venues)
    .where(eq(venues.tenantId, tenantId))
    .orderBy(asc(venues.name));
}
