// =============================================================
// npm run db:prod:migrate
// Applies the migrations in drizzle/ to the LIVE (Turso) database,
// using the settings in .env.production.local.
// Safe to run again: migrations that already ran are skipped.
// =============================================================

import { loadEnv } from "./load-env";

async function main() {
  loadEnv();
  if (process.env.DATABASE_URL!.startsWith("file:")) {
    console.error("❌ .env.production.local points at a local file. Use npm run db:migrate for local databases.");
    process.exit(1);
  }
  const { migrate } = await import("drizzle-orm/libsql/migrator");
  const { db } = await import("../src/db/index");
  await migrate(db, { migrationsFolder: "drizzle" });
  console.log("✅ Migrations applied.");
}

main().catch((err) => {
  console.error("❌ Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
