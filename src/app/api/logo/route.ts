// =============================================================
// GET /api/logo — the lab logo uploaded on /admin/settings.
// Public (the login page shows it). Only PNG, JPEG or WebP is ever
// stored (never SVG, which can contain scripts), and it's served with
// its checked type, nosniff and a sandbox CSP, so it can only ever be
// an image. The ?v=… in the URL changes with each new logo, so it can
// be cached for a long time.
// =============================================================

import { getSettings } from "@/lib/settings";
import { readFile } from "@/lib/storage";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export async function GET() {
  const settings = await getSettings();
  const file = settings.logoKey ? await readFile(settings.logoKey) : null;
  if (!file || !settings.logoType || !IMAGE_TYPES.includes(settings.logoType)) {
    return new Response("No logo", { status: 404, headers: { "X-Content-Type-Options": "nosniff" } });
  }
  return new Response(file.stream, {
    headers: {
      "Content-Type": settings.logoType,
      "Content-Length": String(file.size),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
