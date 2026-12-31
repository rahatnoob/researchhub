// =============================================================
// SMALL REUSABLE UI PIECES
// Buttons, inputs and cards styled once here, used everywhere.
// =============================================================

import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { daysUntil } from "@/lib/dates";
import { REVIEW_PHASE_META, type ReviewPhase } from "@/lib/review-templates";

// Joins CSS class names, skipping empty ones
export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
};

export function Button({ variant = "primary", className, ...props }: ButtonProps) {
  const styles = {
    primary: "bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-indigo-400",
    secondary: "border border-slate-300 bg-surface text-slate-700 hover:bg-slate-50",
    ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
    danger: "bg-[oklch(57.7%_0.245_27.325)] text-white hover:bg-[oklch(50.5%_0.213_27.518)] disabled:opacity-60",
  };
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed",
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}

type FieldProps = ComponentProps<"input"> & {
  label: string;
  errors?: string[];
  hint?: string;
};

// A labelled input with its error message underneath
export function Field({ label, errors, hint, id, name, className, ...props }: FieldProps) {
  const inputId = id ?? name;
  const hasError = !!errors?.length;
  return (
    <div className={className}>
      <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input
        id={inputId}
        name={name}
        aria-invalid={hasError}
        aria-describedby={hasError ? `${inputId}-error` : undefined}
        className={cn(
          "mt-1 block w-full rounded-md border bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1",
          hasError
            ? "border-rose-400 focus:outline-rose-500"
            : "border-slate-300 focus:outline-indigo-600",
        )}
        {...props}
      />
      {hasError ? (
        <p id={`${inputId}-error`} className="mt-1 text-sm text-rose-600">
          {errors[0]}
        </p>
      ) : hint ? (
        <p className="mt-1 text-xs text-slate-500">{hint}</p>
      ) : null}
    </div>
  );
}

// `padding` lets a page choose different inner spacing, e.g. "p-0" for tables
export function Card({
  className,
  padding = "p-5",
  children,
}: {
  className?: string;
  padding?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("rounded-lg border border-slate-200 bg-surface shadow-xs", padding, className)}>
      {children}
    </div>
  );
}

const ROLE_STYLES = {
  admin: "bg-amber-50 text-amber-800 ring-amber-200",
  supervisor: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  researcher: "bg-indigo-50 text-indigo-700 ring-indigo-200",
} as const;

export function RoleBadge({ role }: { role: keyof typeof ROLE_STYLES }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset",
        ROLE_STYLES[role],
      )}
    >
      {role}
    </span>
  );
}

// Discord-style custom role pill with colored dot and subtle tinted border/background.
export function RolePill({
  name,
  color,
  className,
}: {
  name: string;
  color: string;
  className?: string;
}) {
  const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#6366f1";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium text-slate-800 whitespace-nowrap",
        className,
      )}
      style={{
        borderColor: `${safeColor}55`,
        backgroundColor: `${safeColor}14`,
      }}
    >
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: safeColor }}
      />
      <span>{name}</span>
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

// Shared look for text inputs, dropdowns and text areas
function inputClasses(hasError: boolean) {
  return cn(
    "mt-1 block w-full rounded-md border bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1",
    hasError ? "border-rose-400 focus:outline-rose-500" : "border-slate-300 focus:outline-indigo-600",
  );
}

// Error text (or a hint) shown under a form control
function FieldMessage({ id, errors, hint }: { id?: string; errors?: string[]; hint?: string }) {
  if (errors?.length) {
    return (
      <p id={`${id}-error`} className="mt-1 text-sm text-rose-600">
        {errors[0]}
      </p>
    );
  }
  return hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null;
}

type TextAreaFieldProps = ComponentProps<"textarea"> & { label: string; errors?: string[]; hint?: string };

