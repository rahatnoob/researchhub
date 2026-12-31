"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { FormState } from "@/lib/form-state";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { PdfPage } from "./pdf-page";

type Note = { id: string; quote: string; body: string; page: number; version: string; revision: number };
type Props = {
  draft?: { body: string; quote: string; page: number; revision: string };
  action: (fd: FormData) => Promise<FormState>;
  version: string;
  initialPage: number;
  study: string;
  canShare: boolean;
  abstract: string;
  versions: { id: string; name: string; date?: string }[];
  src: string;
  questions: { id: string; code: string; question: string }[];
  notes: (Note & { kind: string; remote: string | null })[];
  shared: (Note & { questionId: string | null; mine: string | null })[];
};
const button =
  "rounded-md border border-slate-200 bg-surface px-3 py-2 text-sm font-medium hover:bg-indigo-50 disabled:opacity-50";
const input = "mt-2 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm";
export function WorkspaceReader({
  action,
  draft,
  version,
  initialPage,
  study,
  canShare,
  abstract,
  versions,
  src,
  questions,
  notes,
  shared,
}: Props) {
  const [count, setCount] = useState(0);
  const [cursor, go] = useState(Math.max(1, Math.floor(initialPage)));
  const page = Math.min(cursor, count || cursor);
  const [zoom, setZoom] = useState(1);
  const [body, setBody] = useState(draft?.body ?? "");
  const [quote, setQuote] = useState(draft?.quote ?? "");
  const [origin, setOrigin] = useState(draft?.page ?? page);
  const [status, setStatus] = useState("");
  const [position, setPosition] = useState("");
  const [pending, start] = useTransition();
  const [tab, setTab] = useState("Notes");
  const [query, search] = useState("");
  const [confirm, setConfirm] = useState("");
  const revision = useRef(draft?.revision ?? "");
  const saved = useRef(JSON.stringify([draft?.body ?? "", draft?.quote ?? "", draft?.page ?? page]));
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    if (!count) return;
    const timer = setTimeout(() => {
      const fd = new FormData();
      fd.set("op", "progress");
      fd.set("page", String(page));
      fd.set("version", version);
      void action(fd)
        .then((result) => setPosition(result?.success ?? "Position not saved"))
        .catch(() => setPosition("Position not saved"));
    }, 650);
    return () => clearTimeout(timer);
  }, [page, count, version, action]);
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (saved.current !== JSON.stringify([body, quote, origin])) e.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [body, quote, origin]);
  useEffect(() => {
    const snapshot = JSON.stringify([body, quote, origin]);
    if (pending || snapshot === saved.current) return;
    const timer = setTimeout(() => {
      queue.current = queue.current
        .then(async () => {
          const fd = new FormData();
          fd.set("op", "draft");
          fd.set("draftRevision", revision.current);
          fd.set("body", body);
          fd.set("quote", quote);
          fd.set("page", String(origin));
          fd.set("version", version);
          const result = await action(fd);
          if (result?.values?.revision) {
            revision.current = result.values.revision;
            saved.current = snapshot;
            setStatus("Private draft saved");
          } else setStatus(result?.message ?? "Draft not saved");
        })
        .catch(() => setStatus("Draft not saved. Check your connection."));
    }, 600);
    return () => clearTimeout(timer);
  }, [action, body, quote, origin, pending, version]);
  function capture(bookmark = false) {
    const fd = new FormData();
    fd.set("op", "capture");
    fd.set("kind", bookmark ? "bookmark" : "note");
    fd.set("page", String(bookmark ? page : origin));
    fd.set("version", version);
    if (!bookmark) {
      fd.set("quote", quote);
      fd.set("body", body);
    }
    start(async () => {
      try {
        await queue.current;
        fd.set("draftRevision", revision.current);
        const result = await action(fd);
        if (result?.success) {
          if (!bookmark) {
            revision.current = "";
            saved.current = JSON.stringify(["", "", origin]);
            setBody("");
            setQuote("");
          }
          setTab("Notes");
          setStatus(bookmark ? "Page bookmarked" : "Saved privately");
        } else setStatus(result?.message ?? "Could not save. Retry.");
      } catch {
        setStatus("Save failed. Your text is still here. Retry when connected.");
      }
    });
  }
  const at = (v: string, n: number) =>
    "?study=" + encodeURIComponent(study) + "&version=" + encodeURIComponent(v) + "&page=" + n;
  const jump = (note: Note) =>
    !note.version ? (
      <span>Reference note</span>
    ) : note.version === version ? (
      <button className="text-indigo-700 underline" onClick={() => go(note.page)}>
        Page {note.page}
      </button>
    ) : versions.some((v) => v.id === note.version) ? (
      <Link href={at(note.version, note.page)} className="text-indigo-700 underline">
        Other version · p. {note.page}
      </Link>
    ) : (
      <span>Unavailable source · p. {note.page}</span>
    );
  const matches = (n: Note) => (n.quote + " " + n.body).toLowerCase().includes(query.toLowerCase());
  const privateNotes = notes.filter(matches);
  const observations = shared.filter(matches);
  return (
    <div className="mx-auto grid max-w-[1680px] items-start gap-4 p-3 md:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,30%)]">
      <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-surface shadow-xs">
        {src ? (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 text-sm">
              <select
                className={button + " max-w-full flex-1 truncate"}
                aria-label="PDF version"
                value={version}
                onChange={(e) => {
                  if (
                    saved.current === JSON.stringify([body, quote, origin]) ||
                    window.confirm("Leave before saving the latest draft?")
                  ) {
                    location.assign(at(e.target.value, 1));
                  }
                }}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.date} · {v.name}
                  </option>
                ))}
              </select>
              <a className="text-indigo-700" href={src} target="_blank" rel="noopener noreferrer">
                Open original ↗
              </a>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 p-2 text-sm">
              <button className={button} disabled={page <= 1} onClick={() => go(page - 1)} aria-label="Previous page">
                ←
              </button>
              <input
                aria-label="Page number"
                className="w-16 rounded-md border border-slate-200 p-2"
                type="number"
                min={1}
                max={count || 1}
                key={page}
                defaultValue={page}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => go(Math.max(1, Math.min(count, Math.floor(Number(e.currentTarget.value) || 1))))}
              />
              <span>of {count || "…"}</span>
              <button className={button} disabled={page >= count} onClick={() => go(page + 1)} aria-label="Next page">
                →
              </button>
              <button
                className={button}
                aria-label="Zoom out"
                disabled={zoom <= 0.5}
                onClick={() => setZoom(zoom - 0.25)}
              >
                −
              </button>
              <button className={button} onClick={() => setZoom(1)}>
                {zoom === 1 ? "Fit width" : zoom * 100 + "%"}
              </button>
              <button className={button} aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)}>
                +
              </button>
              <button className={button} disabled={!count || pending} onClick={() => capture(true)}>
                Bookmark
              </button>
              <span className="text-xs text-slate-500">{position}</span>
            </div>
            <PdfPage
              src={src}
              page={page}
              zoom={zoom}
              ready={setCount}
              quotes={notes.filter((n) => n.page === page && n.version === version && n.quote).map((n) => n.quote)}
              select={(text) => {
                if (
                  pending ||
                  ((body || quote) && !window.confirm("Replace the current passage and use this page for your note?"))
                )
                  return;
                setTab("Notes");
                setQuote(text);
                setOrigin(page);
                setStatus("");
              }}
            />
          </>
        ) : (
          <div className="mx-auto max-w-2xl px-6 py-12">
            <h2 className="text-xl font-semibold">{abstract ? "Abstract" : "No PDF attached"}</h2>
            <p className="mt-4 whitespace-pre-wrap leading-8 text-slate-600">
              {abstract ||
                (study
                  ? "Attach a PDF from the paper inventory to read and highlight it here."
                  : "You can write private reference notes now. Open a linked review to work with its evidence.")}
            </p>
          </div>
        )}
      </section>
      <aside className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-surface p-4 shadow-xs">
        <div className="flex gap-2">
          {(study ? ["Notes", "Evidence"] : ["Notes"]).map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
              className={button + " aria-pressed:bg-indigo-50 aria-pressed:text-indigo-700"}
            >
              {t === "Notes" ? "Private notes" : "Shared evidence"} · {t === "Notes" ? notes.length : shared.length}
            </button>
          ))}
        </div>
        {tab === "Notes" && (
          <div className="space-y-2 text-sm">
            {quote ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
                <strong>Review selection · p. {origin}</strong>
                <blockquote className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap">{quote}</blockquote>
                <button type="button" disabled={pending} className="mt-2 underline" onClick={() => setQuote("")}>
                  Remove selection
                </button>
              </div>
            ) : (
              src && (
                <p className="text-slate-600">Select a passage in the PDF to review it before saving a highlight.</p>
              )
            )}
            <textarea
              className={input}
              rows={4}
              maxLength={8000}
              aria-label="New private note"
              placeholder="What matters for your review?"
              disabled={pending}
              value={body}
              onChange={(e) => {
                if (!quote && !body) setOrigin(page);
                setBody(e.target.value);
                setStatus("");
              }}
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {src ? "Page " + (quote || body ? origin : page) : "Reference"} · Only me
              </span>
              <button
                className="rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                disabled={pending || (!body.trim() && !quote)}
                onClick={() => capture()}
              >
                {pending ? "Saving…" : quote ? "Save highlight" : "Save private note"}
              </button>
            </div>
            <p role="status" className="text-xs text-indigo-700">
              {status}
            </p>
          </div>
        )}
        <input
          type="search"
          className={input}
          placeholder="Find a note or quotation"
          aria-label="Search notes"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="max-h-[68vh] divide-y divide-slate-200 overflow-auto text-sm [overflow-wrap:anywhere]">
          {tab === "Notes"
            ? privateNotes.map((n) => (
                <article key={n.id} className="space-y-2 py-4">
                  <div className="flex items-center justify-between text-xs">
                    {jump(n)}
                    <span className="text-slate-500">
                      {n.remote ? "Zotero" : n.kind} · v{n.revision}
                    </span>
                  </div>
                  {n.quote && <blockquote className="border-l-2 border-amber-400 pl-3">{n.quote}</blockquote>}
                  <p className="whitespace-pre-wrap">{n.body}</p>
                  {n.kind !== "bookmark" && (
                    <>
                      <details>
                        <summary className="cursor-pointer text-indigo-700">Edit private note</summary>
                        <ActionForm key={n.revision} action={action}>
                          <input type="hidden" name="op" value="edit" />
                          <input type="hidden" name="noteId" value={n.id} />
                          <input type="hidden" name="revision" value={n.revision} />
                          <textarea
                            aria-label="Edit note text"
                            name="body"
                            className={input}
                            required
                            defaultValue={n.body}
                            maxLength={8000}
                          />
                          <SubmitButton>Save changes</SubmitButton>
                        </ActionForm>
                      </details>
                      {canShare && n.version === version && (
                        <div>
                          {shared.some((s) => s.mine === n.id && s.revision === n.revision) ? (
                            <p className="text-xs text-emerald-700">Shared at this revision</p>
                          ) : confirm !== n.id ? (
                            <button className={button} onClick={() => setConfirm(n.id)}>
                              Review before sharing
                            </button>
                          ) : (
                            <ActionForm action={action} className="space-y-2 rounded-lg bg-slate-50 p-3">
                              <input type="hidden" name="op" value="publish" />
                              <input type="hidden" name="noteId" value={n.id} />
                              <input type="hidden" name="revision" value={n.revision} />
                              <input type="hidden" name="version" value={version} />
                              <p>
                                Everyone in this review can see the text above. Future edits stay private until you
                                share another revision.
                              </p>
                              <select name="questionId" aria-label="Research question" className={input}>
                                <option value="">No question selected</option>
                                {questions.map((q) => (
                                  <option key={q.id} value={q.id}>
                                    {q.code} · {q.question}
                                  </option>
                                ))}
                              </select>
                              <SubmitButton>Share evidence</SubmitButton>{" "}
                              <button type="button" onClick={() => setConfirm("")}>
                                Cancel
                              </button>
                            </ActionForm>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </article>
              ))
            : observations.map((s) => (
                <article key={s.id} className="space-y-2 py-4">
                  <div className="text-xs">
                    {jump(s)} · v{s.revision} {questions.find((q) => q.id === s.questionId)?.code}
                  </div>
                  {s.quote && <blockquote className="border-l-2 border-amber-400 pl-3">{s.quote}</blockquote>}
                  <p className="whitespace-pre-wrap">{s.body}</p>
                  {s.mine && (
                    <ActionForm action={action}>
                      <input type="hidden" name="noteId" value={s.mine} />
                      <input type="hidden" name="op" value="withdraw" />
                      <SubmitButton variant="secondary">Withdraw all shared revisions</SubmitButton>
                    </ActionForm>
                  )}
                </article>
              ))}
          {(tab === "Notes" ? !privateNotes.length : !observations.length) && (
            <p className="py-4 text-slate-500">
              {query ? "No matches." : tab === "Notes" ? "No private notes yet." : "No evidence shared yet."}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
