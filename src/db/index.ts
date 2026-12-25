// =============================================================
// DATABASE CONNECTION
// Import `db` from here anywhere you need to read or write data:
//   import { db } from "@/db";
// =============================================================

import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

export const db = drizzle({
  connection: {
    // Locally this is "file:local.db" (a file in the project folder).
    // On the live site it is a Turso cloud URL.
    url: process.env.DATABASE_URL ?? "file:local.db",
    authToken: process.env.DATABASE_AUTH_TOKEN,
    // Local file only: if another process (a script, the tests) is writing
    // at this moment, wait up to 5 s instead of failing with SQLITE_BUSY.
    // Turso ignores this.
    timeout: 5000,
  },
  schema,
});

// A database transaction: the `tx` inside db.transaction(async (tx) => ...)
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
// Helpers that may run inside OR outside a transaction accept either one
export type DbOrTx = typeof db | Tx;
