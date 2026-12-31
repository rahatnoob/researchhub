// The library's forms (add / edit by hand, add by DOI, import .bib)
// and the "Copy key" button. The server checks everything again.
"use client";

import { useActionState, useId, useState, useTransition } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast, useToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField } from "@/components/ui";
import { REFERENCE_TYPES } from "@/db/schema";
import { addByDoi, addReference, importBibtex, previewBibtex, updateReference, type ImportPreview } from "./actions";

const TYPE_LABELS: Record<(typeof REFERENCE_TYPES)[number], string> = {
  article: "Journal article",
  inproceedings: "Conference paper",
  book: "Book",
  incollection: "Book chapter",
  phdthesis: "PhD thesis",
  mastersthesis: "Master's thesis",
  techreport: "Technical report",
  misc: "Other",
};

type Ref = {
  id: string;
  citationKey: string;
  entryType: string;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  volume: string | null;
  pages: string | null;
  doi: string | null;
  url: string | null;
};

export function ReferenceForm({
  tenantSlug,
  groupId,
  reference,
}: {
  tenantSlug: string;
  groupId: string;
  reference?: Ref;
}) {
  const [state, action, pending] = useActionState(reference ? updateReference : addReference, undefined);
  useResultToast(state, { inlineErrors: true });
  useCloseOnSuccess(state);
  const v = state?.values;
  const e = state?.errors;
  const val = (name: keyof Ref) => v?.[name] ?? (reference?.[name] != null ? String(reference[name]) : "");
  const p = useId();
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="groupId" value={groupId} />
      {reference && <input type="hidden" name="referenceId" value={reference.id} />}
      <FormMessage error={state?.message} />
      <Field id={`${p}-title`} label="Title" name="title" required maxLength={500} defaultValue={val("title")} errors={e?.title} />
      <Field
        id={`${p}-authors`}
        label="Authors"
        name="authors"
        maxLength={2000}
        defaultValue={val("authors")}
        errors={e?.authors}
        hint='Like BibTeX: "Smith, John and Doe, Jane"'
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          id={`${p}-type`}
          label="Type"
          name="entryType"
          options={REFERENCE_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
          defaultValue={val("entryType") || "article"}
          errors={e?.entryType}
        />
        <Field id={`${p}-year`} label="Year" name="year" inputMode="numeric" maxLength={4} defaultValue={val("year")} errors={e?.year} />
        <Field id={`${p}-venue`} label="Journal / conference / publisher" name="venue" maxLength={500} defaultValue={val("venue")} errors={e?.venue} />
        <Field id={`${p}-volume`} label="Volume" name="volume" maxLength={50} defaultValue={val("volume")} errors={e?.volume} />
        <Field id={`${p}-pages`} label="Pages" name="pages" maxLength={50} defaultValue={val("pages")} errors={e?.pages} />
        <Field
          id={`${p}-key`}
          label="Citation key"
          name="citationKey"
          maxLength={100}
          defaultValue={val("citationKey")}
          errors={e?.citationKey}
          hint={reference ? undefined : "Leave empty to make one"}
        />
        <Field id={`${p}-doi`} label="DOI" name="doi" maxLength={300} defaultValue={val("doi")} errors={e?.doi} />
        <Field id={`${p}-url`} label="Link" name="url" type="url" maxLength={1000} defaultValue={val("url")} errors={e?.url} />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : reference ? "Save reference" : "Add reference"}
      </Button>
    </form>
  );
}

export function DoiForm({ tenantSlug, groupId }: { tenantSlug: string; groupId: string }) {
  const [state, action, pending] = useActionState(addByDoi, undefined);
  useResultToast(state, { inlineErrors: true });
  useCloseOnSuccess(state);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="groupId" value={groupId} />
      <FormMessage error={state?.message} />
      <Field
        label="DOI"
        name="doi"
        required
        maxLength={300}
        placeholder="10.1109/ACCESS.2020.2977007"
        defaultValue={state?.values?.doi}
        errors={state?.errors?.doi}
        hint="We look it up on Crossref and fill in the details."
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Looking up..." : "Look up and add"}
      </Button>
    </form>
  );
}

// Import: the file is read in the browser and sent as text, first for a
// preview (nothing saved), then, after "Import", for real.
export function ImportForm({ tenantSlug, groupId }: { tenantSlug: string; groupId: string }) {
  const toast = useToast();
  const [text, setText] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const fresh = preview?.entries?.filter((e) => !e.duplicate).length ?? 0;

  async function choose(file: File | undefined) {
    setPreview(null);
    setText(null);
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return setPreview({ error: "The file is bigger than 2 MB." });
    const content = await file.text();
    setText(content);
    startTransition(async () => setPreview(await previewBibtex(tenantSlug, groupId, content)));
  }

  return (
    <div className="space-y-3">
      <Field
        label="BibTeX file (.bib)"
        name="bibfile"
        type="file"
        accept=".bib,.bibtex,.txt,text/plain"
        onChange={(e) => void choose(e.currentTarget.files?.[0])}
        hint="Up to 2 MB and 1,000 entries. You'll see a preview first."
      />
      {pending && <p className="text-sm text-slate-500">Reading…</p>}
      {preview?.error && <FormMessage error={preview.error} />}
      {preview?.entries && (
        <>
          <p className="text-sm text-slate-700" aria-live="polite">
            {preview.entries.length} {preview.entries.length === 1 ? "entry" : "entries"} found: {fresh} new,{" "}
            {preview.entries.length - fresh} duplicate{preview.entries.length - fresh === 1 ? "" : "s"}.
          </p>
          <ul
            aria-label="Import preview"
            className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 text-sm"
          >
            {preview.entries.map((e, i) => (
              <li key={i} className="px-3 py-2">
                <span className="font-mono text-xs text-slate-500">{e.citationKey}</span>{" "}
                <span className={e.duplicate ? "text-slate-400 line-through" : "text-slate-800"}>{e.title}</span>
                {e.year && <span className="text-slate-500"> ({e.year})</span>}
                {e.duplicate && <span className="block text-xs text-amber-700">Skipped: {e.duplicate}</span>}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            disabled={pending || fresh === 0 || !text}
            onClick={() =>
              startTransition(async () => {
                const result = await importBibtex(tenantSlug, groupId, text!);
                if (result.error) setPreview({ error: result.error });
                else {
                  toast.success(result.success ?? "Imported");
                  setPreview(null);
                  setText(null);
                }
              })
            }
          >
            {pending ? "Importing..." : `Import ${fresh} reference${fresh === 1 ? "" : "s"}`}
          </Button>
        </>
      )}
    </div>
  );
}

export function CopyKeyButton({ citationKey }: { citationKey: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard.writeText(citationKey).then(
          () => toast.success(`Copied ${citationKey}`),
          () => toast.error("Couldn't copy. Select the key and copy it yourself."),
        )
      }
      className="rounded px-1.5 py-0.5 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
      aria-label={`Copy citation key ${citationKey}`}
    >
      Copy key
    </button>
  );
}
