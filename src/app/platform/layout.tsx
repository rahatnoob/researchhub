import Link from "next/link";
import { logout } from "@/app/(auth)/actions";
import { requireSuperAdmin } from "@/lib/auth";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { isActiveTenantMember } from "@/lib/tenant-core";
import { getTheme } from "@/lib/theme";
import { Logo } from "@/components/logo";
import { SectionNav, type SectionNavItem } from "@/components/section-nav";
import { ServiceWorker } from "@/components/service-worker";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { ToastProvider } from "@/components/toast";
import { Button } from "@/components/ui";

const PLATFORM_LINKS: SectionNavItem[] = [
  { href: "/platform", label: "Overview", exact: true },
  { href: "/platform/tenants", label: "Workspaces" },
  { href: "/platform/users", label: "Global users" },
  { href: "/platform/security", label: "Security log" },
];

export default async function PlatformLayout({ children }: LayoutProps<"/platform">) {
  const user = await requireSuperAdmin();
  const [theme, settings] = await Promise.all([getTheme(), getPlatformSettingsCached()]);
  const primary = !settings.multiTenantEnabled ? await getPrimaryTenantCached() : null;
  const canBackToWorkspace =
    settings.multiTenantEnabled || (primary ? await isActiveTenantMember(primary.id, user.id) : false);

  return (
    <ToastProvider>
      <ServiceWorker />
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside className="border-b border-slate-200 bg-surface print:hidden md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:border-r md:border-b-0">
          <div className="flex h-full flex-col gap-4 p-4">
            <div>
              <Link href="/platform">
                <Logo withText />
              </Link>
              <p className="mt-2 rounded bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700">
                Platform super-admin
              </p>
            </div>
            <SectionNav items={PLATFORM_LINKS} ariaLabel="Platform navigation" orientation="vertical" />
            <div className="mt-auto space-y-2 border-t border-slate-200 pt-4 text-xs">
              <div className="truncate font-medium text-slate-900">{user.name}</div>
              <div className="truncate text-slate-500">{user.email}</div>
              <div className="flex flex-col gap-1 pt-1">
                {canBackToWorkspace && (
                  <Link href={settings.multiTenantEnabled ? "/workspaces" : "/"} className="text-indigo-600 hover:underline">
                    {settings.multiTenantEnabled ? "← My workspaces" : "← Back to workspace"}
                  </Link>
                )}
                <Link href="/account" className="text-slate-600 hover:underline">
                  My account
                </Link>
              </div>
              <ThemeSwitcher current={theme} className="w-full" />
              <form action={logout}>
                <Button type="submit" variant="secondary" className="w-full px-3 py-1.5">
                  Log out
                </Button>
              </form>
            </div>
          </div>
        </aside>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">{children}</main>
      </div>
    </ToastProvider>
  );
}
