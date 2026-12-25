// =============================================================
// TOASTS — small pop-up messages ("Saved", "Something went wrong").
//
//   const toast = useToast();
//   toast.success("Task added");  toast.error("Not allowed");  toast.info("…");
//
// <ToastProvider> wraps the app (see the layouts). Messages sit in a
// role="status" region, so screen readers read them out, and they
// disappear by themselves after a few seconds.
// =============================================================
"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FormState } from "@/lib/form-state";
import { cn } from "./ui";

type Kind = "success" | "error" | "info";
type Toast = { id: number; kind: Kind; text: string };
type ToastApi = { success: (text: string) => void; error: (text: string) => void; info: (text: string) => void };

const ToastContext = createContext<ToastApi | null>(null);

const STYLES: Record<Kind, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  error: "border-rose-200 bg-rose-50 text-rose-900",
  info: "border-slate-200 bg-surface text-slate-800",
};
const ICONS: Record<Kind, string> = { success: "✓", error: "!", info: "i" };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback(
    (kind: Kind, text: string) => {
      const id = nextId.current++;
      setToasts((all) => [...all.slice(-3), { id, kind, text }]); // at most 4 on screen
      setTimeout(() => dismiss(id), kind === "error" ? 7000 : 4000);
    },
    [dismiss],
  );
  const api = useMemo<ToastApi>(
    () => ({ success: (t) => show("success", t), error: (t) => show("error", t), info: (t) => show("info", t) }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:items-end">
        {toasts.map((t) => (
          <div
            key={t.id}
            data-toast={t.kind}
            className={cn("pointer-events-auto flex max-w-sm items-start gap-2 rounded-lg border px-4 py-3 text-sm shadow-md", STYLES[t.kind])}
          >
            <span aria-hidden className="font-bold">
              {ICONS[t.kind]}
            </span>
            <span className="flex-1">{t.text}</span>
            <button type="button" onClick={() => dismiss(t.id)} className="opacity-60 hover:opacity-100" aria-label="Dismiss">
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  // Outside a provider (shouldn't happen) toasts are simply skipped
  return api ?? { success: () => {}, error: () => {}, info: () => {} };
}

// For forms using useActionState: show a toast each time the action answers.
// A general error (state.message) → error toast; state.success → success toast.
// Field errors stay inline next to their fields, so they don't toast.
// Pass { inlineErrors: true } when the form already shows state.message
// itself (with <FormMessage>), so the same error isn't shown twice.
export function useResultToast(state: FormState, options?: { inlineErrors?: boolean }) {
  const toast = useToast();
  const inline = options?.inlineErrors ?? false;
  useEffect(() => {
    if (state?.message && !inline) toast.error(state.message);
    else if (state?.success) toast.success(state.success);
  }, [state, toast, inline]);
}