// Like Field, but for longer text (e.g. a description)
export function TextAreaField({ label, errors, hint, id, name, className, ...props }: TextAreaFieldProps) {
  const inputId = id ?? name;
  const hasError = !!errors?.length;
  return (
    <div className={className}>
      <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <textarea
        id={inputId}
        name={name}
        rows={3}
        aria-invalid={hasError}
        aria-describedby={hasError ? `${inputId}-error` : undefined}
        className={inputClasses(hasError)}
        {...props}
      />
      <FieldMessage id={inputId} errors={errors} hint={hint} />
    </div>
  );
}

type SelectFieldProps = ComponentProps<"select"> & {
  label: string;
  errors?: string[];
  hint?: string;
  options: { value: string; label: string }[];
  placeholder?: string; // first, empty choice like "Choose a supervisor"
};

// A labelled dropdown with its error message underneath
export function SelectField({ label, errors, hint, options, placeholder, id, name, className, ...props }: SelectFieldProps) {
  const inputId = id ?? name;
  const hasError = !!errors?.length;
  return (
    <div className={className}>
      <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <select
        id={inputId}
        name={name}
        aria-invalid={hasError}
        aria-describedby={hasError ? `${inputId}-error` : undefined}
        className={inputClasses(hasError)}
        {...props}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <FieldMessage id={inputId} errors={errors} hint={hint} />
    </div>
  );
}

// Coloured pill for a project's status
const PROJECT_STATUS_STYLES = {
  planning: { label: "Planning", className: "bg-slate-100 text-slate-700 ring-slate-200" },
  active: { label: "Active", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  on_hold: { label: "On hold", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  completed: { label: "Completed", className: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
} as const;

// "on_hold" → "On hold" (used by charts and filters)
export const PROJECT_STATUS_LABEL = Object.fromEntries(
  Object.entries(PROJECT_STATUS_STYLES).map(([k, v]) => [k, v.label]),
) as Record<keyof typeof PROJECT_STATUS_STYLES, string>;

export function ProjectStatusBadge({ status }: { status: keyof typeof PROJECT_STATUS_STYLES }) {
  const s = PROJECT_STATUS_STYLES[status];
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", s.className)}>
      {s.label}
    </span>
  );
}

export function ReviewPhaseBadge({ phase }: { phase: ReviewPhase }) {
  const meta = REVIEW_PHASE_META[phase];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        meta.badgeClass,
      )}
    >
      {meta.label}
    </span>
  );
}

// One consistent date style across the app, e.g. "21 Dec 2026"
export function formatDate(date: Date) {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// Shared look for links styled as buttons (e.g. "New project")
export const primaryLinkClass =
  "inline-flex items-center justify-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700";
export const secondaryLinkClass =
  "inline-flex items-center justify-center rounded-md border border-slate-300 bg-surface px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50";
export const textLinkClass = "text-sm font-medium text-indigo-600 hover:text-indigo-700";

// Coloured pill for a task's priority
const PRIORITY_STYLES = {
  low: { label: "Low", className: "bg-slate-100 text-slate-600 ring-slate-200" },
  medium: { label: "Medium", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  high: { label: "High", className: "bg-rose-50 text-rose-700 ring-rose-200" },
} as const;

export function PriorityBadge({ priority }: { priority: keyof typeof PRIORITY_STYLES }) {
  const p = PRIORITY_STYLES[priority];
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", p.className)}>
      {p.label}
    </span>
  );
}

// Coloured pill for a task's status
const TASK_STATUS_STYLES = {
  todo: { label: "To do", className: "bg-slate-100 text-slate-700 ring-slate-200" },
  in_progress: { label: "In progress", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  in_review: { label: "In review", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  done: { label: "Done", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
} as const;

export function TaskStatusBadge({ status }: { status: keyof typeof TASK_STATUS_STYLES }) {
  const s = TASK_STATUS_STYLES[status];
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", s.className)}>
      {s.label}
    </span>
  );
}

// A thin bar showing "done out of total", e.g. tasks finished in a project
export function ProgressBar({ done, total, label }: { done: number; total: number; label?: string }) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <div>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-slate-100"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label ?? "Progress"}
      >
        <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {done} of {total} tasks done
      </p>
    </div>
  );
}

// "Arif Hasan" → "AH" in a small circle (the full name shows on hover)
export function Initials({ name }: { name: string | null | undefined }) {
  if (!name) {
    return (
      <span title="Unassigned" className="inline-flex size-6 items-center justify-center rounded-full bg-slate-100 text-[10px] text-slate-400">
        —
      </span>
    );
  }
  const letters = name
    .replace(/^Dr\.\s*/, "")
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <span title={name} className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-semibold text-indigo-700">
      {letters}
    </span>
  );
}

