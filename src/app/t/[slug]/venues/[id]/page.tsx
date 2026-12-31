import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { submissions, venues } from "@/db/schema";
import { viewableTenantGroupIds } from "@/lib/projects";
import { hasTenantPermission, requireTenantAccess } from "@/lib/tenant";
import { Card, PageHeader, SubmissionStatusBadge, formatDate, secondaryLinkClass } from "@/components/ui";

export const metadata = { title: "Venue details" };

export default async function VenueDetailPage({ params }: PageProps<"/t/[slug]/venues/[id]">) {
  const { slug, id } = await params;
  const ctx = await requireTenantAccess(slug);

  const [venue] = await db
    .select()
    .from(venues)
    .where(and(eq(venues.id, id), eq(venues.tenantId, ctx.tenant.id)));
  if (!venue) notFound();

  const groupIds = await viewableTenantGroupIds(ctx);
  const linkedSubmissions =
    groupIds.length > 0
      ? await db
          .select({
            id: submissions.id,
            title: submissions.title,
            status: submissions.status,
            updatedAt: submissions.updatedAt,
          })
          .from(submissions)
          .where(
            and(
              eq(submissions.tenantId, ctx.tenant.id),
              eq(submissions.venueId, venue.id),
              inArray(submissions.groupId, groupIds),
            ),
          )
          .orderBy(desc(submissions.updatedAt))
      : [];

  const canManage = hasTenantPermission(ctx, "manage_venues");
  const safeWebsite =
    venue.url && /^https?:\/\//i.test(venue.url) ? venue.url : null;

  return (
    <>
      <PageHeader
        title={venue.name}
        description={[venue.type.replace(/_/g, " "), venue.quartile, venue.publisher].filter(Boolean).join(" · ")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href={`${ctx.basePath}/venues`} className={secondaryLinkClass}>
              ← All venues
            </Link>
            {canManage && (
              <Link href={`${ctx.basePath}/venues/${venue.id}/edit`} className={secondaryLinkClass}>
                Edit venue
              </Link>
            )}
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-4 lg:col-span-2">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-medium text-slate-500">Type</dt>
              <dd className="mt-0.5 capitalize text-slate-900">{venue.type.replace(/_/g, " ")}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Quartile</dt>
              <dd className="mt-0.5 text-slate-900">{venue.quartile ?? "—"}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Publisher</dt>
              <dd className="mt-0.5 text-slate-900">{venue.publisher ?? "—"}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Submission deadline</dt>
              <dd className="mt-0.5 text-slate-900">{venue.deadline ? formatDate(venue.deadline) : "Rolling / not set"}</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Accepts systematic reviews</dt>
              <dd className="mt-0.5 capitalize text-slate-900">
                {venue.acceptsSystematicReviews
                  ? venue.acceptsSystematicReviews.replace(/_/g, " ")
                  : "Not recorded"}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-500">Website</dt>
              <dd className="mt-0.5">
                {safeWebsite ? (
                  <a
                    href={safeWebsite}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-all text-indigo-600 hover:underline"
                  >
                    {safeWebsite}
                  </a>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            {venue.indexingNote && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Indexing note</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-slate-900">{venue.indexingNote}</dd>
              </div>
            )}
            {venue.openAccessFeeNote && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Open-access / APC fee note</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-slate-900">{venue.openAccessFeeNote}</dd>
              </div>
            )}
            {venue.methodExpectations && (
              <div className="sm:col-span-2">
                <dt className="font-medium text-slate-500">Method / review expectations</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-slate-900">{venue.methodExpectations}</dd>
              </div>
            )}
          </dl>
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold text-slate-900">
            Linked submissions ({linkedSubmissions.length})
          </h2>
          {linkedSubmissions.length === 0 ? (
            <p className="text-sm text-slate-500">No visible submissions target this venue yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {linkedSubmissions.map((s) => (
                <li key={s.id} className="space-y-1 py-2.5">
                  <Link
                    href={`${ctx.basePath}/submissions/${s.id}`}
                    className="block font-medium text-indigo-600 hover:underline"
                  >
                    {s.title}
                  </Link>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <SubmissionStatusBadge status={s.status} />
                    <span>updated {formatDate(s.updatedAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
