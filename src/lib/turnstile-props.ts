// What the <Turnstile> widget needs, read on the server and passed to the
// client form (the site key is public; the secret never leaves the server).
import "server-only";
import { turnstileMode } from "./config";

export function turnstileProps() {
  return { mode: turnstileMode(), siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY };
}
