// =============================================================
// SEED SCRIPT — fills the database with realistic 2-tenant sample data.
// Run with:  npm run db:seed
// Safe to run again: it wipes the old sample data first.
// =============================================================

import "dotenv/config";
import { closeSeedClients, seedDatabase } from "./seed-core";

seedDatabase({ databaseUrl: process.env.DATABASE_URL ?? "file:local.db" })
  .then(() => {
    closeSeedClients();
    process.exit(0);
  })
  .catch((err) => {
    closeSeedClients();
    if (err instanceof Error && err.message.startsWith("Refusing to seed")) {
      console.error(`❌ ${err.message}`);
      console.error("   The seed wipes all data, so it only runs on local.db / test.db.");
    } else {
      console.error("❌ Seeding failed:", err);
    }
    process.exit(1);
  });
