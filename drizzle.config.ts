import { defineConfig } from "drizzle-kit";
import { loadEnvConfig } from "@next/env";
import { tableNames } from "./src/db/access";

loadEnvConfig(process.cwd(), process.env.npm_lifecycle_event === "predev");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL belum diisi.");

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  dbCredentials: { url: process.env.DATABASE_URL },
  schemaFilter: ["public"],
  tablesFilter: tableNames,
});
