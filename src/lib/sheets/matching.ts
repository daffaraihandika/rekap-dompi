import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { financePeriod } from "@/lib/finance/portfolio";
import { google } from "./google";
import { addMetadata, grid, removeMetadata, rowMetadata, scan, transactionKey, workbook, type Source } from "./layout";
import { saveSheetSnapshots, sheetTransactions, type Connection, type Transaction } from "./store";
import { receipt } from "./sync";

export function signature(transaction: Omit<Transaction, "id">) {
  const investment = transaction.kind === "investment" || transaction.kind === "investment_pending";
  const kind = investment ? "investment" : transaction.kind;
  const account = investment ? "alokasi investasi" : transaction.account.trim().toLowerCase();
  return JSON.stringify([transaction.date, kind, transaction.amount, account, transaction.note.trim()]);
}

export async function readSheetRows(client: PoolClient, userId: string, access: string, connection: Connection) {
  const id = connection.spreadsheet_id!;
  const readLocal = async () => {
    const transactions = await sheetTransactions(client, userId);
    const { rows: [profile] } = await client.query<{ period_start_day: number }>(
      "SELECT period_start_day FROM public.profiles WHERE user_id = $1", [userId],
    );
    const { rows: jobs } = await client.query<{ transaction_id: string; status: string; source: Source | null }>(
      "SELECT transaction_id, status, source FROM public.google_sheet_jobs WHERE user_id = $1", [userId],
    );
    return { transactions, profile, jobs };
  };
  const [book, metadata, { transactions, profile, jobs }] = await Promise.all([
    workbook(access, id), rowMetadata(access, id), readLocal(),
  ]);
  const liveKeys = new Set([
    ...transactions.map((row) => transactionKey(row.id)),
    ...jobs.map((job) => transactionKey(job.transaction_id)),
  ]);
  const occupied = new Map<string, string>();
  const staleByRow = new Map<string, number[]>();
  const tagged = new Set<string>();
  for (const tag of metadata) {
    const row = tag.location.dimensionRange.sheetId + ":" + tag.location.dimensionRange.startIndex;
    if (liveKeys.has(tag.metadataKey)) {
      occupied.set(row, tag.metadataKey);
      tagged.add(tag.metadataKey);
    } else {
      const stale = staleByRow.get(row) ?? [];
      stale.push(tag.metadataId);
      staleByRow.set(row, stale);
    }
  }
  for (const job of jobs) {
    if (!job.source) continue;
    const row = job.source.sheetId + ":" + job.source.row;
    if (!occupied.has(row)) occupied.set(row, transactionKey(job.transaction_id));
  }
  const candidates = [];
  const grids = new Map<number, Awaited<ReturnType<typeof grid>>>();
  const tabs = book.tabs.filter((tab) => Object.values(connection.periods).includes(tab.sheetId));
  for (let n = 0; n < tabs.length; n += 5) {
    const results = await Promise.all(tabs.slice(n, n + 5).map(async (tab) => ({ tab, data: await grid(access, id, tab) })));
    for (const { tab, data } of results) {
      grids.set(tab.sheetId, data);
      for (const entry of scan(data, tab.sheetId).entries) {
        if (entry.formula || connection.periods[financePeriod(entry.date, profile.period_start_day).start] !== entry.sheetId) continue;
        const row = entry.sheetId + ":" + entry.row;
        candidates.push({ ...entry, title: tab.title, owner: occupied.get(row) ?? null, staleMetadataIds: staleByRow.get(row) ?? [] });
      }
    }
  }
  return { candidates, transactions, tagged, jobs, grids, metadata, tabs };
}

export async function compareRows(client: PoolClient, userId: string, access: string, connection: Connection) {
  const { candidates, transactions, tagged, jobs } = await readSheetRows(client, userId, access, connection);
  const reserved = new Set(jobs.filter((job) => job.source).map((job) => job.transaction_id));
  const unlinked = transactions.filter((row) => !tagged.has(transactionKey(row.id)) && !reserved.has(row.id));
  const free = candidates.filter((row) => !row.owner);
  const usedCount = new Map<string, number>();
  const sources = new Map<string, typeof free>();
  for (const row of unlinked) usedCount.set(signature(row), (usedCount.get(signature(row)) ?? 0) + 1);
  for (const row of free) {
    const key = signature(row);
    const group = sources.get(key) ?? [];
    group.push(row);
    sources.set(key, group);
  }
  const positions = new Map<string, number>();
  const matches = unlinked.toSorted((a, b) => a.id.localeCompare(b.id)).flatMap((transaction) => {
    const key = signature(transaction);
    const rows = sources.get(key);
    if (!rows || usedCount.get(key) !== rows.length) return [];
    const index = positions.get(key) ?? 0;
    positions.set(key, index + 1);
    return [{ transaction, row: rows[index] }];
  });
  const matched = new Set(matches.map(({ transaction }) => transaction.id));
  const reviewIds = new Set(jobs.filter((job) => job.status === "review").map((job) => job.transaction_id));
  return {
    candidates,
    unmatched: transactions.filter((row) => !reserved.has(row.id) && (reviewIds.has(row.id) ||
      (!tagged.has(transactionKey(row.id)) && !matched.has(row.id)))),
    matches,
    digest: createHash("sha256").update(JSON.stringify(matches)).digest("base64url"),
  };
}

export async function linkSheetMatches(client: PoolClient, userId: string, access: string, id: string,
  matches: Awaited<ReturnType<typeof compareRows>>["matches"]) {
  for (let index = 0; index < matches.length; index += 100) {
    const batch = matches.slice(index, index + 100);
    const requests = batch.flatMap(({ transaction, row }) => [
      ...row.staleMetadataIds.map(removeMetadata),
      addMetadata(row.sheetId, row.row, transactionKey(transaction.id), receipt(randomUUID(), row.snapshot)),
    ]);
    await google(access, id + ":batchUpdate", { requests });
    await saveSheetSnapshots(client, userId, batch.map(({ transaction, row }) => ({
      transactionId: transaction.id, sheetId: row.sheetId, snapshot: row.snapshot,
    })));
    await client.query("DELETE FROM public.google_sheet_jobs WHERE user_id = $1 AND transaction_id = ANY($2::uuid[])",
      [userId, batch.map(({ transaction }) => transaction.id)]);
  }
}
