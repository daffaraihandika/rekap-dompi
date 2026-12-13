import "server-only";
import type { PoolClient } from "pg";

export async function saveFinanceTransaction(client: PoolClient, userId: string, input: {
  id?: string; kind: string; accountId: string | null; assetId: string | null; date: string; amount: number | string; note: string;
}) {
  const values = [userId, input.kind, input.accountId, input.assetId, input.date, input.amount, input.note];
  if (input.id) {
    await client.query(
      `UPDATE public.transactions SET kind = $2, account_id = $3, asset_id = $4, occurred_on = $5, amount_idr = $6, note = $7,
         allocation_order = CASE
           WHEN $2 = 'investment' AND kind <> 'investment_pending'
             AND (kind <> 'investment' OR asset_id IS DISTINCT FROM $4 OR occurred_on <> $5)
           THEN nextval('public.asset_value_event_order') ELSE allocation_order END
       WHERE user_id = $1 AND id = $8`, [...values, input.id],
    );
    return input.id;
  }
  const { rows: [created] } = await client.query<{ id: string }>(
    `INSERT INTO public.transactions (user_id, kind, account_id, asset_id, occurred_on, amount_idr, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, values,
  );
  return created.id;
}
