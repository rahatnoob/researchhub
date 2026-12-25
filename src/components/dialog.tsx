// =============================================================
// DIALOG — a button that opens a native <dialog> as a modal.
// The browser handles focus, Esc to close, and the dark backdrop.
//
//   <Dialog trigger="Add task" title="Add a task">
//     <TaskForm … />
//   </Dialog>
//
// A form inside can close it after saving: const close = useCloseDialog();
// =============================================================
"use client";

import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import type { FormState } from "@/lib/form-state";
import { Button } from "./ui";

const CloseContext = createContext<() => void>(() => {});

// Inside a <Dialog>: a function that closes it (does nothing elsewhere)
export function useCloseDialog() {
  return useContext(CloseContext);
}

// For a useActionState form inside a <Dialog>: close it once saving worked
export function useCloseOnSuccess(state: FormState) {
  const close = useCloseDialog();
  useEffect(() => {
    if (state?.success) close();
  }, [state, close]);
}

type Props = {
  trigger: string;
  title: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
  triggerClassName?: string;
};

export function Dialog({ trigger, title, children, variant = "primary", triggerClassName }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useCallback(() => ref.current?.close(), []); // stable, so forms can use it in effects
  return (
    <>
      <Button type="button" variant={variant} className={triggerClassName} onClick={() => ref.current?.showModal()}>
        {trigger}
      </Button>
      <dialog
        ref={ref}
        aria-label={title}
        // A click on the backdrop (outside the panel) closes it
        onClick={(e) => {
          if (e.target === ref.current) close();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border border-slate-200 bg-surface p-0 shadow-xl backdrop:bg-slate-900/40"
      >
        <div className="p-5">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
            <button type="button" onClick={close} aria-label="Close" className="rounded-md px-2 text-xl leading-none text-slate-500 hover:bg-slate-100">
              ×
            </button>
          </div>
          <CloseContext.Provider value={close}>{children}</CloseContext.Provider>
        </div>
      </dialog>
    </>
  );
}
