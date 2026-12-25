// =============================================================
// npm run backup:db [-- --out <folder>]
//
// Dumps EVERY table of the database in DATABASE_URL (its schema and all
// rows) to SQL, gzips it and encrypts it with BACKUP_ENCRYPTION_KEY:
//   backup-YYYY-MM-DD.sql.gz.enc
// Run it by hand or from your own scheduler. Uploaded files (PDFs, logo)
// live in Vercel Blob and are NOT part of this backup (see DEPLOY.md).
// =============================================================

import "dotenv/config"; // locally: .env (variables already set win)
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createClient, type InValue } from "@libsql/client";
import { sealBackup } from "./backup-format";

// One SQL value, written so SQLite reads it back exactly
function literal(value: InValue | unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (value instanceof ArrayBuffer) return `X'${Buffer.from(value).toString("hex")}'`;
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString("hex")}'`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`;

export async function dumpDatabase(url: string, authToken?: string) {
  const client = createClient({ url, authToken });
  try {
    const objects = await client.execute(
      "select type, name, sql from sqlite_master where sql is not null and name not like 'sqlite_%' order by case type when 'table' then 0 else 1 end, name",
    );
    const lines = ["-- ResearchHub backup", `-- Created ${new Date().toISOString()}`, "PRAGMA foreign_keys=OFF;", "BEGIN;"];
    const tables = objects.rows.filter((r) => r.type === "table").map((r) => String(r.name));
    // Restoring over an existing database: drop the old tables first
    for (const table of tables) lines.push(`DROP TABLE IF EXISTS ${quoteName(table)};`);
    for (const row of objects.rows.filter((r) => r.type === "table")) lines.push(`${row.sql};`);
    for (const table of tables) {
      const rows = await client.execute(`select * from ${quoteName(table)}`);
      const columns = rows.columns.map(quoteName).join(", ");
      for (const row of rows.rows) {
        lines.push(`INSERT INTO ${quoteName(table)} (${columns}) VALUES (${rows.columns.map((c) => literal(row[c])).join(", ")});`);
      }
    }
    for (const row of objects.rows.filter((r) => r.type !== "table")) lines.push(`${row.sql};`);
    lines.push("COMMIT;", "PRAGMA foreign_keys=ON;");
    return { sql: lines.join("\n") + "\n", tables: tables.length };
  } finally {
    client.close();
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const outIndex = process.argv.indexOf("--out");
  const outDir = outIndex > -1 ? process.argv[outIndex + 1] : "backups";
  const { sql, tables } = await dumpDatabase(url, process.env.DATABASE_AUTH_TOKEN);
  const sealed = sealBackup(sql);
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `backup-${new Date().toISOString().slice(0, 10)}.sql.gz.enc`);
  writeFileSync(file, sealed);
  // Never print the URL or token: only where the file went and its size
  console.log(`✅ Backed up ${tables} tables → ${file} (${(sealed.length / 1024).toFixed(1)} KB, encrypted)`);
}

main().catch((err) => {
  console.error("❌ Backup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
