// Sidebar links. Runs in the browser so it can highlight the
// page you're currently on.
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "./ui";

type Role = "admin" | "supervisor" | "researcher";

// `roles` = who can see this link. Leave it out to show to everyone.
const LINKS: { href: string; label: string; icon: string; roles?: Role[] }[] = [
  { href: "/dashboard", label: "Dashboard", icon: "M3 12l9-9 9 9M5 10v10h5v-6h4v6h5V10" },
  { href: "/groups", label: "Research groups", icon: "M17 20h5v-2a4 4 0 0 0-5-3.9M9 20H2v-2a4 4 0 0 1 7-2.6M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM7 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" },
  { href: "/projects", label: "Projects", icon: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" },
  { href: "/tasks", label: "My tasks", icon: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" },
  { href: "/calendar", label: "Calendar", icon: "M8 3v4m8-4v4M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" },
  { href: "/submissions", label: "Submissions", icon: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6M9 17h4" },
  { href: "/library", label: "Library", icon: "M4 19V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Zm0 0a2 2 0 0 0 2 2h12M8 7h6" },
  { href: "/venues", label: "Venues", icon: "M3 21h18M5 21V10m4 11V10m6 11V10m4 11V10M2 10l10-6 10 6" },
  { href: "/admin/users", label: "Users", icon: "M12 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 0c-4 0-7 2-7 4v1h14v-1c0-2-3-4-7-4Z", roles: ["admin"] },
  { href: "/admin/reports", label: "Reports", icon: "M4 20V10m6 10V4m6 16v-7m4 7H2", roles: ["admin"] },
  { href: "/admin/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z", roles: ["admin"] },
  { href: "/admin/security", label: "Security log", icon: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Zm-3 9 2 2 4-4", roles: ["admin"] },
];

export function NavLinks({ role }: { role: Role }) {
  const pathname = usePathname();
  const visible = LINKS.filter((l) => !l.roles || l.roles.includes(role));

  return (
    <nav className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
      {visible.map((link) => {
        const active = pathname === link.href || pathname.startsWith(link.href + "/");
        return (
          <Link
            key={link.href}
            href={link.href}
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
