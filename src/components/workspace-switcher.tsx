// Compact sidebar workspace switcher. Also remembers the last visited
// tenant slug in a non-trusted UX cookie so "/" opens it next time.
"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { RoleBadge } from "./ui";

type Role = "admin" | "supervisor" | "researcher";

export function WorkspaceSwitcher({
  current,
  workspaces,
  isSuperAdmin,
  allowCreate = true,
}: {
  current: { slug: string; name: string };
  workspaces: { slug: string; name: string; role: Role }[];
  isSuperAdmin: boolean;
  allowCreate?: boolean;
}) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    document.cookie = `last-tenant=${encodeURIComponent(current.slug)}; Path=/; Max-Age=2592000; SameSite=Lax`;
  }, [current.slug]);

  function close() {
    if (detailsRef.current) detailsRef.current.open = false;
  }

  return (
    <details ref={detailsRef} className="group relative">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md border border-slate-200 bg-surface px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        <span className="truncate">Workspace: {current.name}</span>
        <svg viewBox="0 0 20 20" fill="currentColor" className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden>
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z" clipRule="evenodd" />
        </svg>
      </summary>
      <div className="absolute right-0 left-0 z-30 mt-1 overflow-hidden rounded-md border border-slate-200 bg-surface py-1 shadow-lg">
        <div className="max-h-56 overflow-y-auto">
          {workspaces.map((w) => (
            <a
              key={w.slug}
              href={`/t/${w.slug}/dashboard`}
              onClick={close}
              className={`flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 ${
                w.slug === current.slug ? "bg-indigo-50/70 font-semibold text-indigo-800" : "text-slate-700"
              }`}
            >
              <span className="truncate">{w.name}</span>
              <RoleBadge role={w.role} />
            </a>
          ))}
        </div>
        <div className="mt-1 border-t border-slate-100 pt-1">
          <Link href="/workspaces" onClick={close} className="block px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900">
            All workspaces
          </Link>
          {allowCreate && (
            <Link href="/workspaces/new" onClick={close} className="block px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900">
              + New workspace
            </Link>
          )}
          {isSuperAdmin && (
            <Link href="/platform" onClick={close} className="block px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50">
              Platform admin
            </Link>
          )}
        </div>
      </div>
    </details>
  );
}
