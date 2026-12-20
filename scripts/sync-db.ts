import { dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { loadEnvConfig } from "@next/env";
import pg from "pg";
import { applyAccess, prepareRole } from "../src/db/access";
import { databaseConnection } from "../src/db/connection";

export async function syncDatabase(client: pg.Client) {
  // Initialize the role in a committed transaction so the CLI can see it.
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '60s'");
    await client.query("SELECT pg_advisory_xact_lock(1919249264, 1835624306)");
    await prepareRole(client);
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '60s'");
    // Serialize runners while the CLI uses its own database connection.
    await client.query("SELECT pg_advisory_xact_lock(1919249264, 1835624306)");
    await new Promise<void>((done, reject) => {
      const binary = resolve(dirname(require.resolve("drizzle-kit/api")), "bin.cjs");
      const child = spawn(process.execPath, [binary, "push", "--config=drizzle.config.ts"], {
        cwd: resolve(__dirname, ".."), stdio: ["inherit", "pipe", "pipe"], env: process.env,
      });
      let errors = "";
      let output = "";
      child.stdout?.on("data", (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-65536);
        process.stdout.write(chunk);
      });
      child.stderr?.on("data", (chunk: Buffer) => { errors += chunk.toString(); });
      child.once("error", reject);
      child.once("close", (code) => {
        // The CLI can exit 0 on a SQL error or cancelled confirmation.
        if (code !== 0 || /error:|Error|failed/i.test(errors) || !/No changes detected|Changes applied/.test(output)) {
          reject(new Error(`Drizzle push gagal (${code}): ${errors.split("\n")[0] ?? "periksa model"}`));
        } else done();
      });
    });
    await applyAccess(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function main() {
  loadEnvConfig(resolve(__dirname, ".."), process.env.npm_lifecycle_event === "predev");
  if (!process.env.DATABASE_URL) throw new Error("Isi DATABASE_URL pada .env.local atau environment server.");
  const client = new pg.Client({ ...databaseConnection(), connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    await syncDatabase(client);
    console.log("[database] Skema model dan izin akses sudah disinkronkan.");
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const code = (error as { code?: string }).code;
    const message = error instanceof Error ? error.message.split("\n")[0]
      .replace(/postgres(?:ql)?:\/\/\S+/gi, "[connection redacted]") : "Unknown error";
    console.error(`[database] Sinkronisasi gagal${code ? ` (${code})` : ""}: ${message}`);
    process.exitCode = 1;
  });
}
