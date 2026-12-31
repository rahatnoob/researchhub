import { TenantFrame } from "./tenant-frame";
import type { Metadata } from "next";
import Link from "next/link";
import { logout } from "@/app/(auth)/actions";
import { tenantLogoUrl } from "@/lib/settings";
import { getPlatformSettingsCached, getTenantBySlugCached, getUserTenants, requireTenantAccess } from "@/lib/tenant";
import { getTheme, type Theme } from "@/lib/theme";
import { LiveProvider } from "@/components/live";
import { Logo } from "@/components/logo";
import { NavLinks } from "@/components/nav-links";
import { NotificationBell } from "@/components/notification-bell";
import { SearchLauncher } from "@/components/search-launcher";
import { ServiceWorker } from "@/components/service-worker";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { ToastProvider } from "@/components/toast";
import { Button, RolePill } from "@/components/ui";
import type { RoleSummary } from "@/lib/permissions";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";

export async function generateMetadata({ params }: LayoutProps<"/t/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const tenant = await getTenantBySlugCached(slug);
  if (!tenant) return { title: "Workspace not found" };
  const logo = tenantLogoUrl(tenant);
  return {
    title: { template: `%s · ${tenant.name}`, default: tenant.name },
    description: tenant.description ?? "Research management for labs and departments",
    icons: {
      ...(logo && { icon: [{ url: logo, type: tenant.logoType ?? undefined }] }),
      apple: "/icons/apple-touch-icon.png",
    },
  };
}

export default async function TenantLayout({ children, params }: LayoutProps<"/t/[slug]">) {
  const { slug } = await params;
  const ctx = await requireTenantAccess(slug, { allowSuspended: true });

  if (ctx.tenant.status !== "active") {
    return (
      <ToastProvider>
        <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center px-4 py-12">
          {children}
        </main>
      </ToastProvider>
    );
  }

  const [theme, memberships, settings] = await Promise.all([
    getTheme(),
    getUserTenants(ctx.user.id),
    getPlatformSettingsCached(),
  ]);
  const workspaces = memberships.map((m) => ({
    slug: m.tenant.slug,
    name: m.tenant.name,
    role: m.role,
  }));
  const permissionList = [...ctx.membership.permissions];

  return (
    <ToastProvider>
      <LiveProvider tenantSlug={ctx.tenant.slug}>
        <ServiceWorker />
        <TenantFrame workspace={children}>
        <div className="flex min-h-screen flex-col md:flex-row">
          <aside className="border-b border-slate-200 bg-surface print:hidden md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:border-r md:border-b-0">
            <div className="flex h-full flex-col gap-4 p-4">
              <div className="flex items-center justify-between gap-2">
                <Link href={`${ctx.basePath}/dashboard`} className="min-w-0">
                  <Logo tenant={ctx.tenant} withText withDescription />
                </Link>
                <NotificationBell userId={ctx.user.id} tenantId={ctx.tenant.id} tenantSlug={ctx.tenant.slug} />
              </div>
              {settings.multiTenantEnabled ? (
                <WorkspaceSwitcher
                  current={{ slug: ctx.tenant.slug, name: ctx.tenant.name }}
                  workspaces={workspaces}
                  isSuperAdmin={ctx.user.isSuperAdmin}
                  allowCreate={settings.allowSelfServeWorkspaces}
                />
              ) : (
                ctx.user.isSuperAdmin && (
                  <Link
                    href="/platform"
                    className="rounded-md bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    Platform admin →
                  </Link>
                )
              )}
              <SearchLauncher tenantSlug={ctx.tenant.slug} />
              <NavLinks basePath={ctx.basePath} permissions={permissionList} />

              <div className="mt-auto hidden border-t border-slate-200 pt-4 md:block">
                <UserBox
                  name={ctx.user.name}
                  email={ctx.user.email}
                  roles={ctx.membership.roles}
                  theme={theme}
                />
              </div>
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="border-b border-slate-200 bg-surface px-4 py-3 md:hidden">
              <UserBox
                name={ctx.user.name}
                email={ctx.user.email}
                roles={ctx.membership.roles}
                theme={theme}
              />
            </div>
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">{children}</main>
          </div>
        </div>
        </TenantFrame>
      </LiveProvider>
    </ToastProvider>
  );
}

function UserBox({
  name,
  email,
  roles,
  theme,
}: {
  name: string;
  email: string;
  roles: RoleSummary[];
  theme: Theme;
}) {
  const shownRoles = roles.slice(0, 2);
  const extraCount = roles.length - shownRoles.length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 md:flex-col md:flex-nowrap md:items-stretch">
      <Link href="/account" className="-m-1.5 min-w-0 rounded-md p-1.5 hover:bg-slate-100" aria-label={`My account (${name})`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium text-slate-900">{name}</span>
          {shownRoles.map((r) => (
            <RolePill key={r.id} name={r.name} color={r.color} />
          ))}
          {extraCount > 0 && (
            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
              +{extraCount}
            </span>
          )}
        </div>
        <div className="truncate text-xs text-slate-500">{email}</div>
      </Link>
      <ThemeSwitcher current={theme} className="order-last w-full md:order-none" />
      <form action={logout}>
        <Button type="submit" variant="secondary" className="w-full px-3 py-1.5">
          Log out
        </Button>
      </form>
    </div>
  );
}
