import { z } from "zod";
import { ApiError, ok } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { financeSummary } from "@/lib/finance/portfolio";

const periodInput = z.object({ from: z.iso.date(), to: z.iso.date() })
  .refine(({ from, to }) => from >= "0001-01-01" && from <= to);

export const GET = authenticatedApi(async (request, { user }) => {
  const params = new URL(request.url).searchParams;
  const custom = params.has("from") || params.has("to");
  const parsed = periodInput.safeParse({ from: params.get("from"), to: params.get("to") });
  if (custom && !parsed.success) {
    throw new ApiError(422, "INVALID_PERIOD", "Isi tanggal awal dan akhir dengan urutan yang benar.");
  }
  return withUserDatabase(user, async (client) => {
    const { rows: [profile] } = await client.query(
      "SELECT display_name, onboarding_completed_at FROM public.profiles WHERE user_id = $1", [user.id],
    );
    const summary = await financeSummary(client, user.id, custom ? parsed.data : undefined);
    const { rows: accounts } = await client.query(
      `SELECT a.id, a.name, a.kind, a.opening_balance_idr, a.archived_at,
         EXISTS (SELECT 1 FROM public.transactions t WHERE t.user_id = a.user_id AND t.account_id = a.id) AS has_transactions,
         (a.opening_balance_idr + coalesce(totals.balance, 0))::float8 AS balance_idr,
         coalesce(totals.movement, 0)::float8 AS movement_idr
       FROM public.accounts a
       LEFT JOIN LATERAL (
         SELECT sum(delta) AS balance, sum(delta) FILTER (WHERE occurred_on >= $2) AS movement
         FROM (
           SELECT occurred_on, CASE kind WHEN 'income' THEN amount_idr ELSE -amount_idr END AS delta
           FROM public.transactions
           WHERE user_id = a.user_id AND account_id = a.id AND kind <> 'investment_pending' AND occurred_on <= $3
         ) movements
       ) totals ON true
       WHERE a.user_id = $1 AND lower(btrim(a.name)) <> 'alokasi investasi' ORDER BY a.name`,
      [user.id, summary.start, summary.through],
    );
    const { rows: allocations } = await client.query<{ asset_id: string; name: string; amount_idr: number }>(
      `SELECT a.id AS asset_id, a.name, sum(t.amount_idr)::float8 AS amount_idr
       FROM public.transactions t
       JOIN public.assets a ON a.user_id = t.user_id AND a.id = t.asset_id
       WHERE t.user_id = $1 AND t.kind = 'investment' AND t.occurred_on BETWEEN $2 AND $3
       GROUP BY a.id, a.name
       ORDER BY amount_idr DESC, a.name, a.id`,
      [user.id, summary.start, summary.through],
    );
    return ok({ profile, summary, allocations, accounts: accounts.map((account) => ({ ...account, opening_balance_idr: Number(account.opening_balance_idr) })) });
  });
});
