// Sidebar links for a tenant workspace. Runs in the browser so it can highlight
// the active page. Visibility is driven by Discord-style workspace permissions.
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { hasAnyPermission, type PermissionKey } from "@/lib/permissions";
import { cn } from "./ui";

// `permissions` = any of these permissions grants visibility. Omit to show to all workspace members.
const LINKS: { href: string; label: string; icon: string; permissions?: PermissionKey[] }[] = [
  { href: "/dashboard", label: "Dashboard", icon: "M3 12l9-9 9 9M5 10v10h5v-6h4v6h5V10" },
  { href: "/groups", label: "Research groups", icon: "M17 20h5v-2a4 4 0 0 0-5-3.9M9 20H2v-2a4 4 0 0 1 7-2.6M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM7 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" },
  { href: "/projects", label: "Projects", icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" },
  { href: "/reviews", label: "Reviews", icon: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 9 2 2 4-4" },
  { href: "/tasks", label: "My tasks", icon: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" },
  { href: "/calendar", label: "Calendar", icon: "M8 3v4m8-4v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" },
  { href: "/submissions", label: "Submissions", icon: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6M9 17h4" },
  { href: "/library", label: "Library", icon: "M4 19V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Zm0 0a2 2 0 0 0 2 2h12M8 7h6" },
  { href: "/venues", label: "Venues", icon: "M3 21h18M5 21V10m4 11V10m6 11V10m4 11V10M2 10l10-6 10 6" },
  {
    href: "/admin/users",
    label: "Members",
    icon: "M12 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 0c-4 0-7 2-7 4v1h14v-1c0-2-3-4-7-4Z",
    permissions: ["manage_members"],
  },
  {
    href: "/admin/roles",
    label: "Roles",
    icon: "M12 3l7 4v5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V7l7-4Zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    permissions: ["manage_roles"],
  },
  {
    href: "/admin/reports",
    label: "Reports",
    icon: "M4 20V10m6 10V4m6 16v-7m4 7H2",
    permissions: ["view_reports"],
  },
  {
    href: "/admin/settings",
    label: "Settings",
    icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z",
    permissions: ["manage_workspace"],
  },
  {
    href: "/admin/security",
    label: "Security log",
    icon: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Zm-3 9 2 2 4-4",
    permissions: ["view_security_log"],
  },
];

export function NavLinks({ basePath, permissions }: { basePath: string; permissions: PermissionKey[] }) {
  const pathname = usePathname();
  const permSet = new Set<PermissionKey>(permissions);
  const visible = LINKS.filter((l) => !l.permissions || hasAnyPermission(permSet, l.permissions));

  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
      {visible.map((link) => {
        const href = `${basePath}${link.href}`;
        const active = pathname === href || pathname.startsWith(href + "/");
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-indigo-50 text-indigo-700"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0" aria-hidden>
              <path d={link.icon} />
            </svg>
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
