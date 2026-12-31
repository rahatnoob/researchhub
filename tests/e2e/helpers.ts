// Shared helpers for the end-to-end tests
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { TEST_SERVICE_ENV, TEST_TOTP_ENCRYPTION_KEY } from "../../playwright.config";
import { closeSeedClients, seedDatabase } from "../../src/db/seed-core";
import { DEMO_ADMIN_TOTP_SECRET } from "../../src/lib/demo";

export const WORKER_INDEX = Number(process.env.TEST_PARALLEL_INDEX ?? "0");
export const WORKER_PORT = 3100 + WORKER_INDEX;
export const WORKER_HOST = `localhost:${WORKER_PORT}`;
export const WORKER_ORIGIN = `http://${WORKER_HOST}`;
const WORKER_DB_FILE = `test-w${WORKER_INDEX}.db`;
export const WORKER_DATABASE_URL = `file:${WORKER_DB_FILE}`;
export const WORKER_UPLOADS_DIR = `test-uploads-w${WORKER_INDEX}`;

function cleanWorkerArtifacts() {
  for (const entry of readdirSync(process.cwd())) {
    if (entry.startsWith(WORKER_DB_FILE) || entry === WORKER_UPLOADS_DIR) {
      rmSync(path.join(process.cwd(), entry), { recursive: true, force: true });
    }
  }
}

async function waitForServer(origin: string, child: ChildProcess, stderr: () => string) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Worker server on ${origin} exited early (code ${child.exitCode}):\n${stderr()}`);
    }
    try {
      const res = await fetch(`${origin}/login`, { signal: AbortSignal.timeout(5_000) });
      if (res.ok) return;
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for worker server on ${origin}:\n${stderr()}`);
}

function killProcessGroup(pid: number | undefined, signal: NodeJS.Signals) {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
  }
}

async function stopServer(child: ChildProcess) {
  if (child.exitCode !== null) {
    killProcessGroup(child.pid, "SIGKILL");
    return;
  }
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  killProcessGroup(child.pid, "SIGTERM");
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))]);
  killProcessGroup(child.pid, "SIGKILL");
  if (child.exitCode === null) await exited;
}

// Browser messages that are expected in some tests and aren't bugs:
// a refused request (401/403/404/429) is logged by Chrome as a console error.
const EXPECTED_ERRORS = [/^Failed to load resource: the server responded with a status of (401|403|404|429)/];

// Report CSP violations and errors from a browser context into `errors`
export async function watchForErrors(context: BrowserContext, errors: string[]) {
  // The browser fires this event whenever the Content Security Policy blocks something
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI || "inline code"}`);
    });
  });
  const watch = (page: Page) => {
    page.on("console", (msg) => {
      if (msg.type() === "error" && !EXPECTED_ERRORS.some((re) => re.test(msg.text()))) {
        errors.push(`${page.url()}: ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => errors.push(`${page.url()}: ${err.message}`));
  };
  context.pages().forEach(watch);
  context.on("page", watch);
}

