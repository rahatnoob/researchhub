"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "./ui";

export type SectionNavItem = {
  href: string;
  label: string;
  exact?: boolean;
  accent?: boolean;
};

export function SectionNav({
  items,
  ariaLabel,
  orientation = "vertical",
}: {
  items: SectionNavItem[];
  ariaLabel: string;
  orientation?: "vertical" | "horizontal";
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        orientation === "vertical"
          ? "flex gap-1 overflow-x-auto md:flex-col md:overflow-visible"
          : "flex items-center gap-1 text-sm font-medium",
      )}
    >
      {items.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "shrink-0 rounded-md font-medium transition-colors",
              orientation === "vertical" ? "px-3 py-2 text-sm" : "px-3 py-1.5 text-sm",
              active
                ? "bg-indigo-50 text-indigo-700"
                : item.accent
                  ? "text-indigo-700 hover:bg-indigo-50"
                  : "text-slate-700 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
