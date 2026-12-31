// The "write a comment" box under a thread.
// Typing "@" suggests people who can view this task/paper (from
// /api/mentions); choosing one inserts "@[Their Name]". A small
// "Formatting help" explains **bold**, *italic*, `code` and lists.
"use client";

import { useActionState, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage, TextAreaField } from "@/components/ui";
import type { CommentTarget } from "@/lib/comments";
import { addComment } from "./actions";

type Person = { id: string; name: string };

// The "@something" being typed just before the cursor, if any
function mentionQuery(text: string, caret: number) {
  const match = text.slice(0, caret).match(/(^|\s)@([^\s@[\]]{0,30})$/);
  return match ? { query: match[2], start: caret - match[2].length - 1 } : null;
}

export function CommentForm({ tenantSlug, target }: { tenantSlug: string; target: CommentTarget }) {
  const [state, formAction, pending] = useActionState(addComment, undefined);
  useResultToast(state, { inlineErrors: true }); // success as a toast; errors stay inline
  const box = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [people, setPeople] = useState<Person[]>([]);
  const [active, setActive] = useState(0);
  const [at, setAt] = useState<{ query: string; start: number } | null>(null);

  // Look up names as you type after "@" (a short pause first, to avoid a request per key)
  useEffect(() => {
    if (!at) return;
    const params = new URLSearchParams({ q: at.query });
    if ("taskId" in target) params.set("taskId", target.taskId);
    else if ("submissionId" in target) params.set("submissionId", target.submissionId);
    else if ("reviewId" in target) params.set("reviewId", target.reviewId);
    else params.set("reviewStudyId", target.reviewStudyId);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/t/${encodeURIComponent(tenantSlug)}/mentions?${params}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { people: [] }))
        .then((data: { people: Person[] }) => {
          setPeople(data.people);
          setActive(0);
        })
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [at, target, tenantSlug]);

  const open = !!at && people.length > 0;

  function onInput() {
    const el = box.current;
    if (!el) return;
    const found = mentionQuery(el.value, el.selectionStart);
    setAt(found);
    if (!found) setPeople([]);
  }

  function choose(person: Person) {
    const el = box.current;
    if (!el || !at) return;
    const before = el.value.slice(0, at.start);
    const after = el.value.slice(el.selectionStart);
    const insert = `@[${person.name}] `;
    el.value = before + insert + after;
    const caret = before.length + insert.length;
    el.setSelectionRange(caret, caret);
    el.focus();
    setAt(null);
    setPeople([]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : people.length - 1)) % people.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      choose(people[active]);
    } else if (e.key === "Escape") {
      setAt(null);
      setPeople([]);
    }
  }

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      {"taskId" in target ? (
        <input type="hidden" name="taskId" value={target.taskId} />
      ) : "submissionId" in target ? (
        <input type="hidden" name="submissionId" value={target.submissionId} />
      ) : "reviewId" in target ? (
        <input type="hidden" name="reviewId" value={target.reviewId} />
      ) : (
        <input type="hidden" name="reviewStudyId" value={target.reviewStudyId} />
      )}
      <FormMessage error={state?.message} />
      <div className="relative">
        <TextAreaField
          ref={box}
          label="Add a comment"
          name="body"
          maxLength={2000}
          placeholder="Write a comment… Type @ to mention someone."
          // after a successful post the box empties; after an error it keeps the text
          defaultValue={state?.values?.body ?? ""}
          errors={state?.errors?.body}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onBlur={() => setTimeout(() => setAt(null), 150)}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
        />
        {open && (
          <ul id={listId} role="listbox" aria-label="People to mention" className="absolute z-20 mt-1 w-64 max-w-full overflow-hidden rounded-md border border-slate-200 bg-surface py-1 shadow-lg">
            {people.map((p, i) => (
              <li
                key={p.id}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus in the box
                  choose(p);
                }}
                className={`cursor-pointer px-3 py-1.5 text-sm ${i === active ? "bg-indigo-50 text-indigo-800" : "text-slate-700"}`}
              >
                {p.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending} className="px-3 py-1.5">
          {pending ? "Posting..." : "Post comment"}
        </Button>
        <details className="text-xs text-slate-500">
          <summary className="cursor-pointer hover:text-slate-700">Formatting help</summary>
          <p className="mt-1">
            **bold**, *italic*, `code`, lines starting with &quot;- &quot; or &quot;1. &quot; make lists, links work as they are, and @ mentions a person.
          </p>
        </details>
      </div>
    </form>
  );
}
