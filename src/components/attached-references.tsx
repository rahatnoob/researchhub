// =============================================================
// ATTACHED REFERENCES — the "References" card on a project or
// paper page: what's attached, a picker from the SAME group's library
// in the SAME tenant, Remove, and "Export … references (.bib)".
// =============================================================

import Link from "next/link";
import { and, asc, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences, projectReferences, submissionReferences } from "@/db/schema";
import { attachReference, detachReference } from "@/app/t/[slug]/groups/[id]/library/actions";
import { ActionForm } from "./action-form";
import { SubmitButton } from "./submit-button";
import { Card, EmptyState } from "./ui";

type Target = { projectId: string } | { submissionId: string };

export async function AttachedReferences({
  target,
  tenantId,
  tenantSlug,
  groupId,
  canEdit,
}: {
  target: Target;
  tenantId: string;
  tenantSlug: string;
  groupId: string;
  canEdit: boolean;
}) {
  const isProject = "projectId" in target;
  const attached = isProject
    ? await db
        .select({ id: libraryReferences.id, citationKey: libraryReferences.citationKey, title: libraryReferences.title, year: libraryReferences.year })
        .from(projectReferences)
        .innerJoin(libraryReferences, eq(projectReferences.referenceId, libraryReferences.id))
        .where(and(eq(projectReferences.projectId, target.projectId), eq(libraryReferences.tenantId, tenantId)))
        .orderBy(asc(libraryReferences.citationKey))
    : await db
        .select({ id: libraryReferences.id, citationKey: libraryReferences.citationKey, title: libraryReferences.title, year: libraryReferences.year })
        .from(submissionReferences)
        .innerJoin(libraryReferences, eq(submissionReferences.referenceId, libraryReferences.id))
        .where(and(eq(submissionReferences.submissionId, (target as { submissionId: string }).submissionId), eq(libraryReferences.tenantId, tenantId)))
        .orderBy(asc(libraryReferences.citationKey));

  const options = canEdit
    ? await db
        .select({ id: libraryReferences.id, citationKey: libraryReferences.citationKey, title: libraryReferences.title })
        .from(libraryReferences)
        .where(
          and(
            eq(libraryReferences.tenantId, tenantId),
            eq(libraryReferences.groupId, groupId),
            attached.length ? notInArray(libraryReferences.id, attached.map((a) => a.id)) : undefined,
          ),
        )
        .orderBy(asc(libraryReferences.citationKey))
        .limit(1000)
    : [];

  const hidden = (
    <>
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      {isProject ? (
        <input type="hidden" name="projectId" value={target.projectId} />
      ) : (
        <input type="hidden" name="submissionId" value={(target as { submissionId: string }).submissionId} />
      )}
    </>
  );
  const exportHref = isProject
    ? `/api/t/${encodeURIComponent(tenantSlug)}/library/export?project=${encodeURIComponent(target.projectId)}`
    : `/api/t/${encodeURIComponent(tenantSlug)}/library/export?submission=${encodeURIComponent((target as { submissionId: string }).submissionId)}`;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">References ({attached.length})</h2>
        {attached.length > 0 && (
          <a href={exportHref} download className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            Export this {isProject ? "project" : "paper"}&apos;s references (.bib)
          </a>
        )}
      </div>
      {attached.length === 0 ? (
        <div className="mt-3">
          <EmptyState>No references attached.</EmptyState>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100" aria-label="Attached references">
          {attached.map((r) => (
            <li key={r.id} aria-label={r.title} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 text-sm">
                <code className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">{r.citationKey}</code>
                <span className="text-slate-800">{r.title}</span>
                {r.year && <span className="text-slate-500"> ({r.year})</span>}
              </span>
              {canEdit && (
                <ActionForm action={detachReference}>
                  {hidden}
                  <input type="hidden" name="referenceId" value={r.id} />
                  <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50" pendingText="Removing...">
                    Remove
                  </SubmitButton>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit &&
        (options.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            {attached.length ? "Everything in the library is attached. " : "The group's library is empty. "}
            <Link href={`/t/${tenantSlug}/groups/${groupId}/library`} className="font-medium text-indigo-600 hover:text-indigo-700">
              Open the library
            </Link>
          </p>
        ) : (
          <ActionForm action={attachReference} className="mt-3 flex flex-wrap items-end gap-2">
            {hidden}
            <label className="min-w-0 flex-1 text-sm">
              <span className="block font-medium text-slate-700">Attach from the group library</span>
              <select name="referenceId" required className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs">
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.citationKey}: {o.title.slice(0, 80)}
                  </option>
                ))}
              </select>
            </label>
            <SubmitButton pendingText="Attaching...">Attach</SubmitButton>
          </ActionForm>
        ))}
    </Card>
  );
}
