// A list of library references. Used by /library (read-only, with
// the group name) and /groups/[id]/library (checkboxes for export, edit/delete).
import type { ReactNode } from "react";
import { EmptyState } from "./ui";

export type ReferenceItem = {
  id: string;
  citationKey: string;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  url: string | null;
  groupName?: string;
};

export function ReferenceList({
  refs,
  empty,
  selectForm,
  actions,
}: {
  refs: ReferenceItem[];
  empty: ReactNode;
  selectForm?: string; // id of the export form the checkboxes belong to
  actions?: (r: ReferenceItem) => ReactNode;
}) {
  if (refs.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <ul className="divide-y divide-slate-100" aria-label="References">
      {refs.map((r) => (
        <li key={r.id} aria-label={r.title} className="flex gap-3 py-3">
          {selectForm && (
            <input type="checkbox" name="id" value={r.id} form={selectForm} aria-label={`Select ${r.citationKey}`} className="mt-1 size-4 shrink-0 accent-indigo-600" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium break-words text-slate-900">{r.title}</div>
            <div className="text-xs text-slate-600">
              {[r.authors, r.venue, r.year].filter(Boolean).join(" · ") || "No details"}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{r.citationKey}</code>
              {r.groupName && <span className="text-slate-500">{r.groupName}</span>}
              {r.doi && (
                <a href={`https://doi.org/${encodeURIComponent(r.doi).replace(/%2F/g, "/")}`} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 hover:underline">
                  doi:{r.doi}
                </a>
              )}
              {!r.doi && r.url && (
                <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 hover:underline">
                  Link
                </a>
              )}
              {actions?.(r)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