// Each parallel worker boots its own isolated Next.js server, SQLite database,
// and uploads folder, then runs browser error/CSP checks on every test.
export const test = base.extend<{ browserErrors: string[] }, { _workerServer: void }>({
  _workerServer: [
    async ({}, provide) => {
      cleanWorkerArtifacts();
      copyFileSync(path.join(process.cwd(), "test-template.db"), path.join(process.cwd(), WORKER_DB_FILE));
      await resetDb();

      let stderrBuf = "";
      const child = spawn(process.execPath, ["--import", "./tests/e2e/zotero-api-mock.mjs", "./node_modules/.bin/next", "start", "-p", String(WORKER_PORT)], {
        detached: true,
        env: {
          ...process.env,
          DATABASE_URL: WORKER_DATABASE_URL,
          UPLOADS_DIR: WORKER_UPLOADS_DIR,
          ...TEST_SERVICE_ENV,
          APP_URL: process.env.PW_NO_APP_URL === "1" ? "" : WORKER_ORIGIN,
          NEXT_PUBLIC_SHOW_DEMO_LOGINS: "true",
          ZOTERO_TOKEN_KEY: Buffer.alloc(32, 13).toString("base64"),
          ZOTERO_CLIENT_KEY: process.env.PW_ZOTERO_KEY_ONLY ? "" : "fixture-consumer",
          ZOTERO_CLIENT_SECRET: "fixture-secret",
          RATE_LIMIT_REGISTER: "1000",
          RATE_LIMIT_COMMENT: "6",
          NEXT_PUBLIC_LIVE_INTERVAL_MS: "2000",
        },
        stdio: ["ignore", "ignore", "pipe"],
      });
      const killOnExit = () => killProcessGroup(child.pid, "SIGKILL");
      process.once("exit", killOnExit);
      child.stderr?.on("data", (chunk) => {
        stderrBuf += String(chunk);
      });

      try {
        await waitForServer(WORKER_ORIGIN, child, () => stderrBuf);
        await provide();
      } finally {
        await stopServer(child);
        process.off("exit", killOnExit);
        closeSeedClients();
        cleanWorkerArtifacts();
      }
    },
    { scope: "worker", auto: true, timeout: 60_000 },
  ],
  baseURL: async ({ _workerServer }, provide) => {
    void _workerServer;
    await provide(WORKER_ORIGIN);
  },
  browserErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      await watchForErrors(context, errors);
      await use(errors);
      expect(errors, "The browser reported errors or CSP violations").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const PASSWORD = "password123";
export const DEFAULT_TENANT = "default";
export const tPath = (path: string, slug = DEFAULT_TENANT) => `/t/${slug}${path.startsWith("/") ? path : `/${path}`}`;
export const tApi = (path: string, slug = DEFAULT_TENANT) => `/api/t/${slug}${path.startsWith("/") ? path : `/${path}`}`;

// Open a database file for a test. The app may be writing at this very moment
// (e.g. right after a login), and SQLite then refuses other connections. So
// wait up to 5 s for our turn, like the app does (src/db/index.ts), instead of
// failing at once with "database is locked". Always open test databases here.
export function openDb(url = WORKER_DATABASE_URL) {
  return createClient({ url, timeout: 5000 });
}

// Wipe this worker's database and fill it with fresh sample data in-process
// inside a single SQLite transaction. Demo users keep their fixed ids, so
// browsers stay logged in across a reseed.
export async function resetDb() {
  await seedDatabase({
    databaseUrl: WORKER_DATABASE_URL,
    uploadsDir: WORKER_UPLOADS_DIR,
    totpEncryptionKey: TEST_TOTP_ENCRYPTION_KEY,
    silent: true,
  });
}

// Look up a group's id straight from the test database
export async function getGroupId(name: string) {
  const rows = await dbQuery("select id from research_groups where name = ?", [name]);
  if (!rows.length) throw new Error(`No group called ${name}`);
  return String(rows[0].id);
}

// Log in through the real login form and wait for the destination page.
// Accounts with two-step login (the seeded admins) also get a code typed in.
export async function login(
  page: Page,
  email: string,
  totpSecret = email === "admin@lab.test" || email === "bio-admin@bio.test" ? DEMO_ADMIN_TOTP_SECRET : undefined,
  expectedUrl: RegExp = email === "dual@lab.test" ? /\/workspaces$/ : /\/t\/[^/]+\/dashboard$/,
) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  if (totpSecret) {
    await expect(page).toHaveURL(/\/login\/two-step$/);
    await page.getByLabel("Code").fill(await nextTotpCode(email, totpSecret));
    await page.getByRole("button", { name: "Verify" }).click();
  }
  await expect(page).toHaveURL(expectedUrl);
}

// A two-step code the server will accept: its 30-second step must be newer
// than the last one used (replay protection) and at most one step ahead of
// now. Waits for the next step only when both allowed steps are used up.
export async function nextTotpCode(email: string, secret: string) {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 });
  for (;;) {
    const [row] = await dbQuery("select totp_last_step from users where email = ?", [email]);
    const last = row?.totp_last_step == null ? -Infinity : Number(row.totp_last_step);
    const now = Math.floor(Date.now() / 30_000);
    // Stay away from the edges of the allowed window (clock rounding)
    const step = Math.max(now, last + 1);
    if (step <= now + 1 && (step === now || (now + 1) * 30_000 - Date.now() > 3_000)) {
      return totp.generate({ timestamp: step * 30_000 });
    }
    await new Promise((r) => setTimeout(r, (now + 1) * 30_000 - Date.now() + 500));
  }
}

