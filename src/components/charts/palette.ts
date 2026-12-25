// Chart colours: shades of the lab's accent colour (Settings → Accent colour).
// Our series are ordered (To do → Done, Draft → Published), so lighter =
// earlier and darker = later reads naturally and stays clear for
// colour-blind readers. Full class names are written out so Tailwind
// generates them ("indigo" is mapped to the accent in globals.css).

const SHADES: Record<number, { fill: string; bg: string; stroke: string }[]> = {
  1: [{ fill: "fill-indigo-600", bg: "bg-indigo-600", stroke: "stroke-indigo-600" }],
  2: [
    { fill: "fill-indigo-400", bg: "bg-indigo-400", stroke: "stroke-indigo-400" },
    { fill: "fill-indigo-700", bg: "bg-indigo-700", stroke: "stroke-indigo-700" },
  ],
  3: [
    { fill: "fill-indigo-300", bg: "bg-indigo-300", stroke: "stroke-indigo-300" },
    { fill: "fill-indigo-500", bg: "bg-indigo-500", stroke: "stroke-indigo-500" },
    { fill: "fill-indigo-800", bg: "bg-indigo-800", stroke: "stroke-indigo-800" },
  ],
  4: [
    { fill: "fill-indigo-300", bg: "bg-indigo-300", stroke: "stroke-indigo-300" },
    { fill: "fill-indigo-500", bg: "bg-indigo-500", stroke: "stroke-indigo-500" },
    { fill: "fill-indigo-700", bg: "bg-indigo-700", stroke: "stroke-indigo-700" },
    { fill: "fill-indigo-900", bg: "bg-indigo-900", stroke: "stroke-indigo-900" },
  ],
  5: [
    { fill: "fill-indigo-200", bg: "bg-indigo-200", stroke: "stroke-indigo-200" },
    { fill: "fill-indigo-400", bg: "bg-indigo-400", stroke: "stroke-indigo-400" },
    { fill: "fill-indigo-600", bg: "bg-indigo-600", stroke: "stroke-indigo-600" },
    { fill: "fill-indigo-700", bg: "bg-indigo-700", stroke: "stroke-indigo-700" },
    { fill: "fill-indigo-900", bg: "bg-indigo-900", stroke: "stroke-indigo-900" },
  ],
};

// Colour number `i` out of `n` series (more than 5 reuse the 5-step ramp)
export function shade(i: number, n: number) {
  const ramp = SHADES[Math.min(Math.max(n, 1), 5)];
  return ramp[Math.min(i, ramp.length - 1)];
}

export function formatNumber(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
