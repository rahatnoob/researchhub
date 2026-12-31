"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Draft, Preferences, SavedDraft } from "@/lib/review-workspace";
import {
  PIPELINE_STATUS_META,
  type PipelineStatus,
  type ReviewPipelineSummary,
} from "@/lib/review-progress";

async function write(root: string, owner: string, body: object) {
  const response = await fetch("/api" + root + "/workspace", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Review-Owner": owner },
    body: JSON.stringify(body),
    keepalive: true,
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()).revision as string;
}

// Keep one write chain per activity across route changes and form remounts.
export function draftStore(root: string, owner: string, initial: Record<string, SavedDraft>) {
  const saved = new Map(Object.entries(initial));
  const pending = new Map<string, Draft | null>();
  const listeners = new Set<() => void>();
  const tasks = new Map<string, Promise<boolean>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const statuses = new Map<string, string>();
  const keys = new Map<string, number>();
  let version = 0;
  function notify(key: string, message: string) {
    statuses.set(key, message);
    keys.set(key, ++version);
    listeners.forEach((fn) => fn());
  }
  function flush(key: string): Promise<boolean> {
    clearTimeout(timers.get(key));
    if (statuses.get(key)?.startsWith("Draft changed")) return Promise.resolve(false);
    const active = tasks.get(key);
    if (active) return active.then((ok) => (ok ? flush(key) : false));
    if (!pending.has(key)) return Promise.resolve(true);
    const value = pending.get(key)!;
    const revision = saved.get(key)?.revision ?? null;
    const task = write(root, owner, { kind: "draft", key, revision, value })
      .then((next) => {
        if (value) saved.set(key, { ...value, revision: next });
        else saved.delete(key);
        if (pending.get(key) === value) {
          pending.delete(key);
          notify(key, value ? "Saved privately" : "");
        }
        return true;
      })
      .catch((error) => {
        if (error.message === "401" || error.message === "403") {
          // Drop in-memory edits if another account took over the browser.
          pending.clear();
          window.location.replace(root.split("/reviews/")[0] + "/forbidden");
          return false;
        }
        notify(
          key,
          error.message === "409"
            ? "Draft changed in another tab. Copy your edits before reloading."
            : "Private save failed",
        );
        return false;
      })
      .finally(() => tasks.delete(key));
    tasks.set(key, task);
    return task;
  }
  return {
    owner,
    saved,
    statuses,
    pending,
    flush,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    snapshot: () => version,
    keyVersion: (key: string) => keys.get(key) ?? 0,
    stage(key: string, value: Draft | null) {
      if (statuses.get(key)?.startsWith("Draft changed")) return;
      pending.set(key, value);
      notify(key, "Saving privately…");
      clearTimeout(timers.get(key));
      timers.set(
        key,
        setTimeout(() => flush(key), 500),
      );
    },
    forget(key: string) {
      saved.delete(key);
      notify(key, "");
    },
  };
}

const Context = createContext<{
  prefs: Preferences;
  change: (patch: Partial<Preferences>) => void;
  root: string;
  resume: string;
  store: ReturnType<typeof draftStore>;
  progress: ReviewPipelineSummary | null;
} | null>(null);
export function useWorkspace() {
  const context = useContext(Context);
  if (!context) throw new Error("Missing review workspace");
  return context;
}

export function Workspace({
  root,
  owner,
  initial,
  initialResume,
  initialDrafts,
  progress = null,
  children,
}: {
  root: string;
  owner: string;
  initial: Preferences;
  initialResume: string;
  initialDrafts: Record<string, SavedDraft>;
  progress?: ReviewPipelineSummary | null;
  children: React.ReactNode;
}) {
  const [prefs, setPrefs] = useState(initial);
  const [resume, setResume] = useState(initialResume);
  const [store] = useState(() => draftStore(root, owner, initialDrafts));
  const [failed, setFailed] = useState(false);
  const chain = useRef(Promise.resolve());
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const path = pathname.slice(root.length) + (search ? "?" + search : "");
  function change(patch: Partial<Preferences>) {
    setPrefs((old) => ({ ...old, ...patch }));
    chain.current = chain.current
      .then(async () => {
        await write(root, owner, { kind: "preferences", value: patch });
      })
      .catch(() => setFailed(true));
  }
  useEffect(() => {
    if (!path.startsWith("/") || path.length > 4096) return;
    const timer = setTimeout(() => {
      setResume(path);
      chain.current = chain.current
        .then(async () => {
          await write(root, owner, { kind: "resume", value: path });
        })
        .catch(() => setFailed(true));
    }, 250);
    return () => clearTimeout(timer);
  }, [root, path, owner]);
  useEffect(() => {
    const save = () => {
      for (const key of store.pending.keys()) void store.flush(key);
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (store.pending.size) event.preventDefault();
    };
    window.addEventListener("pagehide", save);
    window.addEventListener("beforeunload", warn);
    return () => {
      save();
      window.removeEventListener("pagehide", save);
      window.removeEventListener("beforeunload", warn);
    };
  }, [store]);
  const compact = prefs.density === "Compact";
  return (
    <Context.Provider value={{ prefs, change, root, resume, store, progress }}>
      <div
        className={`min-h-screen bg-slate-50 text-slate-900 [overflow-wrap:anywhere] focus-visible:**:outline-indigo-600 ${prefs.collapsed ? "" : "lg:pl-64"} print:pl-0`}
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-surface px-4 py-2 text-sm print:hidden">
          <button
            className="hidden rounded px-2 py-2 hover:bg-slate-100 lg:block"
            aria-expanded={!prefs.collapsed}
            onClick={() => change({ collapsed: !prefs.collapsed })}
          >
            {prefs.collapsed ? "Show navigation" : "Hide navigation"}
          </button>
          <Link className="mr-auto py-2 font-medium text-indigo-700" href={root.slice(0, root.lastIndexOf("/"))}>
            ← All reviews
          </Link>
          <label className="sr-only" htmlFor="studio-mode">
            Experience mode
          </label>
          <select
            id="studio-mode"
            className="rounded-lg border border-slate-200 bg-surface p-2"
            value={prefs.mode}
            onChange={(e) => change({ mode: e.target.value as Preferences["mode"] })}
          >
            <option>Beginner</option>
            <option>Advanced</option>
          </select>
          <select
            aria-label="Information density"
            className="rounded-lg border border-slate-200 bg-surface p-2"
            value={prefs.density}
            onChange={(e) => change({ density: e.target.value as Preferences["density"] })}
          >
            <option value="Automatic">Auto density</option>
            <option>Compact</option>
            <option>Comfortable</option>
          </select>
          {failed && (
            <button
              role="alert"
              onClick={() => {
                setFailed(false);
                change(prefs);
              }}
            >
              Workspace save failed · Retry settings
            </button>
          )}
        </div>
        <main
          className={`mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 ${compact ? "py-3 [&_td]:py-1 [&_form]:space-y-2" : "py-6"} ${prefs.density === "Comfortable" ? "[&_td]:py-4 [&_form]:space-y-5" : ""}`}
        >
          {children}
        </main>
      </div>
    </Context.Provider>
  );
}

