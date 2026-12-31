import assert from "node:assert/strict";
import { test } from "node:test";
import { sendDrivePart } from "../../src/lib/research-drive";

const session = "https://www.googleapis.com/upload/drive/v3/files?upload_id=testing";

test("a chunk retries only the bytes Drive has yet to acknowledge", async (context) => {
  const ranges: string[] = [];
  context.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
    ranges.push(new Headers(init.headers).get("Content-Range") ?? "");
    if (ranges.length === 1) return new Response(null, { status: 503 });
    if (ranges.length === 2) return new Response(null, { status: 308, headers: { Range: "bytes=0-262143" } });
    assert.equal((init.body as Uint8Array).length, 262144);
    return Response.json({ id: "uploaded", size: "524288", sha256Checksum: "checksum" });
  });
  assert.deepEqual(await sendDrivePart(session, new Uint8Array(524288), 0, 524288), {
    received: 524288, fileId: "uploaded", digest: "checksum",
  });
  assert.deepEqual(ranges, ["bytes 0-524287/524288", "bytes */524288", "bytes 262144-524287/524288"]);
});

test("rejects resumable session redirects to a different origin", async () => {
  await assert.rejects(sendDrivePart("https://example.test/upload/drive/v3/files", new Uint8Array(1), 0, 1));
});
