// =============================================================
// LIVE UPDATES (browser side) — near-real-time pages without
// websockets (Vercel's Hobby plan isn't made for long connections).
//
//   <LiveRefresh scopes={[`project:${project.id}`]} />   ← in a page
//
// Every LiveRefresh on the page adds its scopes to ONE poller in the
// app layout (LiveProvider), which also always watches "notifications"
// for the bell. The poller (useLive):
//   • asks /api/live every 15 s, only while the tab is visible, and
//     checks at once when you come back to the tab
//   • slows to every 60 s after 5 minutes without changes
//   • when a fingerprint changes, calls router.refresh(): the server
//     re-renders the page and React swaps in only what changed
//   • never refreshes while you're typing in a form: it waits until
//     you leave the field or submit
// =============================================================
"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "./ui";

// The test build sets a shorter interval (see playwright.config.ts)
const BASE_INTERVAL = Number(process.env.NEXT_PUBLIC_LIVE_INTERVAL_MS) || 15_000;
const SLOW_INTERVAL = Math.max(60_000, BASE_INTERVAL);
const SLOW_AFTER = 5 * 60_000; // 5 minutes without changes

// Is the user typing in a form field right now?
function isTyping() {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.closest("form")) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "submit", "checkbox", "radio", "file", "reset"].includes(el.type);
  return el instanceof HTMLSelectElement || el.isContentEditable;
}

// Polls /api/t/<slug>/live for these scopes; calls onChange() when something changed
export function useLive(tenantSlug: string, scopes: string[], onChange: () => void) {
  const key = [...new Set(scopes)].sort().join(",");
  const last = useRef<Record<string, string> | null>(null);
  const lastChange = useRef(0); // set when polling starts
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    if (!key) return;
    last.current = null; // new scopes: the next answer is the new baseline
    lastChange.current = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    async function check() {
      clearTimeout(timer);
      if (stopped) return;
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch(`/api/t/${encodeURIComponent(tenantSlug)}/live?scopes=${encodeURIComponent(key)}`, { cache: "no-store" });
          if (res.status === 429) lastChange.current = 0; // asked too often: slow down
          if (res.ok) {
            const { v } = (await res.json()) as { v: Record<string, string> };
            if (stopped) return; // the scopes changed while we waited: this answer is stale
            const before = last.current;
            last.current = v;
            // Only a scope seen in both answers can have "changed"
            if (before && Object.keys(v).some((scope) => scope in before && before[scope] !== v[scope])) {
              lastChange.current = Date.now();
              onChangeRef.current();
            }
          }
        } catch {
          // offline or the server restarted: try again next time
        }
      }
      if (stopped) return;
      const quiet = Date.now() - lastChange.current > SLOW_AFTER;
      timer = setTimeout(check, quiet ? SLOW_INTERVAL : BASE_INTERVAL);
    }

    // Coming back to the tab: check right away
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    timer = setTimeout(check, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [tenantSlug, key]);
}

type Registry = { add: (scopes: string[]) => () => void };
const LiveContext = createContext<Registry | null>(null);

export function LiveProvider({ tenantSlug, children }: { tenantSlug: string; children: ReactNode }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  // How many LiveRefresh components ask for each scope
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [updated, setUpdated] = useState(false); // shows "Updated just now"
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const waiting = useRef(false);

  const add = useCallback((scopes: string[]) => {
    setCounts((c) => {
      const next = { ...c };
      for (const s of scopes) next[s] = (next[s] ?? 0) + 1;
      return next;
    });
    return () =>
      setCounts((c) => {
        const next = { ...c };
        for (const s of scopes) if (--next[s] <= 0) delete next[s];
        return next;
      });
  }, []);

  const refresh = useCallback(() => {
    // Typing? Wait until the field loses focus or the form is submitted.
    if (isTyping()) {
      waiting.current = true;
      return;
    }
    waiting.current = false;
    startTransition(() => router.refresh());
    setUpdated(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setUpdated(false), 2500);
  }, [router]);

  useEffect(() => {
    const later = () => {
      // focusout fires before the next field gets focus, so look a moment later
      setTimeout(() => {
        if (waiting.current) refresh();
      }, 50);
    };
    document.addEventListener("focusout", later);
    document.addEventListener("submit", later);
    return () => {
      document.removeEventListener("focusout", later);
      document.removeEventListener("submit", later);
    };
  }, [refresh]);

  useLive(tenantSlug, ["notifications", ...Object.keys(counts)], refresh);
  // The same object every render, so <LiveRefresh> doesn't re-register in a loop
  const registry = useMemo(() => ({ add }), [add]);

  return (
    <LiveContext.Provider value={registry}>
      {children}
      <UpdatedIndicator visible={updated} />
    </LiveContext.Provider>
  );
}

// Put this in a page to keep it live, e.g. <LiveRefresh scopes={[`task:${id}`]} />
export function LiveRefresh({ scopes }: { scopes: string[] }) {
  const registry = useContext(LiveContext);
  const key = scopes.join(",");
  useEffect(() => registry?.add(key.split(",")), [registry, key]);
  return null;
}

// "Updated just now", shown for a moment after a live refresh, then faded out
function UpdatedIndicator({ visible }: { visible: boolean }) {
  return (
    <div
      aria-live="polite"
      data-testid="live-indicator"
      className={cn(
        "pointer-events-none fixed top-3 left-1/2 z-40 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-xs text-white dark:text-slate-50 shadow transition-opacity duration-700",
        visible ? "opacity-100" : "opacity-0",
      )}
    >
      {visible ? "Updated just now" : ""}
    </div>
  );
}
