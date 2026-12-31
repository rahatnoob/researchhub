// =============================================================
// PLAYWRIGHT — automated browser tests (npm run test:e2e)
// Builds once and migrates test-template.db in global-setup.ts.
// Each parallel worker gets its own isolated Next.js server,
// SQLite database (test-w{i}.db), and uploads dir (test-uploads-w{i}).
// Set SKIP_BUILD=1 (or `npm run test:e2e:fast`) to reuse `.next/`.
// Set PW_WORKERS=N to override the default worker count.
// =============================================================

import { defineConfig, devices } from "@playwright/test";

const BASE_PORT = 3100;
// A fixed, test-only key for encrypting two-step secrets (NOT a real secret).
// The seed (run by the tests) and the test server must use the same one.
export const TEST_TOTP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

// Every outside service runs in its local "outbox"/"mock" mode
export const TEST_SERVICE_ENV = {
  APP_URL: `http://localhost:${BASE_PORT}`,
  EMAIL_MODE: "outbox", // emails go to the email_outbox table
  PWNED_CHECK: "mock", // "Password12345" etc. count as leaked
  TURNSTILE_MODE: "mock", // the bot check passes with the token "mock-pass"
  TOTP_ENCRYPTION_KEY: TEST_TOTP_ENCRYPTION_KEY,
  WEB_PUSH_MODE: "outbox", // pushes go to the push_outbox table
  // Only a PUBLIC key (made for the tests, its private half was thrown away): nothing is really sent in outbox mode
  VAPID_PUBLIC_KEY: "BDbUtNq9HFm9njw_L0LXcyFEO8Yb6xbqebQDbawE6sfUiIoRF2nNgVBSkQvnFYnJWRK8xNjih3jOfT9GfxMwMG0",
  CRON_SECRET: "test-cron-secret",
  CROSSREF_MODE: "mock", // "Add by DOI" answers from a small built-in list
  OPENALEX_MODE: "mock", // OpenAlex citation snowballing answers from offline mocks
};

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : 2,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    trace: "retain-on-failure", // a step-by-step replay when a test fails
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
