// =============================================================
// HIGH-VELOCITY SLR UX HELPERS
// Pure, browser-safe utilities for natural paperCode sorting,
// safe keyword highlighting in titles/abstracts, and prose field
// detection. Shared by Screening, Studies, and unit tests.
// =============================================================

/**
 * Natural numeric comparator for study paper codes (e.g. P2 < P10 < P100).
 * Falls back to locale-insensitive string comparison for non-numeric prefixes.
 */
export function comparePaperCodes(a: string, b: string): number {
  const ma = /^([A-Za-z]*)(\d+)(.*)$/.exec(a.trim());
  const mb = /^([A-Za-z]*)(\d+)(.*)$/.exec(b.trim());
  if (ma && mb && ma[1].toLowerCase() === mb[1].toLowerCase()) {
    const diff = Number.parseInt(ma[2], 10) - Number.parseInt(mb[2], 10);
    if (diff !== 0) return diff;
    return ma[3].localeCompare(mb[3]);
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export type HighlightSegment = {
  text: string;
  kind: "plain" | "include" | "exclude";
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Parses a comma/newline-separated keyword list into clean deduplicated terms
 * (minimum length 2, capped at 25 terms to prevent ReDoS / sluggish rendering).
 */
export function parseHighlightTerms(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const cleaned = part.trim().slice(0, 60);
    if (cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 25) break;
  }
  return out;
}

/**
 * Splits text into safe highlight segments for include (green) and exclude (rose) terms.
 * Longest match wins; exclude wins ties so exclusion red flags are never hidden.
 */
export function segmentHighlightedText(
  text: string,
  includeTerms: string[],
  excludeTerms: string[],
): HighlightSegment[] {
  if (!text) return [];
  const incClean = includeTerms.map((t) => t.trim()).filter((t) => t.length >= 2);
  const excClean = excludeTerms.map((t) => t.trim()).filter((t) => t.length >= 2);
  if (incClean.length === 0 && excClean.length === 0) {
    return [{ text, kind: "plain" }];
  }

  const excSet = new Set(excClean.map((t) => t.toLowerCase()));
  const all = [...new Set([...excClean, ...incClean])].sort((a, b) => b.length - a.length);
  const regex = new RegExp(`(${all.map(escapeRegExp).join("|")})`, "gi");

  const segments: HighlightSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(regex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ text: text.slice(lastIndex, idx), kind: "plain" });
    }
    const matched = match[0];
    const kind = excSet.has(matched.toLowerCase()) ? "exclude" : "include";
    segments.push({ text: matched, kind });
    lastIndex = idx + matched.length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), kind: "plain" });
  }
  return segments;
}

/**
 * Identifies long-form prose extraction fields that should render as a multi-line
 * <textarea> instead of a cramped single-line <input>.
 */
export function isProseExtractionField(field: { key: string; label: string; fieldType: string }): boolean {
  if (field.fieldType !== "text") return false;
  const hay = `${field.key} ${field.label}`.toLowerCase();
  return /(finding|objective|problem|summary|limitation|method|algorithm|note|observation|contribution|baseline|architecture|description|takeaway|outcome|result)/.test(
    hay,
  );
}
