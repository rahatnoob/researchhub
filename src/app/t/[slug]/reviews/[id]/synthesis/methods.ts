// Domain prompts, not substitutes for instrument-specific signalling questions or algorithms.
export const rubrics = {
  "RoB 2": [
    "Random allocation and concealment",
    "Adherence to assigned interventions",
    "Outcome data completeness",
    "Unbiased measurement",
    "Prespecified reporting",
  ],
  "ROBINS-I": [
    "Control of confounding",
    "Representative participant selection",
    "Intervention classification",
    "Adherence to planned interventions",
    "Missing data handling",
    "Unbiased measurement",
    "Prespecified reporting",
  ],
  CASP: [
    "Focused research question",
    "Appropriate design",
    "Recruitment",
    "Confounding control",
    "Credibility of results",
    "Local applicability",
  ],
  "Newcastle-Ottawa": ["Group selection", "Comparability", "Exposure or outcome ascertainment"],
  JBI: [
    "Explicit inclusion criteria",
    "Setting and sample description",
    "Valid exposure measurement",
    "Confounders identified",
    "Confounders addressed",
    "Valid outcomes",
    "Appropriate analysis",
  ],
  "Kitchenham CS": [
    "Research aims",
    "Context",
    "Study design",
    "Comparison strategy",
    "Data collection",
    "Rigorous analysis",
    "Threats to validity",
    "Reproducibility",
  ],
};
export function summarizeNumbers(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return "No comparable observations";
  const n = sorted.length;
  function quantile(p: number) {
    const index = (n - 1) * p;
    const lower = Math.floor(index);
    return sorted[lower] + (index - lower) * (sorted[Math.ceil(index)] - sorted[lower]);
  }
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const fmt = (x: number) => Number(x.toPrecision(5));
  return `n=${n} · min ${sorted[0]} · median ${fmt(quantile(0.5))} · IQR ${fmt(quantile(0.75) - quantile(0.25))} · mean ${fmt(mean)} · sample SD ${n > 1 ? fmt(sd) : "—"}`;
}
