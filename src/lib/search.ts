// SQL helper for "contains this text" searches (case-insensitive for
// English letters in SQLite). % and _ typed by the user match literally.
import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { likePattern } from "./url";

export function contains(column: AnySQLiteColumn | SQL, text: string) {
  return sql`${column} like ${likePattern(text)} escape '\\'`;
}
