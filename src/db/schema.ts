import { sql } from "drizzle-orm";
import {
  bigint, boolean, check, date, foreignKey, index, integer, jsonb,
  pgPolicy, pgRole, pgSequence, pgTable, primaryKey, smallint, text,
  timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole, authUsers } from "drizzle-orm/supabase";

const backend = pgRole("rekap_dompi_backend").existing();
const owner = sql`user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid`;
const ownsRows = () => pgPolicy("backend_owns_rows", { for: "all", to: backend, using: owner, withCheck: owner });
const readsRows = () => pgPolicy("read_own_rows", {
  for: "select", to: authenticatedRole, using: sql`(select auth.uid()) = user_id`,
});
const time = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "bigint" });

export const assetValueEventOrder = pgSequence("asset_value_event_order");

export const profiles = pgTable("profiles", {
  userId: uuid("user_id").primaryKey().references(() => authUsers.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  timeZone: text("time_zone").notNull().default("Asia/Jakarta"),
  periodStartDay: smallint("period_start_day").notNull().default(1),
  onboardingCompletedAt: time("onboarding_completed_at"),
}, (t) => [
  check("profiles_display_name_check", sql`char_length(${t.displayName}) between 1 and 80`),
  check("profiles_period_start_day_check", sql`${t.periodStartDay} between 1 and 31`),
  ownsRows(), readsRows(),
]).enableRLS();

export const accounts = pgTable("accounts", {
  // Keep composite-key column order aligned with the physical table order
  // so Drizzle Kit's PostgreSQL introspection produces a stable schema.
  userId: uuid("user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  openingBalanceIdr: money("opening_balance_idr").notNull(),
  archivedAt: time("archived_at"),
}, (t) => [
  unique("accounts_user_id_name_key").on(t.userId, t.name),
  unique("accounts_user_id_id_key").on(t.userId, t.id),
  check("accounts_name_check", sql`char_length(btrim(${t.name})) between 1 and 80`),
  check("accounts_kind_check", sql`${t.kind} in ('cash', 'bank', 'ewallet', 'other')`),
  check("accounts_opening_balance_idr_check", sql`${t.openingBalanceIdr} between -1000000000000 and 1000000000000`),
  ownsRows(), readsRows(),
]).enableRLS();

export const assets = pgTable("assets", {
  userId: uuid("user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  archivedAt: time("archived_at"),
}, (t) => [
  unique("assets_user_id_id_key").on(t.userId, t.id),
  // Kit marks every column of a mixed expression index as an expression.
  uniqueIndex("assets_user_name_idx").on(sql`user_id`, sql`lower(btrim(name))`),
  check("assets_name_check", sql`char_length(btrim(${t.name})) between 1 and 80`),
  ownsRows(),
]).enableRLS();

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  accountId: uuid("account_id"),
  assetId: uuid("asset_id"),
  kind: text("kind").notNull(),
  occurredOn: date("occurred_on").notNull(),
  amountIdr: money("amount_idr").notNull(),
  note: text("note").notNull(),
  allocationOrder: money("allocation_order").notNull().default(sql`nextval('asset_value_event_order'::regclass)`),
}, (t) => [
  foreignKey({ name: "transactions_user_id_account_id_fkey", columns: [t.userId, t.accountId], foreignColumns: [accounts.userId, accounts.id] }),
  foreignKey({ name: "transactions_user_id_asset_id_fkey", columns: [t.userId, t.assetId], foreignColumns: [assets.userId, assets.id] }),
  check("transactions_amount_idr_check", sql`${t.amountIdr} between 1 and 1000000000000`),
  check("transactions_note_check", sql`char_length(${t.note}) <= 255`),
  check("transactions_kind_and_links_check", sql`
    (${t.kind} in ('income', 'expense') and ${t.accountId} is not null and ${t.assetId} is null)
    or (${t.kind} = 'investment' and ${t.accountId} is not null and ${t.assetId} is not null)
    or (${t.kind} = 'investment_pending' and ${t.assetId} is null)
  `),
  index("transactions_user_account_idx").on(t.userId, t.accountId),
  index("transactions_user_asset_idx").on(t.userId, t.assetId).where(sql`${t.assetId} is not null`),
  index("transactions_user_history_idx").on(t.userId, t.occurredOn.desc(), t.id.desc()),
  ownsRows(), readsRows(),
]).enableRLS();

export const assetValuations = pgTable("asset_valuations", {
  userId: uuid("user_id").notNull(),
  assetId: uuid("asset_id").notNull(),
  valuedOn: date("valued_on").notNull(),
  valueIdr: money("value_idr").notNull(),
  recordedOrder: money("recorded_order").notNull().default(sql`nextval('asset_value_event_order'::regclass)`),
}, (t) => [
  primaryKey({ columns: [t.userId, t.assetId, t.valuedOn] }),
  foreignKey({ columns: [t.userId, t.assetId], foreignColumns: [assets.userId, assets.id] }).onDelete("cascade"),
  check("asset_valuations_value_idr_check", sql`${t.valueIdr} between 0 and 1000000000000`),
  ownsRows(),
]).enableRLS();

export const onboardingImports = pgTable("onboarding_imports", {
  userId: uuid("user_id").notNull().references(() => profiles.userId, { onDelete: "cascade" }),
  fingerprint: text("fingerprint").notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.fingerprint] }),
  check("onboarding_imports_fingerprint_check", sql`${t.fingerprint} ~ '^[a-f0-9]{64}$'`),
  ownsRows(),
]).enableRLS();

export const googleSheetConnections = pgTable("google_sheet_connections", {
  userId: uuid("user_id").primaryKey().references(() => profiles.userId, { onDelete: "cascade" }),
  credential: text("credential").notNull(),
  spreadsheetId: text("spreadsheet_id").unique(),
  title: text("title"),
  templateId: integer("template_id"),
  periods: jsonb("periods").notNull().default({}),
  active: boolean("active").notNull().default(false),
  lastSyncedAt: time("last_synced_at"),
}, () => [ownsRows()]).enableRLS();

export const googleSheetJobs = pgTable("google_sheet_jobs", {
  userId: uuid("user_id").notNull().references(() => googleSheetConnections.userId, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id").notNull(),
  revision: uuid("revision").notNull().defaultRandom(),
  queuedAt: time("queued_at").notNull().defaultNow(),
  nextAttemptAt: time("next_attempt_at").notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  status: text("status").notNull().default("pending"),
  error: text("error"),
  allowInsert: boolean("allow_insert").notNull().default(false),
  source: jsonb("source"),
}, (t) => [
  primaryKey({ columns: [t.userId, t.transactionId] }),
  check("google_sheet_jobs_status_check", sql`${t.status} in ('pending', 'review')`),
  index("google_sheet_jobs_ready_idx").on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
  ownsRows(),
]).enableRLS();

export const googleSheetRows = pgTable("google_sheet_rows", {
  userId: uuid("user_id").notNull().references(() => googleSheetConnections.userId, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id").notNull(),
  sheetId: integer("sheet_id").notNull(),
  snapshot: jsonb("snapshot").notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.transactionId] }), ownsRows()]).enableRLS();
