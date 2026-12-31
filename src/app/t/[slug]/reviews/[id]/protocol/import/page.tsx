import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects, reviewProtocolImports, users } from "@/db/schema";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ReviewHeader } from "../../review-header";
import { ProtocolImportStart, ProtocolImportVerifier } from "./import-workbench";

export const metadata = { title: "Import & verify protocol" };

export default async function ProtocolImportPage(props: PageProps<"/t/[slug]/reviews/[id]/protocol/import">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const isLocked = !!review.protocolLockedAt;
  const canEdit = isLocked ? canManage : canContribute;
  const sp = await props.searchParams;
  const initialMethod = textParam(sp.method) === "structured" ? "structured" : "upload";

  const [sessions, [linkedProject], [approver], [locker]] = await Promise.all([
    db
      .select()
      .from(reviewProtocolImports)
      .where(and(eq(reviewProtocolImports.tenantId, ctx.tenant.id), eq(reviewProtocolImports.reviewId, review.id)))
      .orderBy(desc(reviewProtocolImports.updatedAt)),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
  ]);

  const activeSession = sessions.find((s) => s.status !== "applied") ?? null;

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="protocol"
      />
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <Link href={`${ctx.basePath}/reviews/${review.id}/protocol`} className="font-medium text-indigo-700 hover:underline">
            ← Back to protocol builder
          </Link>
        </div>

        {activeSession ? (
          <ProtocolImportVerifier
            session={activeSession}
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            basePath={ctx.basePath}
            isLocked={isLocked}
            canEdit={canEdit}
          />
        ) : canEdit ? (
          <ProtocolImportStart
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            basePath={ctx.basePath}
            initialMethod={initialMethod}
          />
        ) : (
          <p className="text-sm text-slate-600">
            {isLocked
              ? "Protocol is locked — only review managers can import protocol amendments."
              : "You have read-only access to this review."}
          </p>
        )}

        {sessions.filter((s) => s.status === "applied").length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-surface p-4 text-xs">
            <h3 className="font-semibold text-slate-900">Applied imports</h3>
            <ul className="mt-2 divide-y divide-slate-100">
              {sessions
                .filter((s) => s.status === "applied")
                .map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-slate-700">{s.fileName || "Protocol import"}</span>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
                      Applied
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}
