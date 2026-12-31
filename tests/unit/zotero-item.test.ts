import { test } from "node:test";
import assert from "node:assert/strict";
import { noteHtml, noteText, reconcile, zoteroClient } from "../../src/lib/zotero-item";

test("three-way reconciliation distinguishes retries from conflicting changes", () => {
  assert.equal(reconcile("original", "original", "remote"), "remote");
  assert.equal(reconcile("original", "mine", "original"), "mine");
  assert.equal(reconcile("original", "mine", "mine"), "mine");
  assert.equal(reconcile("original", "mine", "theirs"), null);
  assert.equal(reconcile("original", "mine", "theirs", "local"), "mine");
  assert.equal(reconcile("original", "mine", "theirs", "remote"), "theirs");
});
test("plain text outbound notes preserve literal markup without creating HTML elements", () => {
  const text = "Example <img src=x> & data\nNext paragraph";
  assert.ok(!noteHtml(text).includes("<img"));
  assert.equal(noteText(noteHtml(text)), text);
});
test("the API key is confined to the Zotero host and writes require the fetched version", async (t) => {
  const calls: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const req = new Request(url, init);
    calls.push(req);
    return req.method === "GET" ? Response.json({ version: 13 }) : new Response(null, { status: 412 });
  });
  const api = zoteroClient("test-token", AbortSignal.timeout(2000));
  await assert.rejects(api("//other.example/"), /Invalid path/);
  await assert.rejects(api("users/1/items/ABCDEFGH/../../other"), /Invalid path/);
  const path = "groups/123/items/ABCDEFGH";
  const item = await api(path);
  await assert.rejects(api(path, { version: item.version, data: { title: "Revised" } }), /412/);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, "https://api.zotero.org/" + path);
    assert.equal(call.redirect, "error");
    assert.equal(call.cache, "no-store");
    assert.equal(call.headers.get("Zotero-API-Key"), "test-token");
  }
  assert.equal(calls[1].method, "PATCH");
  assert.equal(calls[1].headers.get("If-Unmodified-Since-Version"), "13");
  assert.deepEqual(await calls[1].json(), { title: "Revised" });
});
