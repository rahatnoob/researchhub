// =============================================================
// CSV — for the report downloads.
//  • Every cell is quoted, with " doubled, so commas and new lines are safe.
//  • FORMULA INJECTION: a spreadsheet runs a cell that starts with
//    = + - @ (or a tab / carriage return) as a formula, e.g. a task named
//    =HYPERLINK("http://evil","click"). Such cells get a ' in front, which
//    spreadsheets show as plain text.
//  • UTF-8 with a BOM, so Excel shows Bangla names correctly.
// =============================================================

export function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  if (/^\s*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: unknown[][]) {
  return "\uFEFF" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
