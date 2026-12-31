import { DAV_NAME, MAX_UPLOAD, davListing, davPath, type DavEntry } from "./protocol";

type Env = { RESEARCHHUB_ORIGIN: string; WEBDAV_INTERNAL_SECRET: string };

const allow = "OPTIONS, PROPFIND, MKCOL, HEAD, GET, PUT, DELETE";
const reply = (status: number, headers: HeadersInit = {}) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", ...headers } });

function davPassword(value: string | null) {
  if (!value?.startsWith("Basic ")) return null;
  try {
    const [username, password, extra] = atob(value.slice(6)).split(":");
    return username === "researchhub" && /^rh_[\w-]{43}$/.test(password) && extra === undefined ? password : null;
  } catch {
    return null;
  }
}

export async function handleDav(request: Request, env: Env) {
  const path = davPath(new URL(request.url).pathname);
  if (!path) return reply(404);
  const unauthorized = () => reply(401, { "WWW-Authenticate": 'Basic realm="ResearchHub WebDAV"' });
  const password = davPassword(request.headers.get("Authorization"));
  if (!password) return unauthorized();

  const control = (operation: string, details: Record<string, unknown> = {}) =>
    fetch(new URL("/api/drive/dav", env.RESEARCHHUB_ORIGIN), {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + env.WEBDAV_INTERNAL_SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({ operation, password, name: path.name, ...details }),
    });
  const error = (response: Response) => response.status === 401 ? unauthorized() : reply(response.status);
  const method = request.method;
  if (method === "OPTIONS" || method === "MKCOL" || (!path.name && method === "HEAD")) {
    const result = await control("check");
    if (!result.ok) return error(result);
    return reply(method === "MKCOL" ? 405 : 200, { DAV: "1", Allow: allow });
  }

  if (method === "PROPFIND") {
    const depth = request.headers.get("Depth");
    if (depth !== "0" && depth !== "1") return reply(403);
    const includeFiles = path.href === "/dav/zotero/" && depth === "1";
    const result = await control(path.name ? "stat" : includeFiles ? "list" : "check");
    if (!result.ok) return error(result);
    const entries = (await result.json() as { entries?: DavEntry[] }).entries ?? [];
    const files = entries.filter((entry) => DAV_NAME.test(entry.name) && (!path.name || entry.name === path.name));
    if (path.name && !files.length) return reply(404);
    const xml = davListing(path.href, files, !path.name, path.href === "/dav/" && depth === "1");
    return new Response(xml, {
      status: 207, headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-store", DAV: "1" },
    });
  }

  if (!path.name) return reply(405, { Allow: allow });
  if (method === "DELETE") return error(await control("delete"));
  if (method === "PUT") {
    const length = request.headers.get("Content-Length");
    if (!length || !request.body) return reply(411);
    const size = Number(length);
    if (!Number.isSafeInteger(size) || size <= 0) return reply(400);
    if (size > MAX_UPLOAD) return reply(413);
    const prepared = await control("prepare", { size });
    if (!prepared.ok) return error(prepared);
    const { upload, ...commit } = await prepared.json() as {
      upload: string; fileId: string; previous: string | null; receipt: string;
    };
    const destination = new URL(upload);
    if (destination.origin !== "https://www.googleapis.com" || !destination.pathname.startsWith("/upload/drive/")) return reply(502);
    // Workers sets Content-Length on streams of known length.
    const FixedLengthStream = (globalThis as unknown as {
      FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;
    }).FixedLengthStream;
    const stream = new FixedLengthStream(size);
    const forwarding = request.body.pipeTo(stream.writable).catch(() => null);
    const uploaded = await fetch(destination, {
      method: "PUT", body: stream.readable, redirect: "manual",
      headers: { "Content-Range": `bytes 0-${size - 1}/${size}` },
    });
    if (!uploaded.ok) return reply(uploaded.status === 403 ? 507 : 502);
    await forwarding;
    return error(await control("commit", { size, ...commit }));
  }

  if (method === "GET" || method === "HEAD") {
    const result = await control("read");
    if (!result.ok) return error(result);
    const { entry, token } = await result.json() as { entry: DavEntry; token: string };
    const headers = new Headers({
      "Cache-Control": "no-store",
      ETag: '"' + entry.fileId + '"',
      "Last-Modified": new Date(entry.updatedAt).toUTCString(),
    });
    if (method === "HEAD") {
      headers.set("Content-Length", String(entry.size));
      return new Response(null, { headers });
    }
    const upstream = await fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(entry.fileId) + "?alt=media", {
      headers: { Authorization: "Bearer " + token }, redirect: "error",
    });
    if (!upstream.ok) return reply(upstream.status === 404 ? 404 : 502);
    headers.set("Content-Type", "application/octet-stream");
    return new Response(upstream.body, { headers });
  }
  return reply(405, { Allow: allow });
}

const worker = {
  async fetch(request: Request, env: Env) {
    try {
      return await handleDav(request, env);
    } catch {
      return reply(502);
    }
  },
};

export default worker;
