// DONUT CHART — parts of a whole (e.g. users by role, my tasks by
// status). Each slice is labelled with its value next to the ring.

import { useId } from "react";
import { ChartFrame } from "./chart-frame";
import { shade } from "./palette";

type Props = {
  title: string;
  description: string;
  slices: { label: string; value: number }[];
  center?: string; // big text in the middle (default: the total)
  centerLabel?: string; // small text under it
  size?: "sm" | "md";
};

const R = 52;
const STROKE = 20;
const C = 2 * Math.PI * R;
const GAP = 2; // surface gap between slices (in px of the ring)

export function DonutChart({ title, description, slices, center, centerLabel = "total", size = "md" }: Props) {
  const id = useId();
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const shown = slices.filter((s) => s.value > 0).length;
  let offset = 0;

  return (
    <ChartFrame title={title} table={{ columns: [" ", "Count"], rows: slices.map((s) => [s.label, s.value]) }}>
      <div className="flex flex-wrap items-center gap-4">
        <svg
          viewBox="0 0 140 140"
          className={size === "sm" ? "size-24 shrink-0" : "size-36 shrink-0"}
          role="img"
          aria-labelledby={`${id}-t ${id}-d`}
        >
          <title id={`${id}-t`}>{title}</title>
          <desc id={`${id}-d`}>{description}</desc>
          <circle cx={70} cy={70} r={R} fill="none" strokeWidth={STROKE} className="stroke-slate-100" />
          {total > 0 &&
            slices.map((s, i) => {
              if (s.value <= 0) return null;
              const len = (s.value / total) * C;
              const dash = shown > 1 ? Math.max(len - GAP, 0.5) : len;
              const el = (
                <circle
                  key={s.label}
                  cx={70}
                  cy={70}
                  r={R}
                  fill="none"
                  strokeWidth={STROKE}
                  strokeDasharray={`${dash} ${C - dash}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 70 70)"
                  className={`${shade(i, slices.length).stroke} outline-none focus-visible:opacity-80`}
                  tabIndex={0}
                  aria-label={`${s.label}: ${s.value}`}
                  data-tip={`${s.label}: ${s.value} (${Math.round((s.value / total) * 100)}%)`}
                />
              );
              offset += len;
              return el;
            })}
          <text x={70} y={68} textAnchor="middle" className="fill-slate-900 text-[22px] font-semibold tabular-nums">
            {center ?? total}
          </text>
          <text x={70} y={86} textAnchor="middle" className="fill-slate-500 text-[11px]">
            {centerLabel}
          </text>
        </svg>
        <ul className="space-y-1 text-sm">
          {slices.map((s, i) => (
            <li key={s.label} className="flex items-center gap-2">
              <span aria-hidden className={`inline-block size-2.5 rounded-sm ${shade(i, slices.length).bg}`} />
              <span className="text-slate-600">{s.label}</span>
              <span className="font-medium text-slate-900 tabular-nums">{s.value}</span>
            </li>
          ))}
        </ul>
      </div>
    </ChartFrame>
  );
}
