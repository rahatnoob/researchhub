import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { reviewWorkspaceState as state } from "@/db/schema";
import { getTenantApiAccess } from "@/lib/tenant";
import { getTenantReviewAccess } from "@/lib/reviews";
import { workspaceUpdate } from "@/lib/review-workspace";

export async function POST(request: Request, props: RouteContext<"/api/t/[slug]/reviews/[id]/workspace">) {
  if (
    request.headers.get("content-type") !== "application/json" ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return new Response(null, { status: 403 });
  const { slug, id } = await props.params;
  const auth = await getTenantApiAccess(slug);
  if (!auth.ok) return auth.response;
  const { ctx } = auth;
  const access = await getTenantReviewAccess(ctx, id);
  if (!access?.canView) return new Response(null, { status: 403 });
  const raw = await request.text();
  if (raw.length > 60000) return new Response(null, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = workspaceUpdate.safeParse(body);
  if (!parsed.success) return new Response(null, { status: 400 });
  // A tab can outlive sign-out and a new sign-in in another tab.
  if (request.headers.get("X-Review-Owner") !== ctx.user.id) return new Response(null, { status: 403 });
  const input = parsed.data;
  if (input.kind === "draft" && !access.canContribute) return new Response(null, { status: 403 });
  const userId = ctx.user.id;
  const tenantId = ctx.tenant.id;
  const reviewId = input.kind === "preferences" ? null : id;
  const key = input.kind === "draft" ? "draft:" + input.key : input.kind;
  const where = and(
    eq(state.tenantId, tenantId),
    eq(state.userId, userId),
    reviewId === null ? isNull(state.reviewId) : eq(state.reviewId, reviewId),
    eq(state.key, key),
  );
  const revision = crypto.randomUUID();
  const result = await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(state).where(where);
    if (input.kind === "draft" && (existing?.revision ?? null) !== input.revision) return false;
    if (input.value === null) {
      await tx.delete(state).where(where);
      return true;
    }
    const value = JSON.stringify(
      input.kind === "preferences" && existing ? { ...JSON.parse(existing.value), ...input.value } : input.value,
    );
    const update = { value, revision, updatedAt: new Date() };
    if (existing) await tx.update(state).set(update).where(where);
    else await tx.insert(state).values({ tenantId, userId, reviewId, key, ...update });
    return true;
  });
  return result ? Response.json({ revision }) : new Response(null, { status: 409 });
}
