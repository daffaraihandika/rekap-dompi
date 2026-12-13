import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api";
import { financePeriod } from "@/lib/finance/portfolio";
import { dashboardPeriods } from "./dashboard";
import { google, googleAccess } from "./google";
import {
  addMetadata, clearEmptyDateHeading, copyTransactionFormat, dateHeadingFormat, emptyCells, equalSnapshot, grid,
  insertedTransactionFormat, isBlankTransactionRow, isDateHeadingMerge, overlapsMerge, removeMetadata,
  review, rowMetadata, scan, transactionCells, transactionKey, transactionPlacement,
  transactionRowRange, workbook, writeRows, type Snapshot, type Source,
} from "./layout";
import { createPeriodTab, emptyPeriodTab, ownedPeriod, periodLayoutSignature, periodSheetId, upgradePeriodTab } from "./period-tabs";
import { matchesPeriodTitle, periodTabTitle } from "./periods";
import { getConnection, liveSheetTransactionKeys, saveSheetSnapshots, sheetTransactions } from "./store";

type Job = {
  transaction_id: string; revision: string; allow_insert: boolean; attempts: number;
  source: (Source & { apply?: boolean; intake?: boolean }) | null;
};

export function receipt(revision: string, snapshot: Snapshot) {
  return revision + ":" + createHash("sha256").update(JSON.stringify([snapshot.date, snapshot.cells])).digest("base64url");
}

