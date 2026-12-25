// LINE CHART — values over time (e.g. activity per day, tasks
// completed per week). One axis only; several series share it.

import { useId } from "react";
import { ChartFrame } from "./chart-frame";
import { formatNumber, shade } from "./palette";

type Props = {
  title: string;
  description: string;
  labels: string[]; // x-axis, e.g. dates
  series: { name: string; values: number[] }[];
};

const W = 340;
const H = 160;
const PAD = { left: 28, right: 10, top: 10, bottom: 22 };

// A round top for the y-axis: 7 → 8, 23 → 25, 140 → 150
function niceMax(n: number) {
  if (n <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= n) return m * step;
  return 10 * step;
}

export function LineChart({ title, description, labels, series }: Props) {
  const id = useId();
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (labels.length <= 1 ? plotW / 2 : (i / (labels.length - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  // Show only a few x labels so they never overlap
  const xLabels = new Set([0, Math.floor((labels.length - 1) / 2), labels.length - 1]);

  return (
    <ChartFrame
      title={title}
      legend={series.map((s, i) => ({ label: s.name, className: shade(i, series.length).bg }))}
      table={{ columns: [" ", ...series.map((s) => s.name)], rows: labels.map((l, i) => [l, ...series.map((s) => s.values[i] ?? 0)]) }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full max-w-md" role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>{title}</title>
        <desc id={`${id}-d`}>{description}</desc>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="stroke-slate-200" strokeWidth={1} />
            <text x={PAD.left - 6} y={y(t)} dy="0.35em" textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">
              {formatNumber(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          xLabels.has(i) ? (
            <text
              key={i}
              x={x(i)}
              y={H - 6}
              textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"}
              className="fill-slate-500 text-[10px]"
            >
              {l}
            </text>
          ) : null,
        )}
        {series.map((s, j) => {
          const color = shade(j, series.length);
          const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
          return (
            <g key={s.name}>
              <path d={d} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={color.stroke} />
              {s.values.map((v, i) => {
                const tip = `${labels[i]}${series.length > 1 ? ` · ${s.name}` : ""}: ${formatNumber(v)}`;
                return (
                  <g key={i} tabIndex={0} aria-label={tip} data-tip={tip} className="group outline-none">
                    {/* a bigger invisible circle makes the point easy to hover */}
                    <circle cx={x(i)} cy={y(v)} r={9} fill="transparent" />
                    <circle
                      cx={x(i)}
                      cy={y(v)}
                      r={labels.length > 12 ? 2 : 3.5}
                      className={`${color.fill} stroke-white group-hover:stroke-slate-900 group-focus-visible:stroke-slate-900`}
                      strokeWidth={1.5}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </ChartFrame>
  );
}
