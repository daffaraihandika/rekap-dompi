import { getTableColumns, getTableName, is } from "drizzle-orm";
import { getTableConfig, PgDialect, PgTable } from "drizzle-orm/pg-core";
import type { Client } from "pg";
import * as schema from "./schema";

// Current privileges, rather than a history of schema changes.
const access = [
  { table: schema.profiles, grants: "SELECT, INSERT", update: ["onboarding_completed_at", "period_start_day"], read: true },
  { table: schema.accounts, grants: "SELECT, INSERT, UPDATE, DELETE", read: true },
  { table: schema.transactions, grants: "SELECT, INSERT, UPDATE, DELETE", read: true },
  { table: schema.onboardingImports, grants: "SELECT, INSERT, DELETE" },
  { table: schema.assets, grants: "SELECT, INSERT, DELETE", update: ["archived_at"] },
  { table: schema.assetValuations, grants: "SELECT, INSERT, UPDATE" },
  { table: schema.googleSheetConnections, grants: "SELECT, INSERT, UPDATE, DELETE" },
  { table: schema.googleSheetJobs, grants: "SELECT, INSERT, UPDATE, DELETE" },
  { table: schema.googleSheetRows, grants: "SELECT, INSERT, UPDATE, DELETE" },
];

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
export const tableNames = Object.values(schema).filter((value) => is(value, PgTable)).map(getTableName);

export async function prepareRole(client: Client) {
  await client.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rekap_dompi_backend') THEN
        CREATE ROLE rekap_dompi_backend NOLOGIN;
      END IF;
    END $$;
    GRANT rekap_dompi_backend TO postgres;
    GRANT USAGE ON SCHEMA public TO rekap_dompi_backend;
  `);
}

export async function applyAccess(client: Client) {
  const statements: string[] = [];
  const dialect = new PgDialect();
  for (const rule of access) {
    const table = `public.${quote(getTableName(rule.table))}`;
    const columns = Object.values(getTableColumns(rule.table)).map((column) => quote(column.name)).join(", ");
    statements.push(
      `REVOKE ALL ON TABLE ${table} FROM PUBLIC, anon, authenticated, rekap_dompi_backend`,
      `REVOKE SELECT (${columns}), INSERT (${columns}), UPDATE (${columns}), REFERENCES (${columns}) ON ${table} FROM PUBLIC, anon, authenticated, rekap_dompi_backend`,
      `GRANT ${rule.grants} ON ${table} TO rekap_dompi_backend`,
    );
    if (rule.update) statements.push(`GRANT UPDATE (${rule.update.map(quote).join(", ")}) ON ${table} TO rekap_dompi_backend`);
    if (rule.read) statements.push(`GRANT SELECT ON ${table} TO authenticated`);
    // Drizzle push omits policy predicates; always apply them from the model.
    for (const policy of getTableConfig(rule.table).policies) {
      const using = policy.using ? ` USING (${dialect.sqlToQuery(policy.using).sql})` : "";
      const withCheck = policy.withCheck ? ` WITH CHECK (${dialect.sqlToQuery(policy.withCheck).sql})` : "";
      statements.push(`ALTER POLICY ${quote(policy.name)} ON ${table}${using}${withCheck}`);
    }
  }
  statements.push(
    "REVOKE ALL ON SEQUENCE public.asset_value_event_order FROM PUBLIC, anon, authenticated, rekap_dompi_backend",
    "GRANT USAGE ON SEQUENCE public.asset_value_event_order TO rekap_dompi_backend",
    // Drizzle does not currently model deferred foreign keys.
    "ALTER TABLE public.transactions ALTER CONSTRAINT transactions_user_id_account_id_fkey DEFERRABLE INITIALLY DEFERRED",
  );
  await client.query(statements.join(";\n"));
}