// Friendly message for a list with nothing in it
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-500">{children}</p>;
}

// Red box above a form for a general error; green for success
export function FormMessage({ error, success }: { error?: string; success?: string }) {
  if (error) {
    return (
      <div role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
        {error}
      </div>
    );
  }
  if (success) {
    return (
      <p role="status" className="text-sm text-emerald-700">
        {success}
      </p>
    );
  }
  return null;
}

// One distinct colour per stage of the publication pipeline
const SUBMISSION_STATUS_STYLES = {
  drafting: { label: "Drafting", className: "bg-slate-100 text-slate-700 ring-slate-300" },
  internal_review: { label: "Internal review", className: "bg-amber-50 text-amber-800 ring-amber-200" },
  submitted: { label: "Submitted", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  under_review: { label: "Under review", className: "bg-violet-50 text-violet-800 ring-violet-200" },
  revision: { label: "Revision", className: "bg-orange-50 text-orange-800 ring-orange-200" },
  accepted: { label: "Accepted", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  rejected: { label: "Rejected", className: "bg-rose-50 text-rose-700 ring-rose-200" },
  published: { label: "Published", className: "bg-indigo-600 text-white ring-indigo-600" },
} as const;

export function SubmissionStatusBadge({ status }: { status: keyof typeof SUBMISSION_STATUS_STYLES }) {
  const s = SUBMISSION_STATUS_STYLES[status];
  return (
    <span className={cn("inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset", s.className)}>
      {s.label}
    </span>
  );
}

// "12 days left" for a deadline within the warning window (admin setting,
// default 30 days), "Passed" for an old one
export function DeadlineLabel({ deadline, warnDays = 30 }: { deadline: Date | null; warnDays?: number }) {
  if (!deadline) return <span className="text-slate-400">—</span>;
  const days = daysUntil(deadline);
  if (days < 0) return <span className="text-slate-400">{formatDate(deadline)} · Passed</span>;
  return (
    <span className={days <= warnDays ? "font-medium text-amber-700" : "text-slate-700"}>
      {formatDate(deadline)}
      {days <= warnDays && (
        <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-xs ring-1 ring-amber-200 ring-inset">
          {days === 0 ? "Today" : `${days} day${days === 1 ? "" : "s"} left`}
        </span>
      )}
    </span>
  );
}

// Grey placeholder blocks shown while a page loads (used by loading.tsx files)
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-slate-200/70", className)} />;
}

// A whole-page loading placeholder: a title, then `cards` boxes in a grid
export function PageSkeleton({ cards = 6, columns = "sm:grid-cols-2 lg:grid-cols-3", label }: { cards?: number; columns?: string; label: string }) {
  return (
    <div role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="mt-2 h-4 w-80 max-w-full" />
      <div className={cn("mt-8 grid gap-4", columns)}>
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="rounded-lg border border-slate-200 bg-surface p-5 shadow-xs">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="mt-3 h-3 w-1/2" />
            <Skeleton className="mt-6 h-2 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

// A row of pill links that filter a list (e.g. All · Journals · Conferences)
export function FilterLinks({ label, items }: { label: string; items: { href: string; label: string; active: boolean }[] }) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {items.map((f) => (
        <Link
          key={f.href + f.label}
          href={f.href}
          aria-current={f.active ? "page" : undefined}
          className={cn(
            "rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset",
            f.active ? "bg-indigo-600 text-white ring-indigo-600" : "bg-surface text-slate-700 ring-slate-300 hover:bg-slate-50",
          )}
        >
          {f.label}
        </Link>
      ))}
    </nav>
  );
}
