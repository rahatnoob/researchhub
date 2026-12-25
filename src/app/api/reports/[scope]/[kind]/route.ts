// =============================================================
// GET /api/reports/<groupId|all>/<tasks|submissions|members> — CSV
// A group's files: its supervisor or an admin. "all": admins only.
// Cells are protected against formula injection (src/lib/csv.ts).
// =============================================================

import { getCurrentUser, gateError } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { canManageGroup, getGroup } from "@/lib/groups";
import { memberRowsForCsv, submissionRowsForCsv, taskRowsForCsv } from "@/lib/reports";
import { logSecurityEvent } from "@/lib/security-log";

const KINDS = ["tasks", "submissions", "members"] as const;

export async function GET(_req: Request, ctx: RouteContext<"/api/reports/[scope]/[kind]">) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Log in first" }, { status: 401 });
  const blocked = gateError(user);
  if (blocked) return Response.json({ error: blocked }, { status: 403 });

  const { scope, kind } = await ctx.params;
  if (!(KINDS as readonly string[]).includes(kind)) return Response.json({ error: "Not found" }, { status: 404 });

  let groupIds: string[] | null;
  let name: string;
  if (scope === "all") {
    if (user.role !== "admin") return refuse(user);
    groupIds = null;
    name = "department";
  } else {
    const group = await getGroup(scope.slice(0, 100));
    if (!group) return Response.json({ error: "Not found" }, { status: 404 });
    if (!canManageGroup(user, group)) return refuse(user);
    groupIds = [group.id];
    name = group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group";
  }

  let csv: string;
  if (kind === "tasks") {
    const rows = await taskRowsForCsv(groupIds);
    csv = toCsv(
      ["Group", "Project", "Task", "Status", "Priority", "Assignee", "Start date", "Due date", "Completed"],
      rows.map((r) => [r.group, r.project, r.task, r.status, r.priority, r.assignee, r.startDate, r.dueDate, r.completedAt]),
    );
  } else if (kind === "submissions") {
    const rows = await submissionRowsForCsv(groupIds);
    csv = toCsv(["Group", "Title", "Status", "Venue", "DOI", "Submitted", "Created"], rows.map((r) => [r.group, r.title, r.status, r.venue, r.doi, r.submittedAt, r.createdAt]));
  } else {
    const rows = await memberRowsForCsv(groupIds);
    csv = toCsv(["Group", "Name", "Email", "Designation", "Group role", "Joined"], rows.map((r) => [r.group, r.name, r.email, r.designation, r.groupRole, r.joinedAt]));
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

async function refuse(user: { id: string; email: string }) {
  await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "report CSV" });
  return Response.json({ error: "Forbidden" }, { status: 403 });
}
