import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../index";
import { MAX_UPLOAD, davPath } from "../protocol";

const env = { RESEARCHHUB_ORIGIN: "https://researchhub.example", WEBDAV_INTERNAL_SECRET: "test-secret" };
const password = "rh_" + "a".repeat(43);
const authorization = "Basic " + btoa("researchhub:" + password);

test("restricts paths to the private Zotero collection and item names", () => {
  assert.deepEqual(davPath("/dav/zotero/ABCD2345.zip"), {
    href: "/dav/zotero/ABCD2345.zip", name: "ABCD2345.zip",
  });
  for (const path of ["/dav/zotero/%2e%2e", "/dav/zotero/sub/paper.zip", "/dav/zotero/paper.pdf"]) {
    assert.equal(davPath(path), null);
  }
});

test("challenges unauthenticated requests and rejects oversized PUT before contacting Drive", async () => {
  const url = "https://worker.example/dav/zotero/ABCD2345.zip";
  const denied = await worker.fetch(new Request(url), env);
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get("WWW-Authenticate") ?? "", /^Basic /);
  const oversized = await worker.fetch(new Request(url, {
    method: "PUT", body: "x", headers: { authorization, "Content-Length": String(MAX_UPLOAD + 1) },
  }), env);
  assert.equal(oversized.status, 413);
});

test("lists authenticated files and streams an authenticated read", async (context) => {
  const entry = { name: "ABCD2345.zip", fileId: "object1", size: 3, updatedAt: "2026-04-02T00:00:00Z" };
  context.mock.method(globalThis, "fetch", async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    if (url.origin === "https://researchhub.example") {
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer test-secret");
      const command = JSON.parse(String(init.body));
      assert.equal(command.password, password);
      return Response.json(command.operation === "list" ? { entries: [entry] } : { entry, token: "private-token" });
    }
    assert.equal(url.href, "https://www.googleapis.com/drive/v3/files/object1?alt=media");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer private-token");
    return new Response("zip");
  });

  const list = await worker.fetch(new Request("https://worker.example/dav/zotero/", {
    method: "PROPFIND", headers: { authorization, Depth: "1" },
  }), env);
  assert.equal(list.status, 207);
  assert.match(await list.text(), /<d:href>\/dav\/zotero\/ABCD2345\.zip<\/d:href>/);
  const download = await worker.fetch(new Request("https://worker.example/dav/zotero/ABCD2345.zip", {
    headers: { authorization },
  }), env);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("Cache-Control"), "no-store");
  assert.equal(await download.text(), "zip");
});

test("publishes a staged upload only after Drive accepts the bytes", async (context) => {
  const calls: string[] = [];
  const descriptor = {
    upload: "https://www.googleapis.com/upload/drive/v3/files?upload_id=pilot",
    fileId: "staged",
    previous: "old",
    receipt: "receipt",
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "FixedLengthStream");
  class TestStream extends TransformStream {
    constructor() {
      super();
    }
  }
  Object.defineProperty(globalThis, "FixedLengthStream", { value: TestStream, configurable: true });
  context.after(() => {
    if (original) Object.defineProperty(globalThis, "FixedLengthStream", original);
    else Reflect.deleteProperty(globalThis, "FixedLengthStream");
  });

  let accept = false;
  context.mock.method(globalThis, "fetch", async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    if (url.origin === "https://www.googleapis.com") {
      calls.push("upload");
      assert.equal(new Headers(init.headers).get("Content-Range"), "bytes 0-2/3");
      assert.equal(await new Response(init.body).text(), "zip");
      return new Response(null, { status: accept ? 200 : 500 });
    }
    const request = JSON.parse(String(init.body));
    calls.push(request.operation);
    if (request.operation === "prepare") return Response.json(descriptor);
    assert.equal(request.fileId, "staged");
    assert.equal(request.previous, "old");
    assert.equal(request.receipt, "receipt");
    return new Response(null, { status: 201 });
  });

  const upload = () => worker.fetch(new Request("https://worker.example/dav/zotero/ABCD2345.zip", {
    method: "PUT", body: "zip", headers: { authorization, "Content-Length": "3" },
  }), env);
  assert.equal((await upload()).status, 502);
  assert.deepEqual(calls.splice(0), ["prepare", "upload"]);
  accept = true;
  assert.equal((await upload()).status, 201);
  assert.deepEqual(calls, ["prepare", "upload", "commit"]);
});
