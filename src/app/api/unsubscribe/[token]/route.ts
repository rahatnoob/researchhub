// POST /api/unsubscribe/<token> — "one-click" unsubscribe used by mail apps
// (the List-Unsubscribe-Post header, RFC 8058). The signed token decides
// whose emails and which type; no login needed.
import { applyUnsubscribe } from "@/lib/unsubscribe-apply";

export async function POST(_req: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await params;
  const type = await applyUnsubscribe(token.slice(0, 400));
  return type ? new Response(null, { status: 204 }) : Response.json({ error: "Invalid link" }, { status: 404 });
}