// The newest email in the outbox for an address (tests read links from here).
// Emails are sent after the response, so this waits a little for one to arrive.
export async function lastEmail(to: string, subject?: RegExp, after = 0) {
  let found: { subject: string; text: string; createdAt: number } | null = null;
  await expect
    .poll(async () => {
      const rows = await dbQuery("select subject, text, created_at from email_outbox where \"to\" = ? and created_at >= ? order by created_at desc, rowid desc", [to, after]);
      const row = rows.find((r) => !subject || subject.test(String(r.subject)));
      found = row ? { subject: String(row.subject), text: String(row.text), createdAt: Number(row.created_at) } : null;
      return !!found;
    }, { timeout: 15_000 })
    .toBe(true);
  return found!;
}

// The first link in an email's text that starts with `path`, as a path the browser can open
export function linkIn(text: string, path: string) {
  const match = text.match(new RegExp(`https?://[^\\s]+(${path}[^\\s]*)`));
  if (!match) throw new Error(`No ${path} link in: ${text}`);
  return match[1];
}

// A name/email nobody else has, e.g. for registering or creating groups
export function unique(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

// Run a SQL query against the test database and return the rows.
// Used to check what the server really saved (or refused to save).
export async function dbQuery(sql: string, args: (string | number)[] = []) {
  const client = openDb();
  try {
    const result = await client.execute({ sql, args });
    return result.rows;
  } finally {
    client.close();
  }
}

// Look up a row's id by a unique-enough column, e.g. a project by title
export async function getId(table: "projects" | "tasks" | "submissions" | "venues", column: string, value: string) {
  const rows = await dbQuery(`select id from ${table} where ${column} = ?`, [value]);
  if (!rows.length) throw new Error(`No ${table} row with ${column} = ${value}`);
  return String(rows[0].id);
}

export const userId = (name: string) => `user-${name}`; // demo users have fixed ids

// Swap who is logged in WITHOUT leaving the current page. The page keeps
// the buttons and forms it showed the first user; anything submitted now
// is sent with the second user's cookie. This is how we prove the SERVER
// refuses an action, not just that the button is hidden.
export async function switchUser(page: Page, email: string) {
  // Keep the page stale on purpose: otherwise live updates would notice
  // the new session and refresh the page. 204 = "nothing to report".
  await page.route((url) => url.pathname.endsWith("/live"), (route) => route.fulfill({ status: 204 }));
  const context = page.context();
  await context.clearCookies();
  const other = await context.newPage();
  await login(other, email);
  await other.close();
}

// A kanban column on a project page, e.g. column(page, "In review")
export function column(page: Page, label: string) {
  return page.getByRole("region", { name: new RegExp(`^${label}`) });
}

// Add an <option> the page didn't offer to a <select>, then choose it:
// the same as a user tampering with the page in DevTools.
export async function forceSelect(select: import("@playwright/test").Locator, value: string) {
  await select.evaluate((el, v) => {
    const option = document.createElement("option");
    option.value = v;
    option.text = v;
    el.appendChild(option);
  }, value);
  await select.selectOption(value);
}

// A tiny but valid one-page PDF, for upload tests
export function makePdf(text = "Test manuscript") {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out);
}

// Fixtures for downstream workflows. Protocol approval & module config are exercised in reviews.spec.ts.
export async function lockTestProtocol(reviewId: string) {
  await dbQuery("UPDATE literature_reviews SET protocol_locked_at=unixepoch(), protocol_locked_by_id=created_by_id, phase='protocol_locked' WHERE id=? AND protocol_locked_at IS NULL", [reviewId]);
}

export async function enableTestReviewFeatures(reviewId: string, features: Record<string, boolean>) {
  await dbQuery("UPDATE literature_reviews SET enabled_features=? WHERE id=?", [JSON.stringify(features), reviewId]);
}
