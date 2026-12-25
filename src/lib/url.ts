// Build a link that changes some search params and keeps the others,
// e.g. a status filter link that keeps what was typed in the search box.
//   withParams("/projects", { q: "iot", status: "active" }, { status: undefined })
//   → "/projects?q=iot"
export function withParams(
  path: string,
  current: Record<string, string | string[] | undefined>,
  changes: Record<string, string | undefined>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...current, ...changes })) {
    if (typeof value === "string" && value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

// A path on THIS site to send someone to (e.g. "?next=/projects" after
// login), or the fallback. Browsers silently drop tabs and newlines in
// addresses, so "/<tab>/evil.com" would become "//evil.com" (another site):
// any control character is refused, and the URL parser has the final say.
export function safeLocalPath(value: unknown, fallback: string) {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 500) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  const base = "http://same-site.invalid";
  try {
    const url = new URL(value, base);
    return url.origin === base ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}

// A search param as a trimmed, length-limited string ("" if missing)
export function textParam(value: string | string[] | undefined, max = 100) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

// Escape % and _ so a search for "50%" matches literally in a SQL LIKE
export function likePattern(text: string) {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
