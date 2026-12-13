import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api";
import { financePeriod } from "@/lib/finance/portfolio";
import { google, googleAccess } from "./google";
import {
  addMetadata, assertTemplate, emptyCells, equalSnapshot, grid, removeMetadata, review, rowMetadata, scan,
  transactionCells, transactionKey, workbook, writeRows, type Snapshot, type Source,
} from "./layout";
import { getConnection, sheetTransactions } from "./store";

type Job = {
  transaction_id: string; revision: string; allow_insert: boolean; attempts: number;
  source: (Source & { apply?: boolean }) | null;
};

export function receipt(revision: string, snapshot: Snapshot) {
  return revision + ":" + createHash("sha256").update(JSON.stringify([snapshot.date, snapshot.cells])).digest("base64url");
}

export async function syncNext(client: PoolClient, userId: string) {
  const connection = await getConnection(client, userId, true);
  if (!connection?.active || !connection.spreadsheet_id || connection.template_id === null) return false;
  const { rows: [job] } = await client.query<Job>(
    `SELECT * FROM public.google_sheet_jobs WHERE user_id = $1 AND status = 'pending' AND next_attempt_at <= now()
     ORDER BY next_attempt_at, queued_at, transaction_id LIMIT 1 FOR UPDATE`, [userId],
  );
  if (!job) return false;

  const id = connection.spreadsheet_id;
  const key = transactionKey(job.transaction_id);
  try {
    const access = await googleAccess(connection.credential, userId);
    const [match] = await sheetTransactions(client, userId, job.transaction_id);
    const { rows: [saved] } = await client.query<{ sheet_id: number; snapshot: Snapshot }>(
      "SELECT sheet_id, snapshot FROM public.google_sheet_rows WHERE user_id = $1 AND transaction_id = $2", [userId, job.transaction_id],
    );
    const [book, metadata] = await Promise.all([workbook(access, id), rowMetadata(access, id, key)]);
    if (metadata.length > 1) throw review("Ada lebih dari satu penanda untuk transaksi ini.");
    const tag = metadata[0];
    const location = tag?.location.dimensionRange;
    const loadTab = async (sheetId: number) => {
      const tab = book.tabs.find((candidate) => candidate.sheetId === sheetId);
      if (!tab) throw review("Tab transaksi tidak ditemukan.");
      const data = await grid(access, id, tab);
      return { ...data, ...scan(data, sheetId) };
    };

    let current: Source | undefined;
    let snapshot: Snapshot | undefined;
    let sheetId: number | undefined;
    let row: number | undefined;
    const requests: object[] = [];

    if (location) {
      const data = await loadTab(location.sheetId);
      if (location.startIndex >= data.boundary) throw review("Baris tertaut berada di luar area transaksi.");
      current = data.entries.find((item) => item.row === location.startIndex);
      const cells = current?.snapshot.cells ?? Array.from({ length: 5 }, (_, i) =>
        data.rows[location.startIndex]?.values?.[i]?.userEnteredValue ?? null);
      const date = current?.snapshot.date ?? data.dates.findLast((heading) => heading.row < location.startIndex)?.date ?? "";
      current = { sheetId: location.sheetId, row: location.startIndex, snapshot: { cells, date } };
      // Metadata and the cell write share one Google batch. This also recovers a lost HTTP response.
      const written = tag.metadataValue === receipt(tag.metadataValue.split(":")[0], current.snapshot);
      const accepted = job.source && job.source.sheetId === current.sheetId && job.source.row === current.row &&
        equalSnapshot(current.snapshot, job.source.snapshot) && !current.snapshot.cells.some((cell) => cell?.formulaValue);
      if (!written && !accepted) throw review("Baris tertaut berubah di Google Sheets. Pasangkan ulang untuk meninjau perbedaannya.");
      if (tag.metadataValue === receipt(job.revision, current.snapshot)) {
        snapshot = current.snapshot;
        sheetId = current.sheetId;
      }
    } else if (job.source) {
      const data = await loadTab(job.source.sheetId);
      const chosen = data.entries.find((item) => item.row === job.source?.row);
      if (!chosen || chosen.formula || !equalSnapshot(chosen.snapshot, job.source.snapshot)) {
        throw review("Baris sumber berubah. Muat ulang pratinjau dan pasangkan lagi.");
      }
      const tags = (await rowMetadata(access, id)).filter((item) => item.location.dimensionRange.sheetId === chosen.sheetId &&
        item.location.dimensionRange.startIndex === chosen.row);
      if (tags.length) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM (
             SELECT id AS transaction_id FROM public.transactions WHERE user_id = $1
             UNION ALL
             SELECT transaction_id FROM public.google_sheet_jobs WHERE user_id = $1
           ) owners WHERE 'rekap_dompi_' || transaction_id::text = ANY($2::text[]) LIMIT 1`,
          [userId, tags.map((item) => item.metadataKey)],
        );
        if (rowCount) throw review("Baris sudah tertaut ke transaksi lain.");
        requests.push(...tags.map((item) => removeMetadata(item.metadataId)));
      }
      current = chosen;
      if (!job.source.apply) {
        snapshot = chosen.snapshot;
        sheetId = chosen.sheetId;
        row = chosen.row;
      }
    } else if (saved || !job.allow_insert) {
      throw review("Baris sumber belum tertaut atau penandanya hilang. Pilih pasangan di pratinjau.");
    }

    if (!snapshot && !match && !current) {
      await client.query("DELETE FROM public.google_sheet_jobs WHERE user_id = $1 AND transaction_id = $2", [userId, job.transaction_id]);
      return true;
    }

    if (!snapshot && current && (!match || match.date === current.snapshot.date)) {
      const cells = match ? transactionCells(match) : emptyCells;
      snapshot = { date: current.snapshot.date, cells };
      sheetId = current.sheetId;
      row = current.row;
      requests.push(writeRows(sheetId, row, [cells]));
    }

    if (!snapshot && match) {
      const { rows: [profile] } = await client.query<{ period_start_day: number }>(
        "SELECT period_start_day FROM public.profiles WHERE user_id = $1", [userId],
      );
      const period = financePeriod(match.date, profile.period_start_day).start;
      sheetId = connection.periods[period];
      if (sheetId === undefined) {
        const template = await loadTab(connection.template_id);
        assertTemplate(template);
        const newId = (createHash("sha256").update(id + ":" + period).digest().readUInt32BE() & 0x7fffffff) || 1;
        const existing = book.tabs.find((tab) => tab.title === period || tab.sheetId === newId);
        if (existing && (existing.title !== period || existing.sheetId !== newId)) {
          throw review("Tab untuk periode " + period + " sudah ada. Petakan tab itu di pengaturan.");
        }
        if (!existing) {
          await google(access, id + ":batchUpdate", { requests: [{
            duplicateSheet: { sourceSheetId: connection.template_id, newSheetId: newId, newSheetName: period },
          }] });
          book.tabs.push({ ...book.tabs.find((tab) => tab.sheetId === connection.template_id)!, sheetId: newId, title: period });
        }
        sheetId = newId;
        await client.query(
          "UPDATE public.google_sheet_connections SET periods = periods || jsonb_build_object($2::text, $3::int) WHERE user_id = $1",
          [userId, period, sheetId],
        );
      }
      const target = await loadTab(sheetId);
      const dateRows = target.dates.filter((heading) => heading.date === match.date);
      if (dateRows.length > 1) throw review("Tanggal transaksi muncul di lebih dari satu blok pada tab tujuan.");
      const insertAt = dateRows.length
        ? (target.dates.find((heading) => heading.row > dateRows[0].row)?.row ?? target.boundary)
        : target.boundary;
      const cells = transactionCells(match);
      const serialDate = (Date.parse(match.date) - Date.UTC(1899, 11, 30)) / 86400000;
      const lines = dateRows.length ? [cells] : [[{ numberValue: serialDate }, ...emptyCells.slice(1)], cells];
      snapshot = { date: match.date, cells };
      row = insertAt + lines.length - 1;
      if (current) requests.push(writeRows(current.sheetId, current.row, [emptyCells]));
      const rowCount = book.tabs.find((tab) => tab.sheetId === sheetId)!.gridProperties.rowCount;
      if (insertAt + lines.length > rowCount) {
        requests.push({ appendDimension: { sheetId, dimension: "ROWS", length: insertAt + lines.length - rowCount } });
      }
      requests.push({ insertDimension: {
        range: { sheetId, dimension: "ROWS", startIndex: insertAt, endIndex: insertAt + lines.length },
        inheritFromBefore: true,
      } }, writeRows(sheetId, insertAt, lines));
      if (!dateRows.length) {
        const heading = { sheetId, startRowIndex: insertAt, endRowIndex: insertAt + 1, startColumnIndex: 0 };
        requests.push(
          { repeatCell: {
            range: { ...heading, endColumnIndex: 1 },
            cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "d mmm yyyy" } } },
            fields: "userEnteredFormat.numberFormat",
          } },
          { mergeCells: { range: { ...heading, endColumnIndex: 5 }, mergeType: "MERGE_ALL" } },
        );
      }
    }
    if (!snapshot || sheetId === undefined) throw review("Posisi transaksi belum bisa ditentukan.");
    if (row !== undefined) {
      if (tag) requests.push(removeMetadata(tag.metadataId));
      requests.push(addMetadata(sheetId, row, key, receipt(job.revision, snapshot)));
    }
    if (requests.length) await google(access, id + ":batchUpdate", { requests });
    await client.query(
      `INSERT INTO public.google_sheet_rows (user_id, transaction_id, sheet_id, snapshot) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, transaction_id) DO UPDATE SET sheet_id = excluded.sheet_id, snapshot = excluded.snapshot`,
      [userId, job.transaction_id, sheetId, JSON.stringify(snapshot)],
    );
    await client.query("DELETE FROM public.google_sheet_jobs WHERE user_id = $1 AND transaction_id = $2", [userId, job.transaction_id]);
    await client.query("UPDATE public.google_sheet_connections SET last_synced_at = now() WHERE user_id = $1", [userId]);
  } catch (error) {
    const needsReview = error instanceof ApiError || job.attempts >= 5;
    await client.query(
      `UPDATE public.google_sheet_jobs SET status = $3, error = $4, attempts = attempts + 1,
       next_attempt_at = now() + make_interval(secs => $5) WHERE user_id = $1 AND transaction_id = $2`,
      [userId, job.transaction_id, needsReview ? "review" : "pending",
        error instanceof ApiError ? error.message : "Google Sheets belum merespons. Coba lagi.", 30 * 2 ** job.attempts],
    );
  }
  return true;
}
