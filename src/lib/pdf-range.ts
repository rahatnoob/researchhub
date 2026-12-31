export function pdfRange(value: string | null, size: number): { start: number; end: number; partial: boolean } | null {
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  if (!value) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  if (!match[1]) {
    if (last === 0) return null;
    return { start: Math.max(0, size - last), end: size - 1, partial: true };
  }
  const end = match[2] ? Math.min(size - 1, last) : size - 1;
  return first <= end ? { start: first, end, partial: true } : null;
}

export function pdfHeaders(name: string, size: number, range: NonNullable<ReturnType<typeof pdfRange>>) {
  const safeName = name.replace(/[\u0000-\u001f\u007f]/g, "").toWellFormed();
  const inlineName = safeName.replace(/[^\w.\- ]/g, "_");
  const headers = new Headers({
    "Content-Type": "application/pdf",
    "Content-Length": String(range.end - range.start + 1),
    "Content-Disposition": `inline; filename="${inlineName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "sandbox",
    "X-Content-Type-Options": "nosniff",
  });
  if (range.partial) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  return headers;
}
