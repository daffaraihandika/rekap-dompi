import "server-only";
import type { PoolClient } from "pg";

export async function listAssets(client: PoolClient, userId: string) {
  const { rows } = await client.query<{
    id: string; name: string; value_idr: number | null; valued_on: string | null; allocation_idr: number;
    archived_at: string | null; has_transactions: boolean;
  }>(
    `SELECT a.id, a.name,
       CASE WHEN v.value_idr IS NULL AND allocations.total IS NULL THEN NULL
         ELSE (coalesce(v.value_idr, 0) + coalesce(allocations.total, 0))::float8 END AS value_idr,
       coalesce(allocations.total, 0)::float8 AS allocation_idr, v.valued_on::text, a.archived_at::text,
       EXISTS (SELECT 1 FROM public.transactions t WHERE t.user_id = a.user_id AND t.asset_id = a.id) AS has_transactions
     FROM public.assets a
     JOIN public.profiles p ON p.user_id = a.user_id
     LEFT JOIN LATERAL (
       SELECT value_idr, valued_on, recorded_order FROM public.asset_valuations
       WHERE user_id = a.user_id AND asset_id = a.id ORDER BY valued_on DESC LIMIT 1
     ) v ON true
     LEFT JOIN LATERAL (
       SELECT sum(t.amount_idr) AS total FROM public.transactions t
       WHERE t.user_id = a.user_id AND t.asset_id = a.id AND t.kind = 'investment'
         AND t.occurred_on <= (now() AT TIME ZONE p.time_zone)::date
         AND (v.valued_on IS NULL OR (t.occurred_on, t.allocation_order) > (v.valued_on, v.recorded_order))
     ) allocations ON true
     WHERE a.user_id = $1 ORDER BY a.archived_at IS NOT NULL, a.name, a.id`, [userId],
  );
  return rows;
}

export async function saveAssetValuation(client: PoolClient, userId: string, assetId: string, date: string, value: number) {
  return client.query(
    `INSERT INTO public.asset_valuations (user_id, asset_id, valued_on, value_idr)
     SELECT user_id, id, $3, $4 FROM public.assets WHERE user_id = $1 AND id = $2
     ON CONFLICT (user_id, asset_id, valued_on) DO UPDATE
       SET value_idr = excluded.value_idr, recorded_order = excluded.recorded_order`,
    [userId, assetId, date, value],
  );
}

function periodBoundary(today: string, startDay: number, offset: number) {
  const [year, month] = today.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + offset, 0));
  last.setUTCDate(Math.min(startDay, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

export function financePeriod(today: string, day: number) {
  const offset = today < periodBoundary(today, day, 0) ? -1 : 0;
  return { start: periodBoundary(today, day, offset), end: periodBoundary(today, day, offset + 1) };
}

export async function financeSummary(client: PoolClient, userId: string, range?: { from: string; to: string }) {
  const { rows: [profile] } = await client.query<{ today: string; period_start_day: number }>(
    "SELECT (now() AT TIME ZONE time_zone)::date::text AS today, period_start_day FROM public.profiles WHERE user_id = $1",
    [userId],
  );
  const { today, period_start_day: day } = profile;
  const current = financePeriod(today, day);
  const start = range?.from ?? current.start;
  const until = range?.to ?? new Date(Date.parse(current.end) - 86_400_000).toISOString().slice(0, 10);
  const end = range ? new Date(Date.parse(until) + 86_400_000).toISOString().split("T")[0] : current.end;
  const through = until < today ? until : today;
  const { rows: [totals] } = await client.query<{
    cash: number; income: number; expense: number; allocation: number; pendingAllocation: number; pending: number;
  }>(
    `SELECT
       (SELECT coalesce(sum(opening_balance_idr), 0) FROM public.accounts
        WHERE user_id = $1 AND lower(btrim(name)) <> 'alokasi investasi')::float8
       + coalesce(sum(CASE WHEN kind = 'income' THEN amount_idr
           WHEN kind IN ('expense', 'investment', 'investment_pending') THEN -amount_idr ELSE 0 END)
           FILTER (WHERE occurred_on <= $3), 0)::float8 AS cash,
       coalesce(sum(amount_idr) FILTER (WHERE kind = 'income' AND occurred_on BETWEEN $2 AND $3), 0)::float8 AS income,
       coalesce(sum(amount_idr) FILTER (WHERE kind = 'expense' AND occurred_on BETWEEN $2 AND $3), 0)::float8 AS expense,
       coalesce(sum(amount_idr) FILTER (WHERE kind IN ('investment', 'investment_pending')
         AND occurred_on BETWEEN $2 AND $3), 0)::float8 AS allocation,
       coalesce(sum(amount_idr) FILTER (WHERE kind = 'investment_pending'
         AND occurred_on BETWEEN $2 AND $3), 0)::float8 AS "pendingAllocation",
       count(*) FILTER (WHERE kind = 'investment_pending')::int AS pending
     FROM public.transactions WHERE user_id = $1`,
    [userId, start, through],
  );
  const assets = await listAssets(client, userId);
  const investment = assets.reduce((sum, asset) => sum + (asset.value_idr ?? 0), 0);
  const total = totals.cash + investment;
  const surplus = totals.income - totals.expense;
  const remaining = surplus - totals.allocation;
  return { ...totals, today, start, end, until, through, surplus, remaining, investment, total, assets, missing: assets.filter((asset) => asset.value_idr === null).length };
}
