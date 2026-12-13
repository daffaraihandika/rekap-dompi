import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError, ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { lockFinance } from "@/lib/finance/accounts";
import { financePeriod } from "@/lib/finance/portfolio";
import { google, googleAccess, googleConfig } from "@/lib/sheets/google";
import { addMetadata, assertTemplate, grid, removeMetadata, review, scan, transactionKey, workbook } from "@/lib/sheets/layout";
import { compareRows } from "@/lib/sheets/matching";
import { getConnection, sheetTransactions } from "@/lib/sheets/store";
import { receipt } from "@/lib/sheets/sync";

const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("picker") }),
  z.object({ action: z.literal("select"), id: z.string().regex(/^[\w-]{10,150}$/) }),
  z.object({ action: z.literal("configure"), template: z.number().int().nonnegative(),
    periodDay: z.number().int().min(1).max(31),
    periods: z.record(z.iso.date(), z.number().int().nonnegative()) }),
  z.object({ action: z.literal("preview") }),
  z.object({ action: z.literal("link"), digest: z.string().length(43) }),
  z.object({ action: z.literal("pair"), id: z.uuid(), sheetId: z.number().int().nonnegative(),
    row: z.number().int().min(1), snapshot: z.string().max(4096) }),
  z.object({ action: z.literal("activate") }),
  z.object({ action: z.literal("retry") }),
]);

export const maxDuration = 60;

export const GET = authenticatedApi(async (_request, { user }) => {
  try { googleConfig(); } catch { return ok({ available: false }); }
  return withUserDatabase(user, async (client) => {
    const connection = await getConnection(client, user.id);
    const { rows: jobs } = await client.query(
      `SELECT transaction_id AS id, status, error FROM public.google_sheet_jobs WHERE user_id = $1
       ORDER BY (status = 'review') DESC, queued_at LIMIT 100`, [user.id],
    );
    const { rows: [profile] } = await client.query("SELECT period_start_day FROM public.profiles WHERE user_id = $1", [user.id]);
    return ok({
      available: true, authorized: Boolean(connection), id: connection?.spreadsheet_id, title: connection?.title,
      template: connection?.template_id, periods: connection?.periods, active: connection?.active,
      lastSyncedAt: connection?.last_synced_at, jobs, periodStartDay: profile.period_start_day,
    });
  });
});

