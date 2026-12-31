import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { tenantMemberRoles, tenantMemberships, users } from "@/db/schema";
import { sanitizePermissions } from "@/lib/permissions";
import { getMembersRbacMap, listTenantRoles } from "@/lib/rbac";
import { requireTenantPermission } from "@/lib/tenant";
import { PageHeader } from "@/components/ui";
import { RolesManager, type RoleItem, type WorkspaceMemberItem } from "./roles-manager";

export const metadata = { title: "Roles" };

export default async function TenantRolesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ctx = await requireTenantPermission(slug, "manage_roles");

  const [roles, memberLinks, rawMembers] = await Promise.all([
    listTenantRoles(ctx.tenant.id),
    db
      .select({ roleId: tenantMemberRoles.roleId, userId: tenantMemberRoles.userId })
      .from(tenantMemberRoles)
      .where(eq(tenantMemberRoles.tenantId, ctx.tenant.id)),
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        disabled: tenantMemberships.disabled,
      })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(eq(tenantMemberships.tenantId, ctx.tenant.id))
      .orderBy(asc(users.name)),
  ]);

  const membersByRole = new Map<string, string[]>();
  for (const link of memberLinks) {
    let list = membersByRole.get(link.roleId);
    if (!list) {
      list = [];
      membersByRole.set(link.roleId, list);
    }
    list.push(link.userId);
  }

  const rbacMap = await getMembersRbacMap(
    ctx.tenant.id,
    rawMembers.map((m) => m.id),
  );

  const roleItems: RoleItem[] = roles.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    color: r.color,
    position: r.position,
    isDefault: r.isDefault,
    permissions: sanitizePermissions(r.permissions),
    memberIds: membersByRole.get(r.id) ?? [],
  }));

  const memberItems: WorkspaceMemberItem[] = rawMembers.map((m) => {
    const rbac = rbacMap.get(m.id);
    return {
      id: m.id,
      name: m.name,
      email: m.email,
      disabled: m.disabled,
      highestPosition: rbac?.highestPosition ?? 0,
      isAdmin: rbac?.permissions.has("administrator") ?? false,
    };
  });

  return (
    <>
      <PageHeader
        title="Roles & permissions"
        description={`Create custom roles, arrange hierarchy, and fine-tune workspace permissions for ${ctx.tenant.name}. Per-group overrides can be configured on each group's page.`}
      />
      <RolesManager
        tenantSlug={ctx.tenant.slug}
        roles={roleItems}
        members={memberItems}
        actorIsAdmin={ctx.membership.permissions.has("administrator")}
        actorHighestPosition={ctx.membership.highestPosition}
        actorPermissions={[...ctx.membership.permissions]}
      />
    </>
  );
}
