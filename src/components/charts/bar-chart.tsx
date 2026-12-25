// BAR CHART — horizontal bars, one row per category; with several
// series the bars are stacked (e.g. tasks by status per project).
// Horizontal so long names stay readable on a phone.

import { useId } from "react";
import { ChartFrame } from "./chart-frame";
import { formatNumber, shade } from "./palette";

type Props = {
  title: string;
  description: string; // read by screen readers (<desc>)
  labels: string[]; // one per bar
  series: { name: string; values: number[] }[]; // 1 series = plain bars; more = stacked
};

const W = 340;
const LABEL_W = 104;
const RIGHT = 30; // room for the total
const ROW = 26;
const BAR = 14;
const GAP = 2; // surface gap between stacked pieces

function short(text: string, max = 15) {
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

export function BarChart({ title, description, labels, series }: Props) {
  const id = useId();
  const totals = labels.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const plot = W - LABEL_W - RIGHT;
  const height = labels.length * ROW + 4;
  const stacked = series.length > 1;

  return (
    <ChartFrame
      title={title}
      legend={series.map((s, i) => ({ label: s.name, className: shade(i, series.length).bg }))}
      table={{
        columns: [" ", ...series.map((s) => s.name), ...(stacked ? ["Total"] : [])],
        rows: labels.map((l, i) => [l, ...series.map((s) => s.values[i] ?? 0), ...(stacked ? [totals[i]] : [])]),
      }}
    >
      <svg viewBox={`0 0 ${W} ${height}`} className="h-auto w-full max-w-md" role="img" aria-labelledby={`${id}-t ${id}-d`}>
        <title id={`${id}-t`}>{title}</title>
        <desc id={`${id}-d`}>{description}</desc>
        {labels.map((label, i) => {
          const y = i * ROW + (ROW - BAR) / 2;
          let x = LABEL_W;
          return (
            <g key={label + i}>
              <text x={LABEL_W - 8} y={y + BAR / 2} dy="0.35em" textAnchor="end" className="fill-slate-600 text-[11px]">
                {short(label)}
              </text>
              {/* faint track so an empty row still reads as zero */}
              <rect x={LABEL_W} y={y} width={plot} height={BAR} rx={3} className="fill-slate-100" />
              {series.map((s, j) => {
                const v = s.values[i] ?? 0;
                if (v <= 0) return null;
                const w = (v / max) * plot;
                const rectX = x;
                x += w;
                const tip = stacked ? `${label} · ${s.name}: ${formatNumber(v)}` : `${label}: ${formatNumber(v)}`;
                return (
                  <rect
                    key={s.name}
                    x={rectX}
                    y={y}
                    width={Math.max(w - (stacked ? GAP : 0), 1.5)}
                    height={BAR}
                    rx={3}
                    className={`${shade(j, series.length).fill} outline-none focus-visible:stroke-slate-900 focus-visible:stroke-2`}
                    tabIndex={0}
                    aria-label={tip}
                    data-tip={tip}
                  />
                );
              })}
              <text x={LABEL_W + (totals[i] / max) * plot + 6} y={y + BAR / 2} dy="0.35em" className="fill-slate-700 text-[11px] tabular-nums">
                {formatNumber(totals[i])}
              </text>
            </g>
          );
        })}
      </svg>
    </ChartFrame>
  );
}
