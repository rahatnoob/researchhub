import { notFound } from "next/navigation";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { reviewGaps, reviewStudies } from "@/db/schema";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { getTenantGroupsWithPermission } from "@/lib/rbac";
import { toTenantScope } from "@/lib/tenant-core";
import { requireTenantAccess } from "@/lib/tenant";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { ConfirmButton } from "@/components/confirm-button";
import { Card, FilterLinks } from "@/components/ui";
import { DisabledModuleCard } from "../disabled-module-card";
import { ReviewHeader } from "../review-header";
import { sections, readSection } from "./sections";
import { EditForm } from "./edit-form";
import { manageReview } from "./actions";

const control = "mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900";
export default async function ManagePage(props: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access?.canView) notFound();
  const { review, group, canManage, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  if (!features.recordManager) {
    return (
      <>
        <ReviewHeader
          basePath={ctx.basePath}
          review={review}
          group={group}
          linkedProject={null}
          approverName={null}
          lockerName={null}
          activeTab="manage"
        />
        <DisabledModuleCard
          tenantSlug={ctx.tenant.slug}
          basePath={ctx.basePath}
          reviewId={review.id}
          featureKey="recordManager"
          canManage={canManage}
        />
      </>
    );
  }
  const url = ctx.basePath + "/reviews/" + review.id + "/manage";
  const query = await props.searchParams;
  const section = sections.find((s) => s.key === query.section) ?? sections[0];
  const [records, groups, studies, gaps] = await Promise.all([
    readSection(db, section, review.id, ctx.tenant.id),
    canManage ? getTenantGroupsWithPermission(toTenantScope(ctx), "manage_reviews") : [],
    section.key === "links"
      ? db
          .select({ id: reviewStudies.id, code: reviewStudies.paperCode })
          .from(reviewStudies)
          .where(eq(reviewStudies.reviewId, review.id))
      : [],
    section.key === "links"
      ? db.select({ id: reviewGaps.id, title: reviewGaps.title }).from(reviewGaps).where(eq(reviewGaps.reviewId, review.id))
      : [],
  ]);
  const targets = groups.filter((g) => g.id !== group.id);
  const locked = section.protocol && review.protocolLockedAt;
  const editable = canContribute && (!locked || canManage);
  const ids = (
    <>
      <input type="hidden" name="tenantSlug" value={slug} />
      <input type="hidden" name="reviewId" value={review.id} />
    </>
  );
  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={null}
        approverName={null}
        lockerName={null}
        activeTab="manage"
      />
      <Card className="space-y-4">
        <h2 className="font-semibold">Edit and reorder records</h2>
        <FilterLinks
          label="Record type"
          items={sections.map((s) => ({ label: s.label, active: section === s, href: url + "?section=" + s.key }))}
        />
        <p className="text-sm text-slate-600">
          {section.label} · {records.length} records.{" "}
          {locked
            ? "Locked protocol. A manager must explain each amendment."
            : editable
              ? "Choose a position to change the order without breaking links."
              : "Read-only access."}
        </p>
        {section.key === "searches" && (
          <Link className="text-sm text-indigo-700 underline" href={ctx.basePath + "/reviews/" + review.id + "/searches"}>
            Edit or repeat a search
          </Link>
        )}
        {!records.length && <p className="text-sm">Add records in the review section first.</p>}
        <div className="divide-y divide-slate-200">
          {records.map((row, index) => {
            const values: Record<string, unknown> = row;
            const label =
              "gapId" in row
                ? [
                    gaps.find((g) => g.id === row.gapId)?.title,
                    studies.find((s) => s.id === row.studyId)?.code,
                    row.stance,
                  ].join(" · ")
                : [
                    values.code,
                    values.question ??
                      values.description ??
                      values.title ??
                      values.label ??
                      values.name ??
                      values.databaseName,
                  ]
                    .filter(Boolean)
                    .join(" · ");
            return (
              <details key={row.id} className="py-3">
                <summary className="cursor-pointer break-words text-sm font-medium text-indigo-700">
                  {index + 1}. {label}
                </summary>
                <EditForm name={`record:${section.key}:${row.id}`} key={JSON.stringify(row) + index}>
                  {ids}
                  <input type="hidden" name="recordId" value={row.id} />
                  <input type="hidden" name="section" value={section.key} />
                  <fieldset disabled={!editable} className="grid gap-3 text-sm sm:grid-cols-2">
                    {section.fields.map((f) => (
                      <label key={f.key}>
                        {f.label}
                        {f.options ? (
                          <select
                            className={control}
                            name={f.key}
                            defaultValue={String(values[f.key] ?? "")}
                            required={f.required}
                          >
                            {!f.required && <option value="">Unspecified</option>}
                            {f.options.map((o) => (
                              <option value={o} key={o}>
                                {o.replaceAll("_", " ")}
                              </option>
                            ))}
                          </select>
                        ) : f.year || Number(f.max) <= 200 ? (
                          <input
                            className={control}
                            name={f.key}
                            maxLength={f.year ? 4 : f.max}
                            defaultValue={String(values[f.key] ?? "")}
                            required={f.required}
                          />
                        ) : (
                          <textarea
                            className={control}
                            rows={2}
                            name={f.key}
                            maxLength={f.max ?? 2000}
                            required={f.required}
                            defaultValue={String(values[f.key] ?? "")}
                          />
                        )}
                      </label>
                    ))}
                    <label>
                      Position
                      <input
                        className={control}
                        type="number"
                        name="position"
                        min={1}
                        max={records.length}
                        required
                        defaultValue={index + 1}
                      />
                    </label>
                    {locked && editable && (
                      <label>
                        Amendment rationale
                        <input name="rationale" className={control} required maxLength={500} />
                      </label>
                    )}
                    {editable && (
                      <div className="sm:col-span-2">
                        <SubmitButton pendingText="Saving…">Save changes</SubmitButton>
                      </div>
                    )}
                  </fieldset>
                </EditForm>
              </details>
            );
          })}
        </div>
      </Card>
      {canManage && (
        <Card className="mt-5 space-y-3">
          <h2 className="font-semibold">Review management</h2>
          <p className="text-sm text-slate-600">
            Duplicate the protocol to start a draft with the same questions and criteria. Studies, approvals and registration
            stay with the original. Archiving hides a review from the active list.
          </p>
          <div className="flex flex-wrap gap-3">
            <ActionForm action={manageReview}>
              {ids}
              <input type="hidden" name="operation" value="clone" />
              <SubmitButton variant="secondary">Duplicate protocol</SubmitButton>
            </ActionForm>
            <ActionForm action={manageReview}>
              {ids}
              <input type="hidden" name="operation" value={review.archivedAt ? "restore" : "archive"} />
              <SubmitButton variant="secondary">{review.archivedAt ? "Restore review" : "Archive review"}</SubmitButton>
            </ActionForm>
          </div>
          {targets.length > 0 && (
            <ActionForm action={manageReview} className="flex flex-wrap items-end gap-3">
              {ids}
              <input type="hidden" name="operation" value="move" />
              <label className="text-sm">
                Destination group
                <select name="groupId" required defaultValue="" className={control}>
                  <option value="">Choose group</option>
                  {targets.map((g) => (
                    <option value={g.id} key={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <ConfirmButton message="Move this review and its discussions? Members of the destination group will gain access and former members may lose access.">
                Move review
              </ConfirmButton>
            </ActionForm>
          )}
        </Card>
      )}
    </>
  );
}
