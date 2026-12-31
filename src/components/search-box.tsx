// =============================================================
// SEARCH BOX — filter a list as you type.
// It writes what you type into the URL (?q=…) about 300 ms after you
// stop typing, with router.replace inside a transition. The server page
// re-renders with the filtered list, but the page never fully reloads,
// and the address always matches what you see (so links and Back work).
// =============================================================
"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Props = { label: string; placeholder?: string; param?: string };

export function SearchBox({ label, placeholder, param = "q" }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(searchParams.get(param) ?? "");
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  function onChange(next: string) {
    setValue(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // Read the address as it is NOW, not when typing started: if a
      // filter link was clicked meanwhile, its choice must be kept.
      const params = new URLSearchParams(window.location.search);
      params.delete("page");
      if (next.trim()) params.set(param, next.trim());
      else params.delete(param);
      const query = params.toString();
      startTransition(() => {
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
      });
    }, 300);
  }

  return (
    <div className="relative w-full sm:max-w-xs">
      <label htmlFor={`search-${param}`} className="sr-only">
        {label}
      </label>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-slate-400">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input
        id={`search-${param}`}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? label}
        maxLength={100}
        autoComplete="off"
        className="block w-full rounded-md border border-slate-300 bg-surface py-2 pr-8 pl-9 text-sm shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
      />
      {pending && (
        <span role="status" aria-label="Searching" className="absolute top-2.5 right-3 size-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />
      )}
    </div>
  );
}
