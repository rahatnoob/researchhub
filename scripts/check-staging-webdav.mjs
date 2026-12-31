import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { Readable } from "node:stream";

const maxSize = 95 * 1024 * 1024;
const password = process.env.RESEARCHHUB_STAGING_WEBDAV_PASSWORD;
const secondPassword = process.env.RESEARCHHUB_STAGING_WEBDAV_SECOND_PASSWORD;
const input = process.env.RESEARCHHUB_STAGING_WEBDAV_URL;
if (!input || !/^rh_[\w-]{43}$/.test(password ?? "")) {
  throw new Error("Set RESEARCHHUB_STAGING_WEBDAV_URL and RESEARCHHUB_STAGING_WEBDAV_PASSWORD for a disposable staging account.");
}

const base = new URL(input);
if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/dav/") {
  throw new Error("Use the staging Worker’s HTTPS /dav/ URL without credentials in the URL.");
}
if (secondPassword && (!/^rh_[\w-]{43}$/.test(secondPassword) || secondPassword === password)) {
  throw new Error("Provide a distinct staging WebDAV password for the second account.");
}

const root = new URL("zotero/", base);
const alphabet = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
const key = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("");
const file = new URL(key + ".zip", root);
const oversize = new URL(key + ".prop", root);
const proof = createHash("sha256");
let cleanup = false;
let oversizeCleanup = false;

function request(url, auth, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("User-Agent", "ResearchHub-Staging-WebDAV-Check/1.0");
  if (auth) headers.set("Authorization", "Basic " + Buffer.from("researchhub:" + auth).toString("base64"));
  return fetch(url, { ...init, headers, redirect: "manual", signal: AbortSignal.timeout(180_000) });
}

async function expectStatus(response, allowed, label) {
  if (!allowed.includes(response.status)) {
    await response.body?.cancel();
    throw new Error(`${label} returned HTTP ${response.status} (expected ${allowed.join(" or ")}).`);
  }
  return response;
}

function body(size, hash) {
  function* chunks() {
    let remaining = size;
    while (remaining > 0) {
      const bytes = randomBytes(Math.min(remaining, 1024 * 1024));
      hash?.update(bytes);
      yield bytes;
      remaining -= bytes.length;
    }
  }
  return Readable.toWeb(Readable.from(chunks(), { objectMode: false }));
}

try {
  const challenge = await expectStatus(await request(root, null, { method: "OPTIONS" }), [401], "Anonymous WebDAV challenge");
  assert.match(challenge.headers.get("WWW-Authenticate") ?? "", /^Basic /i);
  const capabilities = await expectStatus(await request(root, password, { method: "OPTIONS" }), [200, 204], "Authenticated OPTIONS");
  assert.ok(capabilities.headers.get("DAV"), "Missing DAV capability header");

  const props = await expectStatus(await request(root, password, {
    method: "PROPFIND",
    headers: { Depth: "0", "Content-Type": "application/xml" },
    body: "<propfind xmlns=\"DAV:\"><prop><getcontentlength/></prop></propfind>",
  }), [207], "Collection PROPFIND");
  assert.match(await props.text(), /multistatus/);
  await expectStatus(await request(file, password, { method: "HEAD" }), [404], "New archive must be missing");
  await expectStatus(await request(oversize, password, { method: "HEAD" }), [404], "New property file must be missing");

  const full = process.argv.includes("--full-size");
  const size = full ? maxSize : 1024;
  cleanup = true;
  await expectStatus(await request(file, password, {
    method: "PUT", body: body(size, proof), duplex: "half", headers: { "Content-Length": String(size) },
  }), [201, 204], "Upload");
  const metadata = await expectStatus(await request(file, password, { method: "HEAD" }), [200], "Uploaded archive HEAD");
  assert.equal(Number(metadata.headers.get("Content-Length")), size);

  const received = createHash("sha256");
  let count = 0;
  const download = await expectStatus(await request(file, password), [200], "Download");
  for await (const bytes of download.body) {
    received.update(bytes);
    count += bytes.length;
  }
  assert.equal(count, size);
  assert.equal(received.digest("hex"), proof.digest("hex"));
  console.log(`Byte-for-byte round trip passed at ${size.toLocaleString("en-US")} bytes.`);

  if (secondPassword) {
    await expectStatus(await request(file, secondPassword, { method: "HEAD" }), [404], "Account isolation");
    console.log("Second staging account could not see the first account’s archive.");
  }
  if (full) {
    const size = maxSize + 1;
    oversizeCleanup = true;
    await expectStatus(await request(oversize, password, {
      method: "PUT", body: body(size), duplex: "half", headers: { "Content-Length": String(size) },
    }), [413], "Oversize rejection");
    await expectStatus(await request(oversize, password, { method: "HEAD" }), [404], "Oversize must leave no file");
    oversizeCleanup = false;
    console.log("95 MiB plus one byte was rejected.");
  }

  await expectStatus(await request(file, password, { method: "DELETE" }), [200, 204], "Remove test archive");
  await expectStatus(await request(file, password, { method: "HEAD" }), [404], "Removed archive must be missing");
  cleanup = false;
  console.log("Staging WebDAV smoke check passed.");
} finally {
  for (const url of [cleanup ? file : null, oversizeCleanup ? oversize : null].filter(Boolean)) {
    try {
      await expectStatus(await request(url, password, { method: "DELETE" }), [200, 204, 404], "Clean up generated test file");
    } catch {
      console.error("Unable to clean up generated staging file " + url.pathname);
    }
  }
}
