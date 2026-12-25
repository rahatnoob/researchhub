// =============================================================
// GET /api/auth/clear-session
// Throws away a session cookie that points to a user who no longer
// exists (e.g. after `npm run db:setup` wiped the database), then
// sends the browser to /login.
//
// Why a route handler? Pages (Server Components) can READ cookies
// but not DELETE them. Route handlers can do both.
// This path is under /api, which the proxy skips, so it can't loop.
// =============================================================

import { redirect } from "next/navigation";
import { deleteSession } from "@/lib/session";

export async function GET() {
  await deleteSession();
  redirect("/login");
}
