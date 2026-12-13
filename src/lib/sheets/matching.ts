import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { financePeriod } from "@/lib/finance/portfolio";
import { grid, rowMetadata, scan, transactionKey, workbook } from "./layout";
import { sheetTransactions, type Connection, type Transaction } from "./store";

function signature(transaction: Omit<Transaction, "id">) {
  const investment = transaction.kind === "investment" || transaction.kind === "investment_pending";
  const kind = investment ? "investment" : transaction.kind;
  const account = investment ? "alokasi investasi" : transaction.account.trim().toLowerCase();
  return JSON.stringify([transaction.date, kind, transaction.amount, account, transaction.note.trim()]);
}

export async function compareRows(client: PoolClient, userId: string, access: string, connection: Connection) {
  const id = connection.spreadsheet_id!;
  const [book, metadata, transactions, profile, { rows: jobs }] = await Promise.all([
    workbook(access, id), rowMetadata(access, id), sheetTransactions(client, userId),
    client.query<{ period_start_day: number }>("SELECT period_start_day FROM public.profiles WHERE user_id = $1", [userId]),
    client.query<{ transaction_id: string; status: string }>(
      "SELECT transaction_id, status FROM public.google_sheet_jobs WHERE user_id = $1", [userId],
    ),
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
  const candidates = [];
  const tabs = book.tabs.filter((tab) => Object.values(connection.periods).includes(tab.sheetId));
  for (let n = 0; n < tabs.length; n += 5) {
    const results = await Promise.all(tabs.slice(n, n + 5).map(async (tab) => ({
      tab, entries: scan(await grid(access, id, tab), tab.sheetId).entries,
    })));
    for (const { tab, entries } of results) {
      for (const entry of entries) {
        if (entry.formula || connection.periods[financePeriod(entry.date, profile.rows[0].period_start_day).start] !== entry.sheetId) continue;
        const row = entry.sheetId + ":" + entry.row;
        candidates.push({ ...entry, title: tab.title, owner: occupied.get(row) ?? null, staleMetadataIds: staleByRow.get(row) ?? [] });
      }
    }
  }
  const unlinked = transactions.filter((row) => !tagged.has(transactionKey(row.id)));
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
  const matches = unlinked.flatMap((transaction) => {
    const key = signature(transaction);
    const rows = sources.get(key);
    return usedCount.get(key) === 1 && rows?.length === 1 ? [{ transaction, row: rows[0] }] : [];
  });
  const matched = new Set(matches.map(({ transaction }) => transaction.id));
  const reviewIds = new Set(jobs.filter((job) => job.status === "review").map((job) => job.transaction_id));
  return {
    candidates,
    unmatched: transactions.filter((row) => reviewIds.has(row.id) || (!tagged.has(transactionKey(row.id)) && !matched.has(row.id))),
    matches,
    digest: createHash("sha256").update(JSON.stringify(matches)).digest("base64url"),
  };
}
