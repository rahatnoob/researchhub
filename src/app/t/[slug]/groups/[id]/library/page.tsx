// =============================================================
// /t/[slug]/groups/[id]/library — one group's reference library.
// Members can view, search, add (by hand, by DOI, from a .bib file),
// export and copy keys. Whoever added a reference, or a manager, can
// edit or delete it. Outsiders are refused on the server.
// =============================================================

import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantLibraryAccess } from "@/lib/library";
import { contains } from "@/lib/search";
import { denyAccess } from "@/lib/security-log";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog } from "@/components/dialog";
import { ReferenceList } from "@/components/reference-list";
import { SearchBox } from "@/components/search-box";
import { Card, PageHeader } from "@/components/ui";
import { deleteReference } from "./actions";
import { CopyKeyButton, DoiForm, ImportForm, ReferenceForm } from "./library-forms";
import { LibrarySelectionBar } from "./library-selection-bar";

export const metadata = { title: "Reference library" };

export default async function GroupLibraryPage(props: PageProps<"/t/[slug]/groups/[id]/library">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantLibraryAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) return denyAccess(ctx.user, "view group library", ctx.tenant.id);
  const { group, canManage } = access;
  const q = textParam((await props.searchParams).q);

  const refs = await db
    .select()
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.tenantId, ctx.tenant.id),
        eq(libraryReferences.groupId, group.id),
        q
          ? or(
              contains(libraryReferences.title, q),
              contains(libraryReferences.authors, q),
              contains(libraryReferences.citationKey, q),
              contains(libraryReferences.doi, q),
            )
          : undefined,
      ),
    )
    .orderBy(asc(libraryReferences.citationKey));

  const exportUrl = `/api/t/${ctx.tenant.slug}/library/export`;

  return (
    <>
      <PageHeader
        title={`Library: ${group.name}`}
        description="The group's shared references, ready to cite."
        actions={
          <Link href={`${ctx.basePath}/groups/${group.id}`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            ← Back to the group
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href={`${ctx.basePath}/groups/${group.id}/library/zotero`} className="self-center px-2 text-sm font-medium text-indigo-700 underline">Zotero group PDFs</Link>
        <Dialog trigger="Add by hand" title="Add a reference">
          <ReferenceForm tenantSlug={ctx.tenant.slug} groupId={group.id} />
        </Dialog>
        <Dialog trigger="Add by DOI" title="Add by DOI" variant="secondary">
          <DoiForm tenantSlug={ctx.tenant.slug} groupId={group.id} />
        </Dialog>
        <Dialog trigger="Import .bib" title="Import a BibTeX file" variant="secondary">
          <ImportForm tenantSlug={ctx.tenant.slug} groupId={group.id} />
        </Dialog>
      </div>
      <Card>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div className="w-full max-w-sm">
            <SearchBox label="Search the library" placeholder="Title, author, key or DOI" />
          </div>
          {/* The checkboxes in the list belong to this form (form="export-form") */}
          <LibrarySelectionBar
            tenantSlug={ctx.tenant.slug}
            groupId={group.id}
            exportUrl={exportUrl}
            totalCount={refs.length}
            canManage={canManage}
          />
        </div>
        <ReferenceList
          refs={refs}
          selectForm="export-form"
          empty={q ? `Nothing matches "${q}".` : "No references yet. Add one by hand, by DOI, or import a .bib file."}
          actions={(r) => {
            const full = refs.find((x) => x.id === r.id)!;
            const canEdit = canManage || full.addedById === ctx.user.id;
            return (
              <>
                <CopyKeyButton citationKey={r.citationKey} />
                {canEdit && (
                  <>
                    <Dialog trigger="Edit" title={`Edit ${r.citationKey}`} variant="secondary" triggerClassName="px-1.5 py-0.5 text-xs">
                      <ReferenceForm tenantSlug={ctx.tenant.slug} groupId={group.id} reference={full} />
                    </Dialog>
                    <ActionForm action={deleteReference}>
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="referenceId" value={r.id} />
                      <ConfirmButton
                        variant="ghost"
                        className="px-1.5 py-0.5 text-xs text-rose-600 hover:bg-rose-50"
                        message={`Delete "${r.citationKey}"? It's also removed from projects, papers, and linked systematic review studies.`}
                      >
                        Delete
                      </ConfirmButton>
                    </ActionForm>
                  </>
                )}
              </>
            );
          }}
        />
      </Card>
    </>
  );
}
