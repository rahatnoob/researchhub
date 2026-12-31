// =============================================================
// GET /api/t/[slug]/reports/<groupId|all>/<tasks|submissions|members>
// Tenant-scoped CSV export. Cells are protected against formula injection.
// =============================================================

import { toCsv } from "@/lib/csv";
import { canManageTenantGroupWithOverrides, getTenantGroup } from "@/lib/groups";
import { tenantMemberRowsForCsv, tenantSubmissionRowsForCsv, tenantTaskRowsForCsv } from "@/lib/reports";
import { logSecurityEvent } from "@/lib/security-log";
import { getTenantApiAccess, hasTenantPermission } from "@/lib/tenant";

const KINDS = ["tasks", "submissions", "members"] as const;

export async function GET(
  _req: Request,
  routeCtx: RouteContext<"/api/t/[slug]/reports/[scope]/[kind]">,
) {
  const { slug, scope, kind } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) return apiAccess.response;
  const { ctx } = apiAccess;

  if (!(KINDS as readonly string[]).includes(kind)) return Response.json({ error: "Not found" }, { status: 404 });

  let groupIds: string[] | null;
  let name: string;
  if (scope === "all") {
    if (!hasTenantPermission(ctx, "view_reports")) return refuse(ctx.tenant.id, ctx.user);
    groupIds = null;
    name = ctx.tenant.slug;
  } else {
    const group = await getTenantGroup(ctx.tenant.id, scope.slice(0, 100));
    if (!group) return Response.json({ error: "Not found" }, { status: 404 });
    if (!(await canManageTenantGroupWithOverrides(ctx, group))) return refuse(ctx.tenant.id, ctx.user);
    groupIds = [group.id];
    name = group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group";
  }

  let csv: string;
  if (kind === "tasks") {
    const rows = await tenantTaskRowsForCsv(ctx.tenant.id, groupIds);
    csv = toCsv(
      ["Group", "Project", "Task", "Status", "Priority", "Assignee", "Start date", "Due date", "Completed"],
      rows.map((r) => [r.group, r.project, r.task, r.status, r.priority, r.assignee, r.startDate, r.dueDate, r.completedAt]),
    );
  } else if (kind === "submissions") {
    const rows = await tenantSubmissionRowsForCsv(ctx.tenant.id, groupIds);
    csv = toCsv(
      ["Group", "Title", "Status", "Venue", "DOI", "Submitted", "Created"],
      rows.map((r) => [r.group, r.title, r.status, r.venue, r.doi, r.submittedAt, r.createdAt]),
    );
  } else {
    const rows = await tenantMemberRowsForCsv(ctx.tenant.id, groupIds);
    csv = toCsv(
      ["Group", "Name", "Email", "Designation", "Group role", "Joined"],
      rows.map((r) => [r.group, r.name, r.email, r.designation, r.groupRole, r.joinedAt]),
    );
  }
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-${kind}.csv"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function refuse(tenantId: string, user: { id: string; email: string }) {
  await logSecurityEvent({ tenantId, type: "permission_denied", userId: user.id, email: user.email, detail: "report CSV" });
  return Response.json({ error: "Forbidden" }, { status: 403 });
}
