import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { zoteroConnections as links } from "@/db/schema";
import { decrypt, encrypt, parseKey } from "./crypto";
import type { TenantContext } from "./tenant-core";

export function connectionScope(ctx: TenantContext) {
  return and(eq(links.tenantId, ctx.tenant.id), eq(links.owner, ctx.user.id));
}
export function connection(ctx: TenantContext) {
  return db.query.zoteroConnections.findFirst({ where: connectionScope(ctx) });
}
export function tokenKey() {
  return parseKey(process.env.ZOTERO_TOKEN_KEY ?? "", "ZOTERO_TOKEN_KEY");
}
export function available() {
  try {
    tokenKey();
    return true;
  } catch {
    return false;
  }
}
export function credential(row: typeof links.$inferSelect) {
  const data = JSON.parse(decrypt(Buffer.from(row.sealed, "base64"), tokenKey()).toString());
  if (
    data.owner !== row.owner ||
    data.tenantId !== row.tenantId ||
    data.account !== row.account ||
    typeof data.token !== "string"
  )
    throw Error("Invalid connection");
  return data.token as string;
}
type Rights = { library?: boolean; notes?: boolean; write?: boolean };
type Identity = { userID: number; username: string; access: { user?: Rights; groups?: Record<string, Rights> } };
export async function zoteroRead<T>(token: string, path: string, signal: AbortSignal) {
  if (
    !/^(keys\/current|(?:users|groups)\/[1-9]\d{0,14}\/(groups|collections|(?:collections\/[A-Z0-9]{8}\/)?items\/top)(?:\?.*)?)$/.test(
      path,
    )
  )
    throw Error("Invalid request");
  const response = await fetch("https://api.zotero.org/" + path, {
    headers: { "Zotero-API-Version": "3", "Zotero-API-Key": token },
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok) throw Error(String(response.status));
  return (await response.json()) as T;
}
export async function identity(token: string, signal: AbortSignal, expected?: string) {
  const info = await zoteroRead<Identity>(token, "keys/current", signal);
  if (
    !/^[1-9]\d{0,14}$/.test(String(info.userID)) ||
    !info.username ||
    !info.access ||
    (expected && String(info.userID) !== expected)
  )
    throw Error("Invalid account");
  return { account: String(info.userID), username: info.username, access: info.access };
}
export function rights(info: Awaited<ReturnType<typeof identity>>, library: string) {
  const groups = info.access.groups;
  const [type, id] = library.split("/");
  const grant = type === "users" ? (id === info.account ? info.access.user : undefined) : (groups?.[id] ?? groups?.all);
  return {
    read: !!grant?.library,
    notes: !!grant?.library && (type === "groups" || !!grant.notes),
    write: !!grant?.library && !!grant.write,
  };
}
export async function saveConnection(ctx: TenantContext, token: string, expected?: string) {
  const info = await identity(token, AbortSignal.timeout(10000), expected);
  if (!info.access.user?.library && !Object.values(info.access.groups ?? {}).some((g) => g.library))
    throw Error("No library access");
  const scope = { owner: ctx.user.id, tenantId: ctx.tenant.id, account: info.account };
  const sealed = encrypt(JSON.stringify({ ...scope, token }), tokenKey()).toString("base64");
  const changes = { sealed, username: info.username, createdAt: new Date() };
  const result = await db
    .insert(links)
    .values({ ...scope, ...changes })
    .onConflictDoUpdate({
      target: [links.tenantId, links.owner],
      set: changes,
      setWhere: eq(links.account, scope.account),
    })
    .returning({ id: links.account });
  if (!result.length) throw Error("Disconnect first");
}
