// Shared layout for global logged-in pages (/workspaces, /account, /verify-email, /forbidden).
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { logout } from "@/app/(auth)/actions";
import { Logo } from "@/components/logo";
import { SectionNav, type SectionNavItem } from "@/components/section-nav";
import { ServiceWorker } from "@/components/service-worker";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { ToastProvider } from "@/components/toast";
import { Button } from "@/components/ui";
import { getPlatformSettingsCached, getPrimaryTenantCached } from "@/lib/tenant";
import { getTheme } from "@/lib/theme";

export default async function GlobalLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser({ allowPasswordChange: true, allowUnverified: true, allowTwoStepSetup: true });
  const [theme, settings] = await Promise.all([getTheme(), getPlatformSettingsCached()]);
  const primary = !settings.multiTenantEnabled ? await getPrimaryTenantCached() : null;

  const navItems: SectionNavItem[] = [
    settings.multiTenantEnabled
      ? { href: "/workspaces", label: "Workspaces" }
      : { href: primary ? `/t/${primary.slug}/dashboard` : "/", label: "Dashboard" },
    { href: "/account", label: "My account" },
    ...(user.isSuperAdmin ? [{ href: "/platform", label: "Platform admin", accent: true }] : []),
  ];

  return (
    <ToastProvider>
      <ServiceWorker />
      <div className="flex min-h-screen flex-col">
        <header className="border-b border-slate-200 bg-surface print:hidden">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center gap-6">
              <Link href="/" className="shrink-0">
                <Logo withText />
              </Link>
              <SectionNav items={navItems} ariaLabel="Global navigation" orientation="horizontal" />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">{user.email}</span>
              <ThemeSwitcher current={theme} className="w-36" />
              <form action={logout}>
                <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">
                  Log out
                </Button>
              </form>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">{children}</main>
      </div>
    </ToastProvider>
  );
}
