import "server-only";
import type { PoolClient } from "pg";
import { financePeriod } from "@/lib/finance/portfolio";
import { grid, review, scan, workbook } from "./layout";
import { compareRows, linkSheetMatches } from "./matching";
import { suggestSheetPeriods } from "./periods";
import type { Connection } from "./store";

export async function connectSpreadsheet(client: PoolClient, userId: string, access: string, connection: Connection,
  book: Awaited<ReturnType<typeof workbook>>, preferredDay: number) {
  const saved = Object.fromEntries(Object.entries(connection.periods)
    .filter(([, id]) => book.tabs.some((tab) => tab.sheetId === id)));
  const suggestion = suggestSheetPeriods(book.tabs, preferredDay, saved);
  const periods = Object.fromEntries(Object.entries(suggestion.dates).map(([id, start]) => [start, Number(id)]));
  if (!Object.keys(periods).length) {
    throw review("Tab periode belum dikenali. Gunakan nama seperti 25 Nov - 24 Des 2026, atau periksa Pengaturan lanjutan.");
  }
  const tabs = Object.entries(periods);
  for (let index = 0; index < tabs.length; index += 5) {
    await Promise.all(tabs.slice(index, index + 5).map(async ([start, id]) => {
      const tab = book.tabs.find((tab) => tab.sheetId === id)!;
      const data = await grid(access, connection.spreadsheet_id!, tab);
      if (financePeriod(start, suggestion.periodDay).start !== start ||
        scan(data, id).entries.some((row) => financePeriod(row.date, suggestion.periodDay).start !== start)) {
        throw review("Tanggal di tab " + tab.title + " belum sesuai nama periodenya. Periksa Pengaturan lanjutan.");
      }
    }));
  }
  await client.query("UPDATE public.profiles SET period_start_day = $2 WHERE user_id = $1", [userId, suggestion.periodDay]);
  await client.query("UPDATE public.google_sheet_connections SET periods = $2 WHERE user_id = $1", [userId, JSON.stringify(periods)]);
  const comparison = await compareRows(client, userId, access, { ...connection, periods });
  await linkSheetMatches(client, userId, access, connection.spreadsheet_id!, comparison.matches);
  await client.query("UPDATE public.google_sheet_connections SET active = true WHERE user_id = $1", [userId]);
  return { connected: true, periods: tabs.length, linked: comparison.matches.length, needsReview: comparison.unmatched.length };
}
