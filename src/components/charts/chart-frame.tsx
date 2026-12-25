// =============================================================
// The frame around every chart: title, the chart itself, a tooltip,
// a legend, and a "Show data" table (the text version of the chart,
// for screen readers, printing, and anyone who prefers numbers).
//
// Tooltips: any SVG mark with data-tip="…" shows that text on mouse
// hover AND on keyboard focus (marks have tabIndex=0). One small
// listener here handles all of them, so the charts themselves stay
// server components with no JavaScript of their own.
// =============================================================
"use client";

import { useRef, useState, type ReactNode } from "react";

export type DataTable = { columns: string[]; rows: (string | number)[][] };

type Props = {
  title: string;
  legend?: { label: string; className: string }[];
  table: DataTable;
  children: ReactNode;
};

export function ChartFrame({ title, legend, table, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);

  function show(target: EventTarget) {
    const el = (target as Element).closest?.("[data-tip]");
    if (!el || !box.current) return setTip(null);
    const outer = box.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setTip({ text: el.getAttribute("data-tip") ?? "", x: r.left + r.width / 2 - outer.left, y: r.top - outer.top });
  }

  return (
    <figure className="chart-colors min-w-0">
      <figcaption className="mb-2 text-sm font-semibold text-slate-900">{title}</figcaption>
      {legend && legend.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label="Legend">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-1.5">
              <span aria-hidden className={`inline-block size-2.5 rounded-sm ${l.className}`} />
              {l.label}
            </li>
          ))}
        </ul>
      )}
      <div
        ref={box}
        className="relative"
        onPointerOver={(e) => show(e.target)}
        onPointerLeave={() => setTip(null)}
        onFocus={(e) => show(e.target)}
        onBlur={() => setTip(null)}
      >
        {children}
        {tip && (
          <div
            role="tooltip"
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white dark:text-slate-50 shadow"
            style={{ left: tip.x, top: tip.y - 6 }}
          >
            {tip.text}
          </div>
        )}
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-slate-500 hover:text-slate-700">Show data</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <caption className="sr-only">{title}</caption>
            <thead className="text-slate-500">
              <tr>
                {table.columns.map((c) => (
                  <th key={c} scope="col" className="py-1 pr-3 font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="text-slate-700">
              {table.rows.map((row, i) => (
                <tr key={i} className="border-t border-slate-100">
                  {row.map((cell, j) =>
                    j === 0 ? (
                      <th key={j} scope="row" className="py-1 pr-3 font-normal">
                        {cell}
                      </th>
                    ) : (
                      <td key={j} className="py-1 pr-3 tabular-nums">
                        {cell}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
