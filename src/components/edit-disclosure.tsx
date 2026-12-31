"use client";

import { useState, type ReactNode } from "react";

export function EditDisclosure({
  label,
  className,
  summaryClassName,
  children,
}: {
  label: string;
  className?: string;
  summaryClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className={className}>
      <summary className={summaryClassName}>{label}</summary>
      {open ? children : null}
    </details>
  );
}
