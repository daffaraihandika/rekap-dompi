import "server-only";
import type { PoolClient } from "pg";

export type Connection = {
  credential: string;
  spreadsheet_id: string | null;
  title: string | null;
  template_id: number | null;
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
  await client.query(
    `INSERT INTO public.google_sheet_jobs (user_id, transaction_id, allow_insert)
     SELECT user_id, $2, $3 FROM public.google_sheet_connections WHERE user_id = $1 AND active
     ON CONFLICT (user_id, transaction_id) DO UPDATE SET
       revision = gen_random_uuid(), status = 'pending', error = NULL, attempts = 0, next_attempt_at = now(),
       allow_insert = google_sheet_jobs.allow_insert OR excluded.allow_insert,
       source = google_sheet_jobs.source || '{"apply":true}'::jsonb`,
    [userId, id, allowInsert],
  );
}

export type Transaction = { id: string; date: string; kind: string; note: string; amount: number; account: string };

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
