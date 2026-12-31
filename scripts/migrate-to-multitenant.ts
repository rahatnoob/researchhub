// =============================================================
// npm run db:backfill:multitenant [-- --local] [--slug <slug>] [--rewrite-links]
//
// Idempotent backfill for migrating single-tenant data into a
// default tenant. Reads .env.production.local by default (Turso),
// or .env when passed --local.
// =============================================================

import { loadEnv } from "./load-env";

function readArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  const value = process.argv[idx + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value after ${flag}`);
  }
  return value;
}

async function main() {
  loadEnv();
  const slug = readArg("--slug");
  const rewriteNotificationLinks = process.argv.includes("--rewrite-links");

  // Lazy import AFTER loadEnv() so src/db connects to the selected database
  const { db } = await import("../src/db/index");
  const { backfillMultiTenant } = await import("../src/db/backfill-multitenant");

  const result = await backfillMultiTenant(db, {
    defaultSlug: slug,
    rewriteNotificationLinks,
  });

  if (result.skippedEmptyDb) {
    console.log("ℹ️  Database is empty (no app_settings, users, groups, or venues). Nothing to backfill.");
    return;
  }

  console.log(
    result.createdDefaultTenant
      ? `✅ Created default tenant "${result.tenantSlug}" (${result.tenantId}).`
      : `✅ Using existing tenant "${result.tenantSlug}" (${result.tenantId}).`,
  );
  console.log(`   Memberships created:       ${result.membershipsCreated}`);
  console.log(`   Super-admins promoted:     ${result.superAdminsPromoted}`);
  for (const [table, count] of Object.entries(result.rowsUpdated)) {
    console.log(`   ${table.padEnd(26)} ${count}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Backfill failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
