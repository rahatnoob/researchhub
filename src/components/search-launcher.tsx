// The sidebar "Search" button and the Ctrl+K / ⌘K shortcut.
// The palette's code is downloaded only the first time it opens.
"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const CommandPalette = dynamic(() => import("./command-palette"), { ssr: false });

export function SearchLauncher({ tenantSlug }: { tenantSlug: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault(); // otherwise the browser focuses its own search bar
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm text-slate-500 hover:border-slate-300 hover:text-slate-700"
      >
        <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span className="flex-1 text-left">Search</span>
        <kbd className="hidden rounded border border-slate-200 px-1.5 text-xs font-sans text-slate-400 sm:inline">Ctrl K</kbd>
      </button>
      {open && <CommandPalette tenantSlug={tenantSlug} onClose={() => setOpen(false)} />}
    </>
  );
}
