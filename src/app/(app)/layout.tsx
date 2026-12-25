// =============================================================
// APP SHELL — wraps every logged-in page with the sidebar and
// top bar. "(app)" groups these pages without changing the URL.
// =============================================================

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { logout } from "@/app/(auth)/actions";
import { Logo } from "@/components/logo";
import { NavLinks } from "@/components/nav-links";
import { NotificationBell } from "@/components/notification-bell";
import { LiveProvider } from "@/components/live";
import { SearchLauncher } from "@/components/search-launcher";
import { ToastProvider } from "@/components/toast";
import { ServiceWorker } from "@/components/service-worker";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Button, RoleBadge } from "@/components/ui";
import { getTheme, type Theme } from "@/lib/theme";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  // Not logged in (or account deleted)? requireUser sends you to /login.
  // The layout only draws the sidebar, so it lets every "gate" through;
  // each page checks for itself (only the gate's own page lets it through:
  // /account, /verify-email or /account/two-step)
  const user = await requireUser({ allowPasswordChange: true, allowUnverified: true, allowTwoStepSetup: true });
  const theme = await getTheme();

  // ToastProvider: success/error messages from forms.
  // LiveProvider: keeps the bell (and any page with <LiveRefresh>) up to date.
  return (
    <ToastProvider>
    <LiveProvider>
    <ServiceWorker />
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* Sidebar (becomes a top bar on phones) */}
      <aside className="border-b border-slate-200 bg-surface print:hidden md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex h-full flex-col gap-4 p-4">
          {/* Logo + bell. On phones this whole sidebar is the top bar, so the bell shows there too. */}
          <div className="flex items-center justify-between gap-2">
            <Logo withText withDescription />
            <NotificationBell userId={user.id} />
          </div>
          <SearchLauncher />
          <NavLinks role={user.role} />

          {/* Who's logged in + logout, pinned to the bottom on desktop */}
          <div className="mt-auto hidden border-t border-slate-200 pt-4 md:block">
            <UserBox name={user.name} email={user.email} role={user.role} theme={theme} />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone-only user bar */}
        <div className="border-b border-slate-200 bg-surface px-4 py-3 md:hidden">
          <UserBox name={user.name} email={user.email} role={user.role} theme={theme} />
        </div>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
    </LiveProvider>
    </ToastProvider>
  );
}

function UserBox({ name, email, role, theme }: { name: string; email: string; role: "admin" | "supervisor" | "researcher"; theme: Theme }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 md:flex-col md:flex-nowrap md:items-stretch">
      {/* Opens "My account" (profile, password, sessions) */}
      <Link href="/account" className="-m-1.5 min-w-0 rounded-md p-1.5 hover:bg-slate-100" aria-label={`My account (${name})`}>
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-slate-900">{name}</span>
          <RoleBadge role={role} />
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
