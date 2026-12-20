import { defineConfig } from "drizzle-kit";
import { loadEnvConfig } from "@next/env";
import { tableNames } from "./src/db/access";
import { databaseConnection } from "./src/db/connection";

loadEnvConfig(process.cwd(), process.env.npm_lifecycle_event === "predev");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL belum diisi.");
const connection = databaseConnection();

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  dbCredentials: { url: connection.connectionString, ...("ssl" in connection ? { ssl: connection.ssl } : {}) },
  schemaFilter: ["public"],
  tablesFilter: tableNames,
});
