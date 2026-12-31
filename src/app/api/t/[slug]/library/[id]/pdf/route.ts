import { readerAccess } from "@/lib/paper-reader";
import { getTenantApiAccess } from "@/lib/tenant";
import { tenantStudyPdfPrefix } from "@/lib/uploads";
import { readFile } from "@/lib/storage";
import { viewZoteroPdf } from "@/lib/zotero-pdf";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(req: Request, props: RouteContext<"/api/t/[slug]/library/[id]/pdf">) {
  const { slug, id } = await props.params;
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return access.response;
  const { ctx } = access;
  const limit = await rateLimit("reviewExport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);
  const query = new URL(req.url).searchParams;
  const source = await readerAccess(ctx, id, query.get("study") ?? "");
  const pdf = source?.versions.find((v) => v.id === query.get("version"));
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  if (pdf?.file) return viewZoteroPdf(pdf.file, req);
  if (!source?.study || !pdf?.path?.startsWith(tenantStudyPdfPrefix(ctx.tenant.id, source.study.reviewId)))
    return missing();
  const file = await readFile(pdf.path);
  if (!file) return missing();
  return new Response(file.stream, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(file.size),
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
