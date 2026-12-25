// Settings for drizzle-kit, the tool that creates and runs migrations.
import "dotenv/config";
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts", // where our tables are defined
  out: "./drizzle", // where generated SQL migration files go
  dialect: "turso", // libSQL / SQLite (works for local files and Turso cloud)
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "file:local.db",
    authToken: process.env.DATABASE_AUTH_TOKEN,
  },
});
