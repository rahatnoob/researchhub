// =============================================================
// GET /api/mentions?taskId=…&q=ar   (or ?submissionId=…)
// The "@" autocomplete in comment boxes: people who can VIEW that task or
// paper, whose name contains q. Refused (404) if you can't view it yourself,
// so it never reveals who is in a group you aren't part of.
// =============================================================

import { gateError, getCurrentUser } from "@/lib/auth";
import { getCommentTargetAccess, groupViewers } from "@/lib/comments";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Log in first" }, { status: 401 });
  const blocked = gateError(user);
  if (blocked) return Response.json({ error: blocked }, { status: 403 });
  const limit = await rateLimit("mentionLookup", user.id, user.id);
  if (!limit.ok) return tooManyRequests(limit);

  const params = new URL(req.url).searchParams;
  const taskId = params.get("taskId")?.slice(0, 100);
  const submissionId = params.get("submissionId")?.slice(0, 100);
  const target = taskId ? { taskId } : submissionId ? { submissionId } : null;
  const access = target && (await getCommentTargetAccess(user, target));
  if (!access?.canView) return Response.json({ error: "Not found" }, { status: 404 });

  const q = (params.get("q") ?? "").trim().toLowerCase().slice(0, 50);
  const people = (await groupViewers(access.groupId))
    .filter((p) => p.id !== user.id && p.name.toLowerCase().includes(q))
    .slice(0, 8)
    .map((p) => ({ id: p.id, name: p.name }));
  return Response.json({ people }, { headers: { "Cache-Control": "no-store" } });
}
