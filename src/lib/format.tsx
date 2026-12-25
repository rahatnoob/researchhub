// =============================================================
// COMMENT FORMATTING — a small, SAFE renderer for comment text.
//
//   renderComment(body, mentionedNames)  →  React elements
//
// It never builds HTML strings and never uses dangerouslySetInnerHTML:
// every piece of text goes through React, which escapes it. So "<script>"
// in a comment is shown as the characters < s c r i p t >, never run.
//
// Supported:
//   **bold**   *italic*   `code`
//   - bullet lists / * bullet lists     1. numbered lists
//   line breaks (one Enter) and paragraphs (an empty line)
//   http(s) links, found automatically (nothing else: no javascript:,
//   no [text](url) syntax, so a link always shows its real address)
//   @[Name] mentions — highlighted only if that person really was
//   mentioned (could view the task/paper); otherwise shown as plain text
// =============================================================

import type { ReactNode } from "react";

// One regex for every inline piece. Order matters: code first (nothing is
// formatted inside code), then mentions, links, bold, italic.
const INLINE = /(`[^`\n]{1,500}`)|(@\[[^\]\n]{1,80}\])|(https?:\/\/[^\s<>"'`]{1,2000})|(\*\*[^*\n]{1,500}\*\*)|(\*[^*\n]{1,500}\*)/g;

// A link may end with punctuation that belongs to the sentence, e.g. "see https://x.org."
function splitTrailing(url: string) {
  const match = url.match(/[.,;:!?)\]]+$/);
  return match ? [url.slice(0, -match[0].length), match[0]] : [url, ""];
}

function safeHref(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function inline(text: string, mentioned: Set<string>, keyPrefix: string, depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const [token, code, mention, url, bold, italic] = match;
    const key = `${keyPrefix}-${i++}`;
    if (code) {
      out.push(
        <code key={key} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.85em] text-slate-800">
          {code.slice(1, -1)}
        </code>,
      );
    } else if (mention) {
      const name = mention.slice(2, -1);
      out.push(
        mentioned.has(name.toLowerCase()) ? (
          <span key={key} data-mention className="rounded bg-indigo-50 px-1 font-medium text-indigo-700">
            @{name}
          </span>
        ) : (
          token
        ),
      );
    } else if (url) {
      const [clean, trailing] = splitTrailing(url);
      const href = safeHref(clean);
      out.push(
        href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow ugc" className="break-all text-indigo-600 underline hover:text-indigo-700">
            {clean}
          </a>
        ) : (
          clean
        ),
      );
      if (trailing) out.push(trailing);
    } else if (bold && depth < 2) {
      out.push(
        <strong key={key} className="font-semibold text-slate-900">
          {inline(bold.slice(2, -2), mentioned, key, depth + 1)}
        </strong>,
      );
    } else if (italic && depth < 2) {
      out.push(<em key={key}>{inline(italic.slice(1, -1), mentioned, key, depth + 1)}</em>);
    } else {
      out.push(token);
    }
    last = start + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+(.*)$/;

export function renderComment(body: string, mentionedNames: Iterable<string> = []): ReactNode {
  const mentioned = new Set([...mentionedNames].map((n) => n.toLowerCase()));
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const k = `p${blocks.length}`;
    blocks.push(
      <p key={k}>
        {paragraph.flatMap((line, n) => [...(n ? [<br key={`${k}-br${n}`} />] : []), ...inline(line, mentioned, `${k}-${n}`)])}
      </p>,
    );
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const k = `l${blocks.length}`;
    const items = list.items.map((item, n) => <li key={`${k}-${n}`}>{inline(item, mentioned, `${k}-${n}`)}</li>);
    blocks.push(
      list.type === "ul" ? (
        <ul key={k} className="list-disc pl-5">
          {items}
        </ul>
      ) : (
        <ol key={k} className="list-decimal pl-5">
          {items}
        </ol>
      ),
    );
    list = null;
  };

  for (const line of lines) {
    const bullet = line.match(BULLET);
    const numbered = bullet ? null : line.match(NUMBERED);
    if (bullet || numbered) {
      flushParagraph();
      const type = bullet ? "ul" : "ol";
      if (list && list.type !== type) flushList();
      list ??= { type, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (line.trim() === "") {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return <div className="space-y-2 break-words">{blocks}</div>;
}

// The names written as @[Name] in a comment (at most 20, no repeats)
export function mentionNames(body: string) {
  const names = [...body.matchAll(/@\[([^\]\n]{1,80})\]/g)].map((m) => m[1].trim()).filter(Boolean);
  return [...new Set(names.map((n) => n.toLowerCase()))].slice(0, 20);
}