export async function syncNext(client: PoolClient, userId: string, transactionId?: string) {
  const connection = await getConnection(client, userId, true);
  if (!connection?.active || !connection.spreadsheet_id) return false;
  const { rows: [job] } = await client.query<Job>(
    `SELECT * FROM public.google_sheet_jobs WHERE user_id = $1 AND status = 'pending' AND next_attempt_at <= now()
       AND ($2::uuid IS NULL OR transaction_id = $2)
     ORDER BY next_attempt_at, queued_at, transaction_id LIMIT 1 FOR UPDATE`, [userId, transactionId ?? null],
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
    const [book, tags] = await Promise.all([workbook(access, id, true), rowMetadata(access, id)]);
    const metadata = tags.filter((tag) => tag.metadataKey === key);
    if (metadata.length > 1) throw review("Ada lebih dari satu penanda untuk transaksi ini.");
    const tag = metadata[0];
    const location = tag?.location.dimensionRange;
    const findTab = (sheetId: number | undefined) => book.tabs.find((candidate) => candidate.sheetId === sheetId);
    const templateFor = (start: string, excluding: number) => {
      const examples = Object.entries(connection.periods).sort(([a], [b]) => a.localeCompare(b)).flatMap(([period, id]) => {
        const tab = findTab(id);
        return tab && id !== excluding && (!ownedPeriod(tab, userId) || periodLayoutSignature(tab)) ? [{ period, tab }] : [];
      });
      return (examples.findLast(({ period }) => period < start) ?? examples[0])?.tab;
    };
    const loadTab = async (sheetId: number) => {
      const tab = findTab(sheetId);
      if (!tab) throw review("Tab transaksi tidak ditemukan.");
      const data = await grid(access, id, tab);
      return { ...data, ...scan(data, sheetId) };
    };

    let current: Source | undefined;
    let currentTab: Awaited<ReturnType<typeof loadTab>> | undefined;
    let snapshot: Snapshot | undefined;
    let sheetId: number | undefined;
    let row: number | undefined;
    let cleared: Source | undefined;
    let mappedStart: string | undefined;
    let addToDashboard: { start: string; end: string; title: string } | undefined;
    const intake = job.source?.intake && !job.source.apply;
    const requests: object[] = [];
    const missingSource = saved && !findTab(saved.sheet_id) ? saved.sheet_id : undefined;

    if (location) {
      const data = await loadTab(location.sheetId);
      currentTab = data;
      if (location.startIndex < 1 || location.startIndex >= data.rowCount || overlapsMerge(data, location.startIndex)) {
        throw review("Baris tertaut berada di luar area transaksi.");
      }
      current = data.entries.find((item) => item.row === location.startIndex);
      const cells = current?.snapshot.cells ?? Array.from({ length: 5 }, (_, i) =>
        data.rows[location.startIndex]?.values?.[i]?.userEnteredValue ?? null);
      const date = current?.snapshot.date ?? data.dates.findLast((heading) => heading.row < location.startIndex)?.date ?? "";
      current = { sheetId: location.sheetId, row: location.startIndex, snapshot: { cells, date } };
      // Metadata and the cell write share one Google batch. This also recovers a lost HTTP response.
      const deleted = !match && tag.metadataValue === receipt(job.revision, { date: "", cells });
      const written = tag.metadataValue === receipt(tag.metadataValue.split(":")[0], current.snapshot);
      const accepted = job.source && job.source.sheetId === current.sheetId && (intake || job.source.row === current.row) &&
        equalSnapshot(current.snapshot, job.source.snapshot) && !current.snapshot.cells.some((cell) => cell?.formulaValue);
      if (intake && !accepted) throw review("Baris sumber berubah sebelum ditautkan. Periksa kembali penautannya.");
      if (!deleted && !written && !accepted) throw review("Baris tertaut berubah di Google Sheets. Pasangkan ulang untuk meninjau perbedaannya.");
      if (deleted || tag.metadataValue === receipt(job.revision, current.snapshot)) {
        snapshot = deleted ? { date: "", cells: emptyCells } : current.snapshot;
        sheetId = current.sheetId;
      } else if (intake && match) {
        snapshot = current.snapshot;
        sheetId = current.sheetId;
        row = current.row;
      }
    } else if (job.source) {
      const data = await loadTab(job.source.sheetId);
      currentTab = data;
      const source = job.source;
      const matches = data.entries.filter((item) => !item.formula && equalSnapshot(item.snapshot, source.snapshot));
      const chosen = matches.find((item) => item.row === source.row) ?? (intake && matches.length === 1 ? matches[0] : undefined);
      if (!chosen) {
        throw review("Baris sumber berubah. Muat ulang pratinjau dan pasangkan lagi.");
      }
      const rowTags = tags.filter((item) => item.location.dimensionRange.sheetId === chosen.sheetId &&
        item.location.dimensionRange.startIndex === chosen.row);
      const ownedKeys = await liveSheetTransactionKeys(client, userId, rowTags.map((item) => item.metadataKey));
      if (ownedKeys.size) throw review("Baris sudah tertaut ke transaksi lain.");
      requests.push(...rowTags.map((item) => removeMetadata(item.metadataId)));
      current = chosen;
      if (match && !job.source.apply) {
        snapshot = chosen.snapshot;
        sheetId = chosen.sheetId;
        row = chosen.row;
      }
    } else if ((saved || !job.allow_insert) && (match || missingSource === undefined)) {
      throw review("Baris sumber belum tertaut atau penandanya hilang. Pilih pasangan di pratinjau.");
    }

    if (!snapshot && !match && !current) {
      if (missingSource !== undefined) await forgetPeriodTab(client, userId, missingSource);
      await client.query("DELETE FROM public.google_sheet_jobs WHERE user_id = $1 AND transaction_id = $2", [userId, job.transaction_id]);
      if (missingSource !== undefined) {
        await client.query("UPDATE public.google_sheet_connections SET last_synced_at = now() WHERE user_id = $1", [userId]);
      }
      return true;
    }

    if (!snapshot && current && (!match || match.date === current.snapshot.date)) {
      const cells = match ? transactionCells(match) : emptyCells;
      // After its heading is removed, an empty row no longer has a stable date.
      snapshot = { date: match ? current.snapshot.date : "", cells };
      sheetId = current.sheetId;
      row = current.row;
      requests.push(writeRows(sheetId, row, [cells]));
      if (!match) cleared = current;
    }

    if (!snapshot && match) {
      const { rows: [profile] } = await client.query<{ period_start_day: number }>(
        "SELECT period_start_day FROM public.profiles WHERE user_id = $1", [userId],
      );
      const period = financePeriod(match.date, profile.period_start_day);
      const configured = findTab(connection.periods[period.start]);
      const automatic = book.tabs.filter((tab) => ownedPeriod(tab, userId)?.start === period.start);
      const matching = book.tabs.filter((tab) => tab.title === periodTabTitle(period) ||
        matchesPeriodTitle(tab.title, period.start, profile.period_start_day));
      if (!configured && (automatic.length > 1 || (!automatic.length && matching.length > 1))) {
        throw review("Ada beberapa tab untuk periode " + period.start + ". Pilih tabnya di pengaturan.");
      }
      const destination = configured ?? automatic[0] ?? matching[0];
      if (destination && Object.entries(connection.periods).some(([start, tabId]) => tabId === destination.sheetId && start !== period.start)) {
        throw review("Tab " + destination.title + " sudah dipetakan ke periode lain. Periksa pengaturan tab.");
      }
      sheetId = destination?.sheetId ?? periodSheetId(id, userId, period);
      mappedStart = period.start;
      const cells = transactionCells(match);
      const serialDate = (Date.parse(match.date) - Date.UTC(1899, 11, 30)) / 86400000;
      if (current) {
        requests.push(writeRows(current.sheetId, current.row, [emptyCells]));
        cleared = current;
      }
      snapshot = { date: match.date, cells };
      if (!destination) {
        if (findTab(sheetId)) throw review("ID tab periode baru sudah dipakai. Periksa tab di Google Sheets.");
        const layout = await createPeriodTab(access, id, sheetId, period, userId, templateFor(period.start, sheetId));
        requests.push(...layout.requests);
        if (layout.hasSummary) addToDashboard = { ...period, title: periodTabTitle(period) };
        row = 2;
        requests.push(writeRows(sheetId, 1, [[{ numberValue: serialDate }], cells]),
          { mergeCells: { range: transactionRowRange(sheetId, 1), mergeType: "MERGE_ALL" } });
      } else {
        const target = await loadTab(sheetId);
        if (!configured && !automatic.length && target.entries.some(({ date }) => date < period.start || date >= period.end)) {
          throw review("Tab " + destination.title + " berisi transaksi di luar periode. Periksa pengaturan tab.");
        }
        // Keep the marker while a deletion is still retryable, then reclaim its empty row.
        const tabTags = tags.filter((item) => item.location.dimensionRange.sheetId === sheetId);
        const blankTags = tabTags.filter((item) => isBlankTransactionRow(target, item.location.dimensionRange.startIndex));
        const ownedKeys = await liveSheetTransactionKeys(client, userId, blankTags.map((item) => item.metadataKey));
        const reclaimableTags = blankTags.filter((item) => !ownedKeys.has(item.metadataKey));
        const reclaimableIds = new Set(reclaimableTags.map((item) => item.metadataId));
        const taggedRows = new Set(tabTags.filter((item) => !reclaimableIds.has(item.metadataId))
          .map((item) => item.location.dimensionRange.startIndex));
        const { row: insertAt, heading: addHeading, insert } = transactionPlacement(target, match.date, taggedRows);
        const lines = addHeading ? [[{ numberValue: serialDate }], cells] : [cells];
        row = insertAt + lines.length - 1;
        if (!insert) {
          for (const item of reclaimableTags) {
            const markedRow = item.location.dimensionRange.startIndex;
            if (markedRow >= insertAt && markedRow <= row) requests.push(removeMetadata(item.metadataId));
          }
        }
        const shifted = insert ? tabTags.filter((item) => item.metadataId !== tag?.metadataId &&
          item.location.dimensionRange.startIndex >= insertAt) : [];
        const lastTagged = Math.max(0, ...shifted.map((item) => item.location.dimensionRange.startIndex + 1));
        const rowCount = target.rowCount;
        const required = (insert ? Math.max(insertAt, target.boundary, lastTagged) : insertAt) + lines.length;
        if (required > rowCount) {
          requests.push({ appendDimension: { sheetId, dimension: "ROWS", length: required - rowCount } });
        }
        if (insert) {
          requests.push(...shifted.map(({ metadataId }) => removeMetadata(metadataId)));
          requests.push(
            { insertRange: { range: { ...transactionRowRange(sheetId, insertAt), endRowIndex: insertAt + lines.length },
              shiftDimension: "ROWS" } },
            ...shifted.map((item) => addMetadata(destination.sheetId, item.location.dimensionRange.startIndex + lines.length,
              item.metadataKey, item.metadataValue)),
            ...insertedTransactionFormat(target, sheetId, insertAt, lines.length),
          );
        } else if (ownedPeriod(destination, userId) && row >= target.boundary) {
          const example = target.entries.findLast((entry) => !overlapsMerge(target, entry.row));
          if (example) requests.push(...copyTransactionFormat(sheetId, example.row, sheetId, row));
        }
        requests.push(writeRows(sheetId, insertAt, lines));
        if (addHeading) {
          const heading = { sheetId, startRowIndex: insertAt, endRowIndex: insertAt + 1, startColumnIndex: 0 };
          requests.push(
            ...dateHeadingFormat(target, target.dates, sheetId, insertAt, insert ? lines.length : 0),
            { mergeCells: { range: { ...heading, endColumnIndex: 5 }, mergeType: "MERGE_ALL" } },
          );
        }
      }
    }
    if (!snapshot || sheetId === undefined) throw review("Posisi transaksi belum bisa ditentukan.");
    const previous = cleared && findTab(cleared.sheetId);
    const previousPeriod = ownedPeriod(previous, userId);
    let removedSheet = missingSource;
    if (cleared && currentTab && previous && previousPeriod && (!match || cleared.sheetId !== sheetId) && book.tabs.length > 1) {
      const { rowCount } = await client.query(
        "SELECT 1 FROM public.transactions WHERE user_id = $1 AND occurred_on >= $2::date AND occurred_on < $3::date LIMIT 1",
        [userId, previousPeriod.start, previousPeriod.end],
      );
      if (!rowCount) {
        const headings = new Set(currentTab.dates.filter(({ row }) => isDateHeadingMerge(currentTab, row)).map(({ row }) => row));
        if (await emptyPeriodTab(access, id, previous, headings, cleared)) removedSheet = previous.sheetId;
      }
    }
    const destination = findTab(sheetId);
    const destinationPeriod = ownedPeriod(destination, userId);
    if (!intake && match && destination && destinationPeriod && !periodLayoutSignature(destination) && removedSheet !== sheetId) {
      const upgrade = await upgradePeriodTab(access, id, destination, templateFor(destinationPeriod.start, sheetId));
      if (upgrade.length) {
        requests.unshift(...upgrade);
        addToDashboard = { ...destinationPeriod, title: destination.title };
      }
    }
    const dashboard = await dashboardPeriods(access, id, book.tabs.find((tab) => tab.title === "Dashboard"), addToDashboard,
      removedSheet === previous?.sheetId && previousPeriod && previous ? { ...previousPeriod, title: previous.title } : undefined);
    if (dashboard.keepPeriod) removedSheet = missingSource;
    requests.push(...dashboard.requests);
    if (cleared && currentTab && removedSheet !== cleared.sheetId && (!match || cleared.sheetId !== sheetId)) {
      requests.push(...clearEmptyDateHeading(currentTab, cleared));
    }
    if (row !== undefined) {
      if (tag) requests.push(removeMetadata(tag.metadataId));
      if (removedSheet !== sheetId) requests.push(addMetadata(sheetId, row, key, receipt(job.revision, snapshot)));
    }
    if (removedSheet !== undefined && findTab(removedSheet)) requests.push({ deleteSheet: { sheetId: removedSheet } });
    if (requests.length) await google(access, id + ":batchUpdate", { requests });
    if (removedSheet !== undefined) await forgetPeriodTab(client, userId, removedSheet);
    mappedStart ??= ownedPeriod(findTab(sheetId), userId)?.start;
    if (mappedStart && connection.periods[mappedStart] !== sheetId && removedSheet !== sheetId) {
      await client.query(
        "UPDATE public.google_sheet_connections SET periods = periods || jsonb_build_object($2::text, $3::int) WHERE user_id = $1",
        [userId, mappedStart, sheetId],
      );
    }
    if (removedSheet !== sheetId) await saveSheetSnapshots(client, userId, [{ transactionId: job.transaction_id, sheetId, snapshot }]);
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

async function forgetPeriodTab(client: PoolClient, userId: string, sheetId: number) {
  await client.query(
    `UPDATE public.google_sheet_connections SET periods = COALESCE((
       SELECT jsonb_object_agg(key, value) FROM jsonb_each(periods) WHERE value <> to_jsonb($2::int)
     ), '{}'::jsonb) WHERE user_id = $1`,
    [userId, sheetId],
  );
  await client.query("DELETE FROM public.google_sheet_rows WHERE user_id = $1 AND sheet_id = $2", [userId, sheetId]);
}
