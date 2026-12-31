// Global setup for Playwright E2E tests:
// 1. Migrates a clean template SQLite database once (test-template.db).
// 2. Runs `next build` once (unless SKIP_BUILD=1).
// Each worker copies the template DB and boots its own isolated Next.js
// server and uploads folder (see tests/e2e/helpers.ts).

import { execFileSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { TEST_SERVICE_ENV } from "../../playwright.config";

const TEMPLATE_DB = "test-template.db";

function cleanTempArtifacts() {
  for (const entry of readdirSync(process.cwd())) {
    if (
      entry.startsWith("test-template.db") ||
      /^test-w\d+\.db/.test(entry) ||
      /^test-uploads-w\d+$/.test(entry)
    ) {
      rmSync(path.join(process.cwd(), entry), { recursive: true, force: true });
    }
  }
}

export default async function globalSetup() {
  cleanTempArtifacts();

  execFileSync(process.execPath, ["./node_modules/.bin/drizzle-kit", "migrate"], {
    env: { ...process.env, DATABASE_URL: `file:${TEMPLATE_DB}` },
    stdio: "inherit",
  });

  // Enable WAL mode on the template DB so each worker gets faster transactions
  // and non-blocking concurrent reads/writes between Next.js and dbQuery().
  const client = createClient({ url: `file:${TEMPLATE_DB}`, timeout: 5000 });
  try {
    await client.execute("PRAGMA journal_mode = WAL;");
  } finally {
    client.close();
  }

  if (process.env.SKIP_BUILD !== "1") {
    execFileSync(process.execPath, ["./node_modules/.bin/next", "build"], {
      env: {
        ...process.env,
        DATABASE_URL: `file:${TEMPLATE_DB}`,
        UPLOADS_DIR: "test-uploads-w0",
        ...TEST_SERVICE_ENV,
        NEXT_PUBLIC_SHOW_DEMO_LOGINS: "true",
        NEXT_PUBLIC_LIVE_INTERVAL_MS: "2000",
      },
      stdio: "inherit",
    });
  }

  return async () => {
    cleanTempArtifacts();
  };
}
