import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError, ok } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { lockFinance } from "@/lib/finance/accounts";
import { excelBytes, parseAssetWorkbook } from "@/lib/onboarding/workbook";

const selectionSchema = z.array(z.number().int().min(0).max(99)).min(1).max(100);

export const POST = authenticatedApi(async (request, { user }) => {
  const dateResult = z.iso.date().safeParse(new URL(request.url).searchParams.get("date"));
  if (!dateResult.success) throw new ApiError(422, "INVALID_VALUATION_DATE", "Pilih tanggal penilaian.");
  const date = dateResult.data;
  const bytes = await excelBytes(request);
  const candidates = await parseAssetWorkbook(bytes);
  const previewToken = request.headers.get("x-asset-preview");

  return withUserDatabase(user, async (client) => {
    if (previewToken) await lockFinance(client, user.id);
    const { rows: [profile] } = await client.query<{ today: string }>(
      "SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM public.profiles WHERE user_id = $1", [user.id],
    );
    if (date > profile.today) throw new ApiError(422, "FUTURE_VALUATION", "Tanggal penilaian tidak boleh setelah hari ini.");
    const { rows: assets } = await client.query<{ id: string; key: string; value: number | null }>(
      `SELECT a.id, lower(btrim(a.name)) AS key, v.value_idr::float8 AS value
       FROM public.assets a LEFT JOIN public.asset_valuations v
         ON v.user_id = a.user_id AND v.asset_id = a.id AND v.valued_on = $2
       WHERE a.user_id = $1`, [user.id, date],
    );
    const byName = new Map(assets.map((asset) => [asset.key, asset]));
    const rows = candidates.map((candidate) => {
      const asset = byName.get(candidate.name.toLowerCase());
      return { ...candidate, assetId: asset?.id ?? null, currentValue: asset?.value ?? null };
    });
    const digest = createHash("sha256").update(bytes).update(JSON.stringify([user.id, date, rows])).digest("hex");
    if (!previewToken) {
      return ok({ digest, rows: rows.map(({ name, value, currentValue }) => ({ name, value, currentValue })) });
    }
    if (previewToken !== digest) {
      throw new ApiError(409, "ASSET_PREVIEW_CHANGED", "File, tanggal, atau penilaian berubah. Muat ulang pratinjau.");
    }

    const selected = selectionSchema.safeParse((request.headers.get("x-asset-selection") ?? "")
      .split(",").filter(Boolean).map(Number));
    if (!selected.success || selected.data.some((index) => index >= rows.length)) {
      throw new ApiError(422, "ASSET_SELECTION_REQUIRED", "Pilih aset yang ingin diimpor.");
    }
    const chosen = [...new Set(selected.data)].map((index) => rows[index]);
    if (chosen.some((asset) => asset.currentValue !== null && asset.currentValue !== asset.value) &&
      request.headers.get("x-asset-replace") !== "true") {
      throw new ApiError(409, "ASSET_REPLACEMENT_REQUIRED", "Konfirmasi penggantian nilai pada tanggal ini.");
    }

    for (const asset of chosen) {
      if (asset.currentValue === asset.value) continue;
      let id = asset.assetId;
      if (!id) {
        const { rows: [created] } = await client.query<{ id: string }>(
          "INSERT INTO public.assets (user_id, name) VALUES ($1, $2) RETURNING id", [user.id, asset.name],
        );
        id = created.id;
      }
      await client.query(
        `INSERT INTO public.asset_valuations (user_id, asset_id, valued_on, value_idr) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, asset_id, valued_on) DO UPDATE SET value_idr = excluded.value_idr`,
        [user.id, id, date, asset.value],
      );
    }
    return ok({ count: chosen.length });
  });
});
