import "server-only";
import OAuth from "oauth-1.0a";
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { absoluteUrl } from "./config";
import { randomToken, encrypt, decrypt } from "./crypto";
import { available, tokenKey } from "./zotero-connection";
const path = "/api/zotero/callback";
const name = "rh_zotero_exchange";
export function oauthReady() {
  return !!(available() && process.env.ZOTERO_CLIENT_KEY && process.env.ZOTERO_CLIENT_SECRET && absoluteUrl(path));
}
async function exchange(step: "request" | "access", data: Record<string, string>, token?: OAuth.Token) {
  if (!oauthReady()) throw Error("Missing client");
  const client = new OAuth({
    consumer: { key: process.env.ZOTERO_CLIENT_KEY!, secret: process.env.ZOTERO_CLIENT_SECRET! },
    signature_method: "HMAC-SHA1",
    hash_function: (base, key) => createHmac("sha1", key).update(base).digest("base64"),
  });
  client.getNonce = randomToken;
  const url = "https://www.zotero.org/oauth/" + step;
  const auth = client.authorize({ url, method: "POST", data }, token);
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: client.toHeader({ ...auth, ...data }).Authorization },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw Error("Authorization failed");
  const params = new URLSearchParams(await res.text());
  const secret = params.get("oauth_token_secret"),
    key = params.get("oauth_token");
  if (!key || !secret) throw Error("Invalid exchange");
  return { key, secret, account: params.get("userID") };
}
export async function startOAuth(slug: string, owner: string, sessionVersion: number) {
  const callback = absoluteUrl(path)!;
  const token = await exchange("request", { oauth_callback: callback });
  const state = encrypt(
    JSON.stringify({ token, slug, owner, sessionVersion, expires: Date.now() + 600000 }),
    tokenKey(),
  );
  (await cookies()).set(name, state.toString("base64url"), {
    path,
    httpOnly: true,
    secure: callback.startsWith("https:"),
    sameSite: "lax",
    maxAge: 600,
  });
  const url = new URL("https://www.zotero.org/oauth/authorize");
  url.search = new URLSearchParams({
    oauth_token: token.key,
    name: "ResearchHub",
    library_access: "1",
    notes_access: "1",
    write_access: "0",
    all_groups: "none",
  }).toString();
  return url.href;
}
export async function consumeOAuth(params: URLSearchParams, owner: string, sessionVersion: number) {
  const jar = await cookies();
  const value = jar.get(name)?.value;
  jar.set(name, "", { path, maxAge: 0 });
  if (!value) throw Error("Expired");
  const state = JSON.parse(decrypt(Buffer.from(value, "base64url"), tokenKey()).toString());
  const verifier = params.get("oauth_verifier");
  if (
    state.owner !== owner ||
    state.sessionVersion !== sessionVersion ||
    state.expires < Date.now() ||
    !verifier ||
    params.get("oauth_token") !== state.token.key
  )
    throw Error("Invalid request");
  const grant = await exchange("access", { oauth_verifier: verifier }, state.token);
  if (!grant.account) throw Error("Missing account");
  return { slug: String(state.slug), token: grant.secret, account: grant.account };
}
