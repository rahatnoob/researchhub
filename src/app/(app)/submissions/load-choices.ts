// Data for the submission form's dropdowns: groups with their members
// and projects, plus every venue. Shared by the "new" and detail pages.
import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, projects, researchGroups, users, venues } from "@/db/schema";
import type { GroupChoice } from "./submission-form";

export async function loadGroupChoices(groupIds: string[]): Promise<GroupChoice[]> {
  const [groups, members, groupProjects] = await Promise.all([
    db.select({ id: researchGroups.id, name: researchGroups.name }).from(researchGroups).where(inArray(researchGroups.id, groupIds)).orderBy(asc(researchGroups.name)),
    db
      .select({ groupId: groupMembers.groupId, id: users.id, name: users.name })
      .from(groupMembers)
      .innerJoin(users, eq(groupMembers.userId, users.id))
      .where(inArray(groupMembers.groupId, groupIds))
      .orderBy(asc(users.name)),
    db.select({ groupId: projects.groupId, id: projects.id, name: projects.title }).from(projects).where(inArray(projects.groupId, groupIds)).orderBy(asc(projects.title)),
  ]);
  return groups.map((g) => ({
    ...g,
    members: members.filter((m) => m.groupId === g.id).map(({ id, name }) => ({ id, name })),
    projects: groupProjects.filter((p) => p.groupId === g.id).map(({ id, name }) => ({ id, name })),
  }));
}

export async function loadVenueChoices() {
  return db.select({ id: venues.id, name: venues.name }).from(venues).orderBy(asc(venues.name));
}
