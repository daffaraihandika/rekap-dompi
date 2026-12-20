import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { tableNames } from "../src/db/access";
import { databaseConnection } from "../src/db/connection";

async function transaction(run: (client: pg.Client) => Promise<void>) {
  assert.ok(process.env.DATABASE_URL, "Set DATABASE_URL before running integration tests.");
  const client = new pg.Client({ ...databaseConnection(), connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    await client.query("BEGIN");
    await run(client);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
}

test("model tables retain RLS and private data is inaccessible to API roles", () => transaction(async (client) => {
  const { rows } = await client.query("SELECT relname FROM pg_class JOIN pg_namespace n ON n.oid = relnamespace WHERE n.nspname = 'public' AND relrowsecurity AND relname = ANY($1)", [tableNames]);
  assert.equal(rows.length, tableNames.length);
  const { rows: [privilege] } = await client.query("SELECT has_table_privilege('authenticated', 'public.google_sheet_connections', 'SELECT') AS credential_access, has_table_privilege('anon', 'public.transactions', 'SELECT') AS anonymous_access");
  assert.equal(privilege.credential_access, false);
  assert.equal(privilege.anonymous_access, false);
  const { rows: [history] } = await client.query("SELECT to_regclass('rekap_dompi_internal.migrations') AS history");
  assert.equal(history.history, null);
}));

test("backend can write its own finance data and RLS hides other users", () => transaction(async (client) => {
  const user = randomUUID(), other = randomUUID();
  await client.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [user, other]);
  await client.query("INSERT INTO public.profiles (user_id, display_name) VALUES ($1, 'Owner'), ($2, 'Other')", [user, other]);
  await client.query("SET LOCAL ROLE rekap_dompi_backend");
  await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
  const { rows } = await client.query("SELECT user_id FROM public.profiles");
  assert.deepEqual(rows.map((row) => row.user_id), [user]);
  const { rows: [account] } = await client.query("INSERT INTO public.accounts (user_id, name, kind, opening_balance_idr) VALUES ($1, 'Test', 'cash', 0) RETURNING id", [user]);
  await client.query("INSERT INTO public.transactions (user_id, account_id, kind, occurred_on, amount_idr, note) VALUES ($1, $2, 'income', current_date, 100, '')", [user, account.id]);
  await client.query("INSERT INTO public.onboarding_imports VALUES ($1, $2)", [user, "a".repeat(64)]);
  await client.query("DELETE FROM public.onboarding_imports WHERE user_id = $1", [user]);
  await client.query("UPDATE public.profiles SET onboarding_completed_at = now() WHERE user_id = $1", [user]);
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  await client.query("SAVEPOINT denied_write");
  await assert.rejects(client.query("INSERT INTO public.accounts (user_id, name, kind, opening_balance_idr) VALUES ($1, 'Forbidden', 'cash', 0)", [other]), { code: "42501" });
  await client.query("ROLLBACK TO SAVEPOINT denied_write");
  await client.query("SAVEPOINT denied_column");
  await assert.rejects(client.query("UPDATE public.profiles SET time_zone = 'UTC' WHERE user_id = $1", [user]), { code: "42501" });
  await client.query("ROLLBACK TO SAVEPOINT denied_column");
}));

test("financial constraints and shared sequence are enforced", () => transaction(async (client) => {
  const user = randomUUID();
  await client.query("INSERT INTO auth.users (id) VALUES ($1)", [user]);
  await client.query("INSERT INTO public.profiles (user_id, display_name) VALUES ($1, 'Test')", [user]);
  const { rows: [asset] } = await client.query("INSERT INTO public.assets (user_id, name) VALUES ($1, 'Asset') RETURNING id", [user]);
  const { rows: [valuation] } = await client.query("INSERT INTO public.asset_valuations (user_id, asset_id, valued_on, value_idr) VALUES ($1, $2, current_date, 100) RETURNING recorded_order", [user, asset.id]);
  assert.ok(BigInt(valuation.recorded_order) > 0n);
  await client.query("SAVEPOINT invalid_links");
  await assert.rejects(client.query("INSERT INTO public.transactions (user_id, kind, occurred_on, amount_idr, note) VALUES ($1, 'income', current_date, 100, '')", [user]), { code: "23514" });
  await client.query("ROLLBACK TO SAVEPOINT invalid_links");
  await client.query("SAVEPOINT invalid_value");
  await assert.rejects(client.query("INSERT INTO public.asset_valuations (user_id, asset_id, valued_on, value_idr) VALUES ($1, $2, current_date + 1, -1)", [user, asset.id]), { code: "23514" });
  await client.query("ROLLBACK TO SAVEPOINT invalid_value");
}));
