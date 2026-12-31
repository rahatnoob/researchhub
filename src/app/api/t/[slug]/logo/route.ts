// =============================================================
// GET /api/t/[slug]/logo — the workspace's uploaded logo.
// Public (login/join/header may show it). Only PNG, JPEG or WebP is
// ever stored, served with nosniff + sandbox CSP + immutable cache.
// =============================================================

import { getTenantBySlug } from "@/lib/tenant-core";
import { readFile } from "@/lib/storage";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export async function GET(_req: Request, routeCtx: RouteContext<"/api/t/[slug]/logo">) {
  const { slug } = await routeCtx.params;
  const tenant = await getTenantBySlug(slug);
  const file = tenant?.logoKey ? await readFile(tenant.logoKey) : null;
  if (!file || !tenant?.logoType || !IMAGE_TYPES.includes(tenant.logoType)) {
    return new Response("No logo", { status: 404, headers: { "X-Content-Type-Options": "nosniff" } });
  }
  return new Response(file.stream, {
    headers: {
      "Content-Type": tenant.logoType,
      "Content-Length": String(file.size),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
