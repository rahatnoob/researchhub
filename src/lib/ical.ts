// =============================================================
// iCALENDAR (.ics) writer — RFC 5545, by hand (it's small).
//  • text is escaped: \ ; , and new lines
//  • lines longer than 75 bytes are "folded" (continued on the next line
//    after CRLF + a space), without splitting a multi-byte character
//  • every event is all-day (DTSTART;VALUE=DATE) with a stable UID, so
//    calendar apps update an event instead of duplicating it
// =============================================================

import type { CalendarEvent } from "./calendar";

export function escapeText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n|\r/g, "\\n");
}

export function foldLine(line: string) {
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join("\r\n ");
}

// A Date stored at local midnight → "20261231"
function dateValue(d: Date) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

function stamp(d: Date) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export function buildIcs({ name, events, host, baseUrl }: { name: string; events: CalendarEvent[]; host: string; baseUrl: string }) {
  const now = stamp(new Date());
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ResearchHub//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
  ];
  for (const e of events) {
    const next = new Date(e.date);
    next.setDate(next.getDate() + 1);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}@${host}`,
      `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${dateValue(e.date)}`,
      `DTEND;VALUE=DATE:${dateValue(next)}`,
      `SUMMARY:${escapeText(e.title)}`,
      `CATEGORIES:${e.type.toUpperCase()}`,
      `URL:${baseUrl}${e.link}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
