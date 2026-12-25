// =============================================================
// npm run restore:db -- <backup-file> [--to file:restored.db]
//
// Decrypts a backup made by backup-db.ts and restores it into a LOCAL
// file database (default: restored-<date>.db), so you can open it with
// `npx drizzle-kit studio` or any SQLite viewer and check it.
//
// Restoring into the LIVE database (DANGER: replaces all its data):
//   npm run restore:db -- <backup-file> --target-production
// reads .env.production.local, and asks you to type the database's name.
// =============================================================

import "dotenv/config";
import { existsSync, readFileSync } from "node:fs";
import readline from "node:readline/promises";
import { config } from "dotenv";
import { createClient } from "@libsql/client";
import { openBackup } from "./backup-format";

function arg(name: string) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const file = process.argv[2];
  if (!file || file.startsWith("--") || !existsSync(file)) throw new Error("Give the backup file: npm run restore:db -- backup-2026-01-01.sql.gz.enc");
  const toProduction = process.argv.includes("--target-production");

  let url: string;
  let authToken: string | undefined;
  if (toProduction) {
    config({ path: ".env.production.local", override: true, quiet: true });
    if (!process.env.DATABASE_URL) throw new Error(".env.production.local has no DATABASE_URL.");
    url = process.env.DATABASE_URL;
    authToken = process.env.DATABASE_AUTH_TOKEN;
  } else {
    url = arg("--to") ?? `file:restored-${new Date().toISOString().slice(0, 10)}.db`;
    if (!url.startsWith("file:")) throw new Error("--to must be a local file: database. Use --target-production for the live one.");
    if (existsSync(url.slice(5)) && !process.argv.includes("--force")) throw new Error(`${url.slice(5)} already exists. Delete it or add --force.`);
  }

  // Decrypt first: a wrong key stops here, before anything is touched
  const sql = openBackup(readFileSync(file));

  if (toProduction) {
    const name = new URL(url.replace(/^libsql:/, "https:")).hostname.split(".")[0];
    console.warn("\n⚠️  WARNING: this REPLACES ALL DATA in the live database with the backup.");
    console.warn(`   Database: ${name}\n`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const typed = (await rl.question(`Type the database name (${name}) to continue: `)).trim();
    rl.close();
    if (typed !== name) throw new Error("The name didn't match. Nothing was changed.");
  }

  const client = createClient({ url, authToken });
  try {
    await client.executeMultiple(sql);
  } finally {
    client.close();
  }
  console.log(`✅ Restored into ${toProduction ? "the live database" : url}`);
}

main().catch((err) => {
  console.error("❌ Restore failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