export const POST = authenticatedApi(async (request, { user }) => {
  const command = await readJson(request, input);
  return withUserDatabase(user, async (client) => {
    if (command.action !== "preview" && command.action !== "picker") await lockFinance(client, user.id);
    const connection = await getConnection(client, user.id, command.action !== "preview" && command.action !== "picker");
    if (!connection) throw new ApiError(409, "GOOGLE_AUTH_REQUIRED", "Hubungkan akun Google terlebih dahulu.");

    if (command.action === "retry") {
      await client.query(
        "UPDATE public.google_sheet_jobs SET status = 'pending', attempts = 0, next_attempt_at = now(), error = NULL WHERE user_id = $1",
        [user.id],
      );
      return ok({ saved: true });
    }

    const access = await googleAccess(connection.credential, user.id);
    if (command.action === "picker") {
      const { apiKey, projectNumber } = googleConfig();
      return ok({ access, apiKey, projectNumber });
    }

    if (command.action === "select") {
      if (connection.spreadsheet_id && connection.spreadsheet_id !== command.id) {
        throw review("Putuskan koneksi ke spreadsheet lama sebelum memilih file lain.");
      }
      const book = await workbook(access, command.id);
      const result = await client.query(
        `UPDATE public.google_sheet_connections SET spreadsheet_id = $2, title = $3
         WHERE user_id = $1 AND NOT EXISTS (
           SELECT 1 FROM public.google_sheet_connections WHERE spreadsheet_id = $2 AND user_id <> $1
         )`, [user.id, command.id, book.title],
      ).catch((error: { code?: string }) => {
        if (error.code === "23505") throw review("Spreadsheet ini sudah dihubungkan ke akun Dompi lain.");
        throw error;
      });
      if (!result.rowCount) throw review("Spreadsheet ini sudah dihubungkan ke akun Dompi lain.");
      return ok(book);
    }

    const id = connection.spreadsheet_id;
    if (!id) throw review("Pilih spreadsheet tujuan terlebih dahulu.");
    if (command.action === "configure") {
      const book = await workbook(access, id);
      const ids = Object.values(command.periods);
      const existing = ids.concat(command.template);
      if (new Set(existing).size !== existing.length ||
        Object.keys(command.periods).some((period) => financePeriod(period, command.periodDay).start !== period)) {
        throw review("Pilih satu tab per periode dan gunakan tanggal awal periode yang sesuai dengan profil.");
      }
      const tabs = existing.map((sheetId) => book.tabs.find((tab) => tab.sheetId === sheetId));
      if (tabs.some((tab) => !tab)) throw review("Tab pilihan sudah tidak tersedia.");
      for (let index = 0; index < tabs.length; index += 5) {
        await Promise.all(tabs.slice(index, index + 5).map(async (tab) => {
          const data = await grid(access, id, tab!);
          if (tab!.sheetId === command.template) assertTemplate(data);
          else {
            const mappedPeriod = Object.entries(command.periods).find(([, sheetId]) => sheetId === tab!.sheetId)![0];
            const invalid = scan(data, tab!.sheetId).entries.some((row) => financePeriod(row.date, command.periodDay).start !== mappedPeriod);
            if (invalid) throw review("Tanggal transaksi pada tab " + tab!.title + " berada di luar periode yang dipilih.");
          }
        }));
      }
      await client.query("UPDATE public.google_sheet_connections SET template_id = $2, periods = $3 WHERE user_id = $1",
        [user.id, command.template, JSON.stringify(command.periods)]);
      await client.query("UPDATE public.profiles SET period_start_day = $2 WHERE user_id = $1", [user.id, command.periodDay]);
      return ok({ saved: true });
    }
    if (connection.template_id === null) throw review("Simpan templat dan peta periode terlebih dahulu.");
    if (command.action === "activate") {
      const { rows: [profile] } = await client.query<{ period_start_day: number }>(
        "SELECT period_start_day FROM public.profiles WHERE user_id = $1", [user.id],
      );
      if (Object.keys(connection.periods).some((period) => financePeriod(period, profile.period_start_day).start !== period)) {
        throw review("Hari awal periode berubah. Perbarui pemetaan tab sebelum mengaktifkan sinkronisasi.");
      }
      await client.query("UPDATE public.google_sheet_connections SET active = true WHERE user_id = $1", [user.id]);
      return ok({ saved: true });
    }

    const comparison = await compareRows(client, user.id, access, connection);
    if (command.action === "preview") return ok(comparison);
    if (command.action === "pair") {
      const key = transactionKey(command.id);
      const source = comparison.candidates.find((row) => row.sheetId === command.sheetId && row.row === command.row &&
        (!row.owner || row.owner === key) && JSON.stringify(row.snapshot) === command.snapshot);
      const [transaction] = await sheetTransactions(client, user.id, command.id);
      const existing = await client.query("SELECT 1 FROM public.google_sheet_jobs WHERE user_id = $1 AND transaction_id = $2", [user.id, command.id]);
      if (!source || (!transaction && !existing.rowCount) ||
        comparison.candidates.some((row) => row.owner === key && row !== source)) {
        throw review("Pasangan sudah berubah atau baris sudah dipakai. Muat ulang pratinjau.");
      }
      await client.query(
        `INSERT INTO public.google_sheet_jobs (user_id, transaction_id, source) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, transaction_id) DO UPDATE SET source = excluded.source, revision = gen_random_uuid(),
           status = 'pending', attempts = 0, next_attempt_at = now(), error = NULL`,
        [user.id, command.id, JSON.stringify({ sheetId: source.sheetId, row: source.row, snapshot: source.snapshot, apply: !!existing.rowCount })],
      );
      return ok({ saved: true });
    }

    if (command.digest !== comparison.digest) throw review("Pratinjau sudah berubah. Muat ulang sebelum menautkan.");
    for (let index = 0; index < comparison.matches.length; index += 100) {
      const batch = comparison.matches.slice(index, index + 100);
      const requests = batch.flatMap(({ transaction, row }) => [
        ...row.staleMetadataIds.map(removeMetadata),
        addMetadata(row.sheetId, row.row, transactionKey(transaction.id), receipt(randomUUID(), row.snapshot)),
      ]);
      await google(access, id + ":batchUpdate", { requests });
    }
    return ok({ linked: comparison.matches.length });
  });
});

export const DELETE = authenticatedApi(async (_request, { user }) => {
  return withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    await client.query("DELETE FROM public.google_sheet_connections WHERE user_id = $1", [user.id]);
    return ok({ disconnected: true });
  });
});
