// SPARKLINE — a tiny line with no axes, for a trend at a glance
// (e.g. my tasks completed per week). The numbers are in the table
// and in the tooltips.

import { useId } from "react";
import { ChartFrame } from "./chart-frame";
import { formatNumber } from "./palette";

type Props = {
  title: string;
  description: string;
  labels: string[];
  values: number[];
  summary?: string; // e.g. "12 in 8 weeks", shown next to the line
};

const W = 160;
const H = 40;

export function Sparkline({ title, description, labels, values, summary }: Props) {
  const id = useId();
  const max = Math.max(1, ...values);
  const x = (i: number) => 4 + (values.length <= 1 ? 0 : (i / (values.length - 1)) * (W - 8));
  const y = (v: number) => H - 4 - (v / max) * (H - 8);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");

  return (
    <ChartFrame title={title} table={{ columns: [" ", "Count"], rows: labels.map((l, i) => [l, values[i] ?? 0]) }}>
      <div className="flex items-center gap-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-10 w-40 shrink-0" role="img" aria-labelledby={`${id}-t ${id}-d`}>
          <title id={`${id}-t`}>{title}</title>
          <desc id={`${id}-d`}>{description}</desc>
          <path d={d} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-indigo-600" />
          {values.map((v, i) => {
            const tip = `${labels[i]}: ${formatNumber(v)}`;
            return (
              <g key={i} tabIndex={0} aria-label={tip} data-tip={tip} className="group outline-none">
                <circle cx={x(i)} cy={y(v)} r={8} fill="transparent" />
                <circle
                  cx={x(i)}
                  cy={y(v)}
                  r={i === values.length - 1 ? 3 : 2}
                  className={i === values.length - 1 ? "fill-indigo-600" : "fill-transparent group-hover:fill-indigo-600 group-focus-visible:fill-indigo-600"}
                />
              </g>
            );
          })}
        </svg>
        {summary && <p className="text-sm text-slate-600">{summary}</p>}
      </div>
    </ChartFrame>
  );
}
