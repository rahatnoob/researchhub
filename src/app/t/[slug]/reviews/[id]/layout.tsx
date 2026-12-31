import { and, desc, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { reviewWorkspaceState as state } from "@/db/schema";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { defaults, destination, preferences, type SavedDraft } from "@/lib/review-workspace";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import { Workspace } from "./workspace";

export default async function ReviewLayout({ children, params }: LayoutProps<"/t/[slug]/reviews/[id]">) {
  const { slug, id } = await params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access?.canView) return children;
  const [rows, pipeline] = await Promise.all([
    db
      .select()
      .from(state)
      .where(
        and(
          eq(state.tenantId, ctx.tenant.id),
          eq(state.userId, ctx.user.id),
          or(isNull(state.reviewId), eq(state.reviewId, id)),
        ),
      )
      .orderBy(desc(state.updatedAt)),
    loadReviewPipelineProgress(ctx.tenant.id, id, ctx.user.id),
  ]);
  let settings = defaults;
  let resume = "";
  const drafts: Record<string, SavedDraft> = {};
  for (const row of rows) {
    const value = JSON.parse(row.value);
    if (row.key === "preferences") settings = preferences.parse({ ...defaults, ...value });
    if (row.key === "resume") resume = destination.parse(value);
    if (row.key.startsWith("draft:") && access.canContribute)
      drafts[row.key.slice(6)] = { ...value, revision: row.revision };
  }
  return (
    <Workspace
      key={ctx.user.id + id}
      owner={ctx.user.id}
      root={ctx.basePath + "/reviews/" + id}
      initial={settings}
      initialResume={resume}
      initialDrafts={drafts}
      progress={pipeline?.summary ?? null}
    >
      {children}
    </Workspace>
  );
}
