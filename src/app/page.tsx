import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { getUserTenants, isActiveTenantMember } from "@/lib/tenant-core";

// Smart root redirector: sends logged-in users to their last active workspace,
// their sole workspace, or the workspace picker. In single-tenant mode, routes
// directly to the primary workspace. Preserves ?verified=1 across redirects.
export default async function Home({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const suffix = (await searchParams).verified === "1" ? "?verified=1" : "";
  const settings = await getPlatformSettingsCached();

  if (!settings.multiTenantEnabled) {
    const primary = await getPrimaryTenantCached();
    if (primary && (await isActiveTenantMember(primary.id, user.id))) {
      redirect(`/t/${primary.slug}/dashboard${suffix}`);
    }
    if (user.isSuperAdmin) redirect("/platform");
    if (primary) redirect(`/join/${primary.slug}`);
    redirect("/forbidden");
  }

  const memberships = await getUserTenants(user.id);
  const lastSlug = (await cookies()).get("last-tenant")?.value?.trim().toLowerCase();

  if (lastSlug) {
    const match = memberships.find((m) => m.tenant.slug === lastSlug);
    if (match) redirect(`/t/${match.tenant.slug}/dashboard${suffix}`);
  }
  if (memberships.length === 1) {
    redirect(`/t/${memberships[0].tenant.slug}/dashboard${suffix}`);
  }
  redirect(`/workspaces${suffix}`);
}
