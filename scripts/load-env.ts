// Shared by the production scripts: load the right .env file.
//   default  → .env.production.local (the LIVE database; never committed)
//   --local  → .env (your local.db)
// It must run BEFORE src/db is imported, so scripts import the database lazily.

import { existsSync } from "node:fs";
import { config } from "dotenv";

export function loadEnv() {
  const local = process.argv.includes("--local");
  const file = local ? ".env" : ".env.production.local";
  if (!existsSync(file)) {
    console.error(`❌ ${file} not found.`);
    if (!local) console.error("   Copy .env.production.local.example to .env.production.local and fill it in (see DEPLOY.md).");
    process.exit(1);
  }
  // override: the file wins over anything already set in this terminal
  config({ path: file, override: true, quiet: true });
  if (!process.env.DATABASE_URL) {
    console.error(`❌ DATABASE_URL is missing in ${file}.`);
    process.exit(1);
  }
  const where = process.env.DATABASE_URL.startsWith("file:") ? process.env.DATABASE_URL : "the Turso database";
  console.log(`Using ${file} (${where})`);
  return { local };
}
