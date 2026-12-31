// =============================================================
// The search palette (Ctrl+K / ⌘K). Loaded only when first opened
// (see search-launcher.tsx), so it adds nothing to page loads.
// Uses a native <dialog>: focus trapping, Esc to close and the
// backdrop come from the browser.
// Keyboard: type to search, ↑/↓ to move, Enter to open, Esc to close.
// =============================================================
"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "./ui";

type Result = { type: string; title: string; sub: string; href: string };

export default function CommandPalette({ tenantSlug, onClose }: { tenantSlug: string; onClose: () => void }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [active, setActive] = useState(0);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  // Search 250 ms after the last key press; stale answers are dropped
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus("loading");
      try {
        const res = await fetch(`/api/t/${encodeURIComponent(tenantSlug)}/search?q=${encodeURIComponent(text)}`, { signal: controller.signal });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { results: Result[] };
        setResults(data.results);
        setActive(0);
        setStatus("done");
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, tenantSlug]);

  const shown = q.trim().length < 2 ? [] : results;

  function open(r: Result) {
    ref.current?.close();
    router.push(r.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" && shown.length) {
      e.preventDefault();
      setActive((i) => (i + 1) % shown.length);
    } else if (e.key === "ArrowUp" && shown.length) {
      e.preventDefault();
      setActive((i) => (i - 1 + shown.length) % shown.length);
    } else if (e.key === "Enter" && shown[active]) {
      e.preventDefault();
      open(shown[active]);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-label="Search"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()} // click on the backdrop
      className="mx-auto mt-[10vh] w-[min(36rem,calc(100vw-2rem))] rounded-lg bg-surface p-0 shadow-xl backdrop:bg-slate-900/40"
    >
      <div className="border-b border-slate-200 p-3">
        <input
          autoFocus
          type="search"
          role="combobox"
          aria-expanded={shown.length > 0}
          aria-controls={listId}
          aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
          aria-label="Search projects, tasks, papers, groups and venues"
          placeholder="Search projects, tasks, papers, groups, venues…"
          maxLength={100}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
        />
      </div>
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {q.trim().length < 2 ? (
          <p className="px-2 py-6 text-center text-sm text-slate-500">Type at least 2 letters.</p>
        ) : status === "error" ? (
          <p className="px-2 py-6 text-center text-sm text-rose-600">Search failed. Please try again in a moment.</p>
        ) : status === "loading" && shown.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-slate-500">Searching…</p>
        ) : shown.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-slate-500">Nothing found for &quot;{q.trim()}&quot;.</p>
        ) : (
          <ul id={listId} role="listbox" aria-label="Results">
            {shown.map((r, i) => (
              <li
                key={r.href + i}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => open(r)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-md px-3 py-2", i === active && "bg-indigo-50")}
              >
                <span className="w-14 shrink-0 text-xs font-medium text-slate-500">{r.type}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-900">{r.title}</span>
                  {r.sub && <span className="block truncate text-xs text-slate-500 capitalize">{r.sub}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="border-t border-slate-200 px-3 py-2 text-xs text-slate-500">↑ ↓ to move · Enter to open · Esc to close</p>
    </dialog>
  );
}
