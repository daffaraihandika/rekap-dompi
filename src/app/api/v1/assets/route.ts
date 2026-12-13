import { z } from "zod";
import { ApiError, ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { lockFinance } from "@/lib/finance/accounts";
import { financeSummary } from "@/lib/finance/portfolio";

const valuation = { date: z.iso.date(), value: z.number().int().min(0).max(1e12) };
const assetInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(80), ...valuation }),
  z.object({ action: z.literal("value"), id: z.uuid(), ...valuation }),
  z.object({ action: z.literal("archive"), id: z.uuid(), archived: z.boolean() }),
]);

export const GET = authenticatedApi(async (_request, { user }) =>
  withUserDatabase(user, async (client) => ok(await financeSummary(client, user.id))));

export const POST = authenticatedApi(async (request, { user }) => {
  const input = await readJson(request, assetInput);
  return withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    if (input.action === "archive") {
      const result = await client.query(
        `UPDATE public.assets SET archived_at = CASE WHEN $3 THEN coalesce(archived_at, now()) ELSE NULL END
         WHERE user_id = $1 AND id = $2`,
        [user.id, input.id, input.archived],
      );
      if (!result.rowCount) throw new ApiError(404, "ASSET_NOT_FOUND", "Aset tidak ditemukan.");
      return ok({ saved: true });
    }
    const { rows: [profile] } = await client.query(
      "SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM public.profiles WHERE user_id = $1", [user.id],
    );
    if (input.date > profile.today) throw new ApiError(422, "FUTURE_VALUATION", "Tanggal penilaian tidak boleh setelah hari ini.");
    let assetId;
    if (input.action === "create") {
      const { rows: [asset] } = await client.query<{ id: string }>(
        "INSERT INTO public.assets (user_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id",
        [user.id, input.name],
      );
      if (!asset) throw new ApiError(409, "ASSET_EXISTS", "Nama aset sudah dipakai.");
      assetId = asset.id;
    } else {
      assetId = input.id;
    }
    const saved = await client.query(
      `INSERT INTO public.asset_valuations (user_id, asset_id, valued_on, value_idr)
       SELECT user_id, id, $3, $4 FROM public.assets WHERE user_id = $1 AND id = $2
       ON CONFLICT (user_id, asset_id, valued_on) DO UPDATE SET value_idr = excluded.value_idr`,
      [user.id, assetId, input.date, input.value],
    );
    if (!saved.rowCount) throw new ApiError(404, "ASSET_NOT_FOUND", "Aset tidak ditemukan.");
    return input.action === "create" ? ok({ id: assetId }, 201) : ok({ saved: true });
  });
});

export const DELETE = authenticatedApi(async (request, { user }) => {
  const { id } = await readJson(request, z.object({ id: z.uuid() }));
  return withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    const result = await client.query(
      `DELETE FROM public.assets a WHERE a.user_id = $1 AND a.id = $2
       AND NOT EXISTS (
         SELECT 1 FROM public.transactions t WHERE t.user_id = a.user_id AND t.asset_id = a.id
       )`, [user.id, id],
    );
    if (result.rowCount) return ok({ deleted: true });
    const asset = await client.query("SELECT 1 FROM public.assets WHERE user_id = $1 AND id = $2", [user.id, id]);
    if (!asset.rowCount) throw new ApiError(404, "ASSET_NOT_FOUND", "Aset tidak ditemukan.");
    throw new ApiError(409, "ASSET_HAS_TRANSACTIONS", "Aset masih terkait transaksi. Arsipkan untuk menyimpan riwayatnya.");
  });
});
