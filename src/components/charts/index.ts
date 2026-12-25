// Small SVG charts with no chart library: each is a server component,
// with one tiny shared client piece (chart-frame.tsx) for tooltips.
// Every chart has a title, <title>/<desc> for screen readers, a
// "Show data" table, and fits a 390px phone without scrolling.
export { BarChart } from "./bar-chart";
export { DonutChart } from "./donut-chart";
export { LineChart } from "./line-chart";
export { Sparkline } from "./sparkline";
