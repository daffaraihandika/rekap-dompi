import { z } from "zod";
import { ApiError, ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { lockFinance } from "@/lib/finance/accounts";
import { listAssets } from "@/lib/finance/portfolio";
import { saveFinanceTransaction } from "@/lib/finance/transactions";
import { enqueueSheetTransaction } from "@/lib/sheets/store";
import { scheduleSheetSync } from "@/lib/sheets/schedule";

export const maxDuration = 60;

const kinds = ["income", "expense", "investment", "investment_pending"] as const;
const transactionFields = z.object({
  id: z.uuid().optional(),
  kind: z.enum(["income", "expense", "investment"]),
  accountId: z.uuid(),
  assetId: z.uuid().optional(),
  date: z.iso.date(),
  amount: z.number().int().min(1).max(1e12),
  note: z.string().trim().max(255),
});
const investmentRequired = (input: z.infer<typeof transactionFields>) => input.kind !== "investment" || !!input.assetId;
const investmentError = { message: "Pilih aset tujuan.", path: ["assetId"] };
const transactionInput = transactionFields.refine(investmentRequired, investmentError);
const createInput = transactionFields.omit({ id: true }).strict().refine(investmentRequired, investmentError);
const saveInput = z.union([transactionInput, z.object({ transactions: z.array(createInput).min(1).max(50) })]);

const filters = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  account: z.uuid().optional(),
  kind: z.enum(kinds).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});

export const GET = authenticatedApi(async (request, { user }) => {
  const parsed = filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success || (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to)) {
    throw new ApiError(422, "INVALID_FILTER", "Periksa rentang tanggal dan filter.");
  }
  const { from, to, account, kind, page } = parsed.data;
  return withUserDatabase(user, async (client) => {
    const { rows } = await client.query(
      `SELECT t.id, t.kind, t.occurred_on::text, t.amount_idr::float8, t.note, t.account_id, t.asset_id,
         a.name AS account_name, s.name AS asset_name
       FROM public.transactions t
       LEFT JOIN public.accounts a ON a.user_id = t.user_id AND a.id = t.account_id
       LEFT JOIN public.assets s ON s.user_id = t.user_id AND s.id = t.asset_id
       WHERE t.user_id = $1 AND ($2::date IS NULL OR occurred_on >= $2)
         AND ($3::date IS NULL OR occurred_on <= $3) AND ($4::uuid IS NULL OR account_id = $4)
         AND (t.kind = $5::text OR ($5 IS NULL AND t.kind <> 'investment_pending'))
       ORDER BY occurred_on DESC, t.id DESC LIMIT 51 OFFSET $6`,
      [user.id, from ?? null, to ?? null, account ?? null, kind ?? null, (page - 1) * 50],
    );
    const { rows: accounts } = await client.query(
      `SELECT id, name, archived_at FROM public.accounts
       WHERE user_id = $1 AND lower(btrim(name)) <> 'alokasi investasi' ORDER BY name`, [user.id],
    );
    const assets = await listAssets(client, user.id);
    const { rows: [profile] } = await client.query(
      "SELECT (now() AT TIME ZONE time_zone)::date::text AS today FROM public.profiles WHERE user_id = $1", [user.id],
    );
    return ok({ rows: rows.slice(0, 50), hasMore: rows.length > 50, accounts, assets, today: profile.today });
  });
});

export const POST = authenticatedApi(async (request, { user }) => {
  const payload = await readJson(request, saveInput, 65536);
  const inputs: z.infer<typeof transactionInput>[] = "transactions" in payload ? payload.transactions : [payload];
  const syncIds = await withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    const queued: string[] = [];
    for (const [index, input] of inputs.entries()) {
      const rowMessage = (message: string) => inputs.length > 1 ? "Transaksi " + (index + 1) + " · " + message : message;
      let saved;
      if (input.id) {
        const result = await client.query("SELECT kind, account_id, asset_id, occurred_on::text, amount_idr FROM public.transactions WHERE user_id = $1 AND id = $2", [user.id, input.id]);
        saved = result.rows[0];
        if (!saved) throw new ApiError(404, "TRANSACTION_NOT_FOUND", "Transaksi tidak ditemukan.");
        if (saved.kind === "investment_pending" && input.kind !== "investment") {
          throw new ApiError(422, "ALLOCATION_REQUIRED", "Pilih akun sumber dan aset tujuan untuk alokasi ini.");
        }
      }
      const { rows: [account] } = await client.query(
        `SELECT archived_at FROM public.accounts WHERE user_id = $1 AND id = $2
         AND lower(btrim(name)) <> 'alokasi investasi'`, [user.id, input.accountId],
      );
      if (!account || (account.archived_at && saved?.account_id !== input.accountId)) {
        throw new ApiError(422, "INVALID_ACCOUNT", rowMessage("Pilih akun keuangan aktif."));
      }
      let note = input.note;
      if (input.kind === "investment") {
        const { rows: [asset] } = await client.query<{ name: string }>(
          "SELECT name FROM public.assets WHERE user_id = $1 AND id = $2 AND (archived_at IS NULL OR id = $3)",
          [user.id, input.assetId, saved?.asset_id ?? null],
        );
        if (!asset) throw new ApiError(422, "INVALID_ASSET", rowMessage("Pilih aset tujuan."));
        note = asset.name;
      }
      const history = saved?.kind === "investment_pending" ? saved : null;
      const id = await saveFinanceTransaction(client, user.id, {
        id: input.id, kind: input.kind, accountId: input.accountId,
        assetId: input.kind === "investment" ? input.assetId ?? null : null,
        date: history?.occurred_on ?? input.date, amount: history?.amount_idr ?? input.amount, note,
      });
      if (await enqueueSheetTransaction(client, user.id, id, !input.id)) queued.push(id);
    }
    return queued;
  });
  if (syncIds.length === 1) scheduleSheetSync(user.id, syncIds[0]);
  if (syncIds.length > 1) scheduleSheetSync(user.id, undefined, syncIds.length);
  return ok({ saved: true, count: inputs.length }, inputs[0].id ? 200 : 201);
});

export const DELETE = authenticatedApi(async (request, { user }) => {
  const { id } = await readJson(request, z.object({ id: z.uuid() }));
  const queued = await withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    const result = await client.query("DELETE FROM public.transactions WHERE user_id = $1 AND id = $2", [user.id, id]);
    if (!result.rowCount) throw new ApiError(404, "TRANSACTION_NOT_FOUND", "Transaksi tidak ditemukan.");
    return enqueueSheetTransaction(client, user.id, id, false);
  });
  if (queued) scheduleSheetSync(user.id, id);
  return ok({ deleted: true });
});
