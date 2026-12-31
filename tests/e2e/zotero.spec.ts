import { expect, test, login, resetDb, getGroupId, switchUser, WORKER_ORIGIN, WORKER_INDEX } from "./helpers";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";

async function issue(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("button", { name: "Create connector key" }).click();
  return page.getByLabel("Connector key", { exact: true }).inputValue({ timeout: 10000 });
}
test.beforeEach(async () => {
  await resetDb();
});
test("private backup, revocation, group-only PDF links and outsider denial", async ({ page }) => {
  await login(page, "arif@lab.test");
  const token = await issue(page, "/account/zotero");
  const headers = { Authorization: "Bearer " + token };
  const endpoint = "/api/zotero";
  const api = page.request;
  expect((await api.get(endpoint)).status()).toBe(401);
  expect((await api.get(endpoint, { headers })).ok()).toBeTruthy();
  const data = Buffer.from("%PDF-1.4\nexample");
  const metadata = { name: "paper.pdf", size: data.length, digest: createHash("sha256").update(data).digest("hex") };
  expect((await api.post(endpoint, { headers, data: metadata })).status()).toBe(400);
  page.once("dialog", (prompt) => prompt.accept());
  await page.getByRole("button", { name: "Revoke key" }).click();
  await expect(page.getByText("Connector revoked")).toBeVisible();
  expect((await api.get(endpoint, { headers })).status()).toBe(401);
  const path = "/t/default/groups/" + (await getGroupId("Network Security Lab")) + "/library/zotero";
  const group = await issue(page, path);
  const auth = { Authorization: "Bearer " + group };
  const res = await api.post(endpoint, { headers: auth, data: metadata });
  expect(res.status()).toBe(200);
  const id = (await res.json()).id;
  const url = endpoint + "?id=" + id;
  expect((await api.put(url + "&offset=1", { headers: auth, data })).status()).toBe(409);
  expect((await api.put(url + "&offset=0", { headers: auth, data })).ok()).toBeTruthy();
  await switchUser(page, "kamal@lab.test");
  expect((await api.get(url)).status()).toBe(200);
  await page.goto(path + "?file=" + id);
  await expect(page.getByText("paper.pdf")).toBeVisible();
  await switchUser(page, "mim@lab.test");
  expect((await api.get(url)).status()).toBe(404);
});
test("rclone WebDAV round-trip and group sharing through the connector", async ({ page }) => {
  test.setTimeout(90000);
  test.skip(process.env.TEST_RCLONE !== "1", "Requires rclone installed");
  await login(page, "arif@lab.test");
  const personal = await issue(page, "/account/zotero");
  const group = await issue(page, "/t/default/groups/" + (await getGroupId("Network Security Lab")) + "/library/zotero");
  const dir = await mkdtemp(join(tmpdir(), "rh-zotero-"));
  const port = 18950 + WORKER_INDEX;
  const env = {
    ...process.env,
    RH_CONNECTOR_HOME: dir,
    RH_DRIVE: join(dir, "drive"),
    RH_PORT: String(port),
    RH_KEY: personal,
    RH_DAV_PASSWORD: "only-for-local-tests-123",
    RESEARCHHUB_URL: WORKER_ORIGIN,
  };
  const script = "public/researchhub-zotero.mjs";
  const child = spawn(process.execPath, [script, "serve"], { env });
  child.stderr.on("data", (s) => console.error(s.toString()));
  try {
    const url = "http://127.0.0.1:" + port + "/zotero/";
    const headers = { Authorization: "Basic " + Buffer.from("zotero:" + env.RH_DAV_PASSWORD).toString("base64") };
    await expect
      .poll(
        async () =>
          fetch(url, { method: "OPTIONS" })
            .then((r) => r.status)
            .catch(() => 0),
        { timeout: 10000 },
      )
      .toBe(401);
    expect((await fetch(url, { method: "PROPFIND", headers: { ...headers, Depth: "1" } })).status).toBe(207);
    const file = Buffer.alloc(5 * 1024 * 1024, 7);
    const prop = Buffer.from("<properties/>");
    for (const [name, bytes] of [
      ["ABCDEFGH.zip", file],
      ["ABCDEFGH.prop", prop],
    ] as const) {
      expect((await fetch(url + name, { method: "PUT", headers, body: bytes })).ok).toBeTruthy();
      expect(Buffer.from(await (await fetch(url + name, { headers })).arrayBuffer()).equals(bytes)).toBeTruthy();
    }
    const run = promisify(execFile);
    await expect
      .poll(
        async () => {
          await run(process.execPath, [script, "backup"], { env });
          const r = await page.request.get("/api/zotero", { headers: { Authorization: "Bearer " + personal } });
          return (await r.json()).entries.filter((f: { received: number; size: number }) => f.received === f.size).length;
        },
        { timeout: 20000 },
      )
      .toBe(2);
    const restored = join(dir, "restored");
    await run(process.execPath, [script, "restore", restored], { env });
    expect((await readFile(join(restored, "ABCDEFGH.zip"))).equals(file)).toBeTruthy();
    const pdf = join(dir, "report.pdf");
    await writeFile(pdf, "%PDF-1.4\nlocal test");
    const result = await run(process.execPath, [script, "share", pdf, "lab"], { env: { ...env, RH_KEY: group } });
    await page.goto(result.stdout.trim());
    await expect(page.getByText("report.pdf")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download", exact: true }).click();
    expect(await readFile((await (await download).path())!, "utf8")).toContain("local test");
  } finally {
    child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});
