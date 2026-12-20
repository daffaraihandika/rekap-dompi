import "server-only";
import type { PoolClient } from "pg";
import type { Snapshot, Source } from "./layout";

export type Connection = {
  credential: string;
  spreadsheet_id: string | null;
  title: string | null;
  periods: Record<string, number>;
  active: boolean;
  last_synced_at: string | null;
};

export async function getConnection(client: PoolClient, userId: string, lock = false) {
  const { rows } = await client.query<Connection>(
    `SELECT * FROM public.google_sheet_connections WHERE user_id = $1 ${lock ? "FOR NO KEY UPDATE" : ""}`, [userId],
  );
  return rows[0];
}

export async function enqueueSheetTransaction(client: PoolClient, userId: string, id: string, allowInsert: boolean) {
  const queued = await client.query(
    `INSERT INTO public.google_sheet_jobs (user_id, transaction_id, allow_insert)
     SELECT user_id, $2, $3 FROM public.google_sheet_connections WHERE user_id = $1 AND spreadsheet_id IS NOT NULL
     ON CONFLICT (user_id, transaction_id) DO UPDATE SET
       revision = gen_random_uuid(), status = 'pending', error = NULL, attempts = 0, next_attempt_at = now(),
       allow_insert = google_sheet_jobs.allow_insert OR excluded.allow_insert,
       source = google_sheet_jobs.source || '{"apply":true}'::jsonb`,
    [userId, id, allowInsert],
  );
  return Boolean(queued.rowCount);
}

export type Transaction = { id: string; date: string; kind: string; note: string; amount: number; account: string };

export async function saveSheetSnapshots(client: PoolClient, userId: string, entries: {
  transactionId: string; sheetId: number; snapshot: Snapshot;
}[]) {
  await client.query(
    `INSERT INTO public.google_sheet_rows (user_id, transaction_id, sheet_id, snapshot)
     SELECT $1, r."transactionId", r."sheetId", r.snapshot
     FROM jsonb_to_recordset($2::jsonb) AS r("transactionId" uuid, "sheetId" integer, snapshot jsonb)
     ON CONFLICT (user_id, transaction_id) DO UPDATE SET sheet_id = excluded.sheet_id, snapshot = excluded.snapshot`,
    [userId, JSON.stringify(entries)],
  );
}

export async function enqueueSheetLink(client: PoolClient, userId: string, id: string, source: Source & { apply: boolean; intake?: boolean }) {
  await client.query(
    `INSERT INTO public.google_sheet_jobs (user_id, transaction_id, source) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, transaction_id) DO UPDATE SET source = excluded.source, revision = gen_random_uuid(),
       allow_insert = false, status = 'pending', attempts = 0, next_attempt_at = now(), error = NULL`,
    [userId, id, JSON.stringify(source)],
  );
}

export async function liveSheetTransactionKeys(client: PoolClient, userId: string, keys: string[]) {
  if (!keys.length) return new Set<string>();
  const { rows } = await client.query<{ key: string }>(
    `SELECT 'rekap_dompi_' || transaction_id::text AS key FROM (
       SELECT id AS transaction_id FROM public.transactions WHERE user_id = $1
       UNION ALL
       SELECT transaction_id FROM public.google_sheet_jobs WHERE user_id = $1
     ) owners WHERE 'rekap_dompi_' || transaction_id::text = ANY($2::text[])`,
    [userId, keys],
  );
  return new Set(rows.map(({ key }) => key));
}

export async function sheetTransactions(client: PoolClient, userId: string, id?: string) {
  const { rows } = await client.query<Transaction>(
    `SELECT t.id, t.occurred_on::text AS date, t.kind, t.note, t.amount_idr::float8 AS amount,
       coalesce(a.name, CASE WHEN t.kind = 'investment_pending' THEN 'Alokasi Investasi' ELSE '' END) AS account
     FROM public.transactions t LEFT JOIN public.accounts a ON a.user_id = t.user_id AND a.id = t.account_id
     WHERE t.user_id = $1 AND ($2::uuid IS NULL OR t.id = $2)
     ORDER BY t.occurred_on DESC, t.id`, [userId, id ?? null],
  );
  return rows;
}
