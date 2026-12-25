// =============================================================
// PLAYWRIGHT — automated browser tests (npm run test:e2e)
// The tests use their OWN database (test.db), never local.db.
// Before the tests start, the webServer command below:
//   1. migrates + seeds test.db
//   2. builds the app and starts it on port 3100 pointing at test.db
// A production build is used (not `next dev`) because only one
// `next dev` can run per project folder, and yours may be running.
// =============================================================

import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const TEST_DATABASE_URL = "file:test.db";
const TEST_UPLOADS_DIR = "test-uploads"; // uploaded PDFs go here, never into uploads/
// A fixed, test-only key for encrypting two-step secrets (NOT a real secret).
// The seed (run by the tests) and the test server must use the same one.
export const TEST_TOTP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

// Every outside service runs in its local "outbox"/"mock" mode
export const TEST_SERVICE_ENV = {
  APP_URL: `http://localhost:${PORT}`,
  EMAIL_MODE: "outbox", // emails go to the email_outbox table
  PWNED_CHECK: "mock", // "Password12345" etc. count as leaked
  TURNSTILE_MODE: "mock", // the bot check passes with the token "mock-pass"
  TOTP_ENCRYPTION_KEY: TEST_TOTP_ENCRYPTION_KEY,
  WEB_PUSH_MODE: "outbox", // pushes go to the push_outbox table
  // Only a PUBLIC key (made for the tests, its private half was thrown away): nothing is really sent in outbox mode
  VAPID_PUBLIC_KEY: "BDbUtNq9HFm9njw_L0LXcyFEO8Yb6xbqebQDbawE6sfUiIoRF2nNgVBSkQvnFYnJWRK8xNjih3jOfT9GfxMwMG0",
  CRON_SECRET: "test-cron-secret",
  CROSSREF_MODE: "mock", // "Add by DOI" answers from a small built-in list
};

export default defineConfig({
  testDir: "./tests/e2e",
  // All tests share one database, so run them one at a time
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure", // a step-by-step replay when a test fails
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run db:setup && npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    // Never reuse some other server: it might be using the wrong database
    reuseExistingServer: false,
    timeout: 240_000,
    // These override .env (dotenv and Next.js never replace variables that are already set)
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      UPLOADS_DIR: TEST_UPLOADS_DIR,
      ...TEST_SERVICE_ENV,
      // Tests use the demo login buttons' accounts
      NEXT_PUBLIC_SHOW_DEMO_LOGINS: "true",
      // The tests register many accounts from one IP; the real limit (5/hour) is tested separately
      RATE_LIMIT_REGISTER: "1000",
      // A low comment limit, so the rate-limit test reaches it quickly
      RATE_LIMIT_COMMENT: "6",
      // Live updates poll every 2 s instead of 15 s, so live tests finish quickly
      NEXT_PUBLIC_LIVE_INTERVAL_MS: "2000",
    },
    stdout: "ignore",
    stderr: "pipe",
  },
});
