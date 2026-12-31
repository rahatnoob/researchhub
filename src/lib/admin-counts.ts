import "server-only";
import { sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import {
  groupInvites,
  literatureReviews,
  manuscriptVersions,
  projects,
  researchGroups,
  submissions,
  tasks,
  tenantInvites,
  tenantMemberships,
  tenants,
  users,
} from "@/db/schema";

function related(field: AnySQLiteColumn, parent: AnySQLiteColumn) {
  return sql<number>`(select count(*) from ${field.table} where ${field} = ${parent.table}.${sql.identifier(parent.name)})`.mapWith(
    Number,
  );
}
export const adminCount = sql<number>`(select count(*) from ${tenantMemberships}
  join ${users} on users.id = tenant_memberships.user_id
  where ${tenantMemberships.tenantId} = ${tenants}.id and ${tenantMemberships.role} = 'admin'
  and tenant_memberships.disabled = 0 and users.disabled = 0)`.mapWith(Number);

export const workspaceImpact = {
  memberships: related(tenantMemberships.tenantId, tenants.id),
  groups: related(researchGroups.tenantId, tenants.id),
  projects: related(projects.tenantId, tenants.id),
  reviews: related(literatureReviews.tenantId, tenants.id),
  submissions: related(submissions.tenantId, tenants.id),
};
export const userImpact = {
  "supervised group(s)": related(researchGroups.supervisorId, users.id),
  "project(s)": related(projects.createdById, users.id),
  "task(s)": related(tasks.createdById, users.id),
  "submission approval(s)": related(submissions.approvedById, users.id),
  "submission(s)": related(submissions.correspondingAuthorId, users.id),
  "manuscript version(s)": related(manuscriptVersions.uploadedById, users.id),
  "literature review(s)": related(literatureReviews.createdById, users.id),
  "group invite(s)": related(groupInvites.invitedById, users.id),
  "workspace invite(s)": related(tenantInvites.invitedById, users.id),
};
export function describeImpact(counts: Record<string, number>) {
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
}