export type NavLinkItem = {
  path: string;
  name: string;
  status?: PipelineStatus;
  badge?: string;
};

export function ReviewNavigation({
  groups,
  active,
  note,
}: {
  groups: [string, NavLinkItem[]][];
  active: string;
  note: string;
}) {
  const { prefs, root, progress } = useWorkspace();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="mb-3 rounded-lg border border-slate-200 bg-surface px-3 py-2 text-sm lg:hidden"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Review sections {open ? "−" : "+"}
      </button>
      <nav
        aria-label="Review sections"
        className={`mb-4 border-slate-200 bg-surface p-4 text-sm lg:fixed lg:inset-y-0 lg:left-0 lg:mb-0 lg:w-64 lg:overflow-y-auto lg:border-r print:hidden ${open ? "block" : "hidden"} ${prefs.collapsed ? "lg:hidden" : "lg:block"}`}
      >
        <div className="mb-4 flex items-center gap-2 font-semibold">
          <span className="grid size-8 place-items-center rounded-lg bg-indigo-600 text-white">R</span> ResearchHub
        </div>

        <Link
          href={root}
          aria-current={active === "" ? "page" : undefined}
          onClick={() => setOpen(false)}
          className="mb-4 block rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-slate-800 hover:bg-slate-100 aria-[current]:border-indigo-200 aria-[current]:bg-indigo-50 aria-[current]:text-indigo-700"
        >
          <span className="flex items-center justify-between font-semibold">
            <span>Overview</span>
            {progress && (
              <span aria-hidden="true" className="text-[11px] font-medium text-slate-600">
                {progress.completedSteps}/{progress.totalSteps}
              </span>
            )}
          </span>
          {progress && (
            <span aria-hidden="true" className="mt-1.5 block">
              <span className="block h-1.5 overflow-hidden rounded-full bg-slate-200">
                <span
                  className="block h-full rounded-full bg-indigo-600 transition-all"
                  style={{ width: `${progress.percent}%` }}
                />
              </span>
              <span className="mt-1 block text-[11px] text-slate-500">
                {progress.completedSteps}/{progress.totalSteps} steps complete
              </span>
            </span>
          )}
        </Link>

        {groups.map(([phase, links]) => (
          <div key={phase} className="mb-4">
            <p className="mb-1 px-3 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{phase}</p>
            {links.map((item) => {
              const meta = item.status ? PIPELINE_STATUS_META[item.status] : null;
              return (
                <Link
                  key={item.path}
                  href={root + item.path}
                  aria-current={active === item.path ? "page" : undefined}
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 font-medium text-slate-700 hover:bg-slate-100 aria-[current]:bg-indigo-50 aria-[current]:text-indigo-700"
                >
                  <span className="min-w-0 truncate">
                    {meta && item.status !== "optional" && (
                      <span aria-hidden="true" className={`mr-1.5 text-xs ${meta.textClass}`}>
                        {meta.symbol}
                      </span>
                    )}
                    {item.name}
                  </span>
                  {item.badge && (
                    <span
                      aria-hidden="true"
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${meta?.pillClass ?? "bg-slate-100 text-slate-600"}`}
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
        <Link
          href={root.split("/reviews/")[0] + "/dashboard"}
          className="block border-t border-slate-200 px-3 pt-4 text-indigo-700"
        >
          ← Workspace
        </Link>
      </nav>
      {prefs.mode === "Beginner" && <p className="mb-3 text-sm text-slate-600">{note}</p>}
    </>
  );
}

export function Criteria({ count, children }: { count: number; children: React.ReactNode }) {
  const { prefs, change } = useWorkspace();
  const expanded = prefs.criteria ?? prefs.mode === "Beginner";
  return (
    <div className="rounded-lg border border-slate-200 bg-surface p-3 text-sm">
      <button
        className="w-full py-1 text-left font-medium"
        aria-expanded={expanded}
        onClick={() => change({ criteria: !expanded })}
      >
        {expanded ? "−" : "+"} Protocol eligibility criteria ({count})
      </button>
      {expanded && children}
    </div>
  );
}
