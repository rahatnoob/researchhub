// =============================================================
// SHARED SLR SERVER-ACTION ACCESS GUARD
// Centralizes tenant + group + Discord-style RBAC checks across
// all 7 systematic review action modules so read-only viewers
// (canView without canContribute) can never mutate review data.
// =============================================================

import "server-only";
import { notFound } from "next/navigation";
import { getTenantReviewAccess } from "./reviews";
import { denyAccess } from "./security-log";
import { requireTenantAccess } from "./tenant";

export async function requireReviewAccess(
  slugOrFormData: FormData | string,
  opts?: {
    reviewId?: string;
    requireManager?: boolean;
    actionLabel?: string;
  },
) {
  const slug =
    typeof slugOrFormData === "string" ? slugOrFormData : String(slugOrFormData.get("tenantSlug") ?? "");
  const reviewId =
    opts?.reviewId ??
    (typeof slugOrFormData === "string" ? "" : String(slugOrFormData.get("reviewId") ?? ""));

  const ctx = await requireTenantAccess(slug);
  if (typeof slugOrFormData !== "string" && slugOrFormData.has("workspaceOwner") &&
      slugOrFormData.get("workspaceOwner") !== ctx.user.id) {
    return denyAccess(ctx.user, "submit another researcher's workspace form", ctx.tenant.id);
  }
  const access = await getTenantReviewAccess(ctx, reviewId);
  if (!access) notFound();

  if (!access.canView) {
    return denyAccess(ctx.user, opts?.actionLabel ?? "access review", ctx.tenant.id);
  }
  if (opts?.requireManager) {
    if (!access.canManage) {
      return denyAccess(ctx.user, opts.actionLabel ?? "manage review", ctx.tenant.id);
    }
  } else if (!access.canContribute) {
    return denyAccess(ctx.user, opts?.actionLabel ?? "modify review", ctx.tenant.id);
  }

  return { ctx, access };
}
