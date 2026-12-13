import "server-only";
import { ApiError } from "@/lib/api";
import { google } from "./google";
import type { Transaction } from "./store";

type Value = { stringValue?: string; numberValue?: number; formulaValue?: string; boolValue?: boolean };
type NumberFormat = { type: string; pattern?: string };
type Cell = {
  userEnteredValue?: Value;
  effectiveValue?: Value;
  note?: string;
  effectiveFormat?: { numberFormat?: NumberFormat };
  userEnteredFormat?: {
    backgroundColor?: object;
    backgroundColorStyle?: object;
    horizontalAlignment?: string;
    numberFormat?: NumberFormat;
    textFormat?: { bold?: boolean };
  };
};
type Row = { values?: Cell[] };
type Merge = { startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number };
export type Tab = {
  sheetId: number; title: string; index?: number; gridProperties: { rowCount: number; columnCount?: number }; sheetType: string;
  developerMetadata?: { metadataKey: string; metadataValue: string }[];
};
type Metadata = { metadataId: number; metadataKey: string; metadataValue: string;
  location: { dimensionRange: { sheetId: number; startIndex: number } } };
export type Snapshot = { date: string; cells: (Value | null)[] };
export type Source = { sheetId: number; row: number; snapshot: Snapshot };
export const review = (message: string) => new ApiError(409, "SHEETS_REVIEW", message);

export function transactionKey(id: string) { return "rekap_dompi_" + id; }

export async function workbook(access: string, id: string, includeMetadata = false) {
  const metadata = includeMetadata ? ",developerMetadata(metadataKey,metadataValue)" : "";
  const book = await google<{ properties: { title: string }; sheets: { properties: Tab; developerMetadata?: Tab["developerMetadata"] }[] }>(
    access, id + "?fields=properties(title),sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount),sheetType)" + metadata + ")",
  );
  return {
    title: book.properties.title,
    tabs: book.sheets.filter(({ properties }) => properties.sheetType === "GRID")
      .map(({ properties, developerMetadata }) => ({ ...properties, developerMetadata })),
  };
}

export async function grid(access: string, id: string, tab: Tab) {
  const range = sheetRange(tab.title) + "!A:E";
  const params = new URLSearchParams({
    ranges: range, fields: "sheets(merges,data(columnMetadata(pixelSize),rowData(values(userEnteredValue,effectiveValue,note,effectiveFormat(numberFormat),userEnteredFormat(backgroundColor,backgroundColorStyle,horizontalAlignment,numberFormat,textFormat(bold))))))",
  });
  const response = await google<{ sheets: { merges?: Merge[]; data?: {
    rowData?: Row[]; columnMetadata?: { pixelSize?: number }[];
  }[] }[] }>(access, id + "?" + params);
  const sheet = response.sheets[0];
  const rows = sheet?.data?.[0]?.rowData ?? [];
  const header = Array.from({ length: 5 }, (_, i) => string(rows[0]?.values?.[i]?.effectiveValue).toLowerCase());
  if (header.join("|") !== "item|outflow|via|inflow|via") {
    throw review("Tab " + tab.title + " perlu header Item | Outflow | Via | Inflow | Via pada A1:E1.");
  }
  const boundary = rows.findLastIndex(hasCellContent) + 1;
  return { rows, boundary, rowCount: tab.gridProperties.rowCount, merges: sheet?.merges ?? [],
    columns: sheet?.data?.[0]?.columnMetadata ?? [] };
}

export function sheetRange(title: string) { return "'" + title.replaceAll("'", "''") + "'"; }

function hasCellContent(row?: Row) {
  return row?.values?.some((cell) => Boolean(cell.userEnteredValue || cell.effectiveValue || cell.note)) ?? false;
}

export function overlapsMerge(data: Awaited<ReturnType<typeof grid>>, row: number) {
  return data.merges.some((merge) => (merge.startColumnIndex ?? 0) < 5 &&
    (merge.endColumnIndex ?? 5) > 0 && row >= (merge.startRowIndex ?? 0) &&
    row < (merge.endRowIndex ?? data.rowCount));
}

export function isBlankTransactionRow(data: Awaited<ReturnType<typeof grid>>, row: number) {
  return row > 0 && !hasCellContent(data.rows[row]) && !overlapsMerge(data, row);
}

export function clearEmptyDateHeading(data: Awaited<ReturnType<typeof grid>> & ReturnType<typeof scan>, clearing: Source) {
  const { sheetId, row, snapshot } = clearing;
  const heading = data.dates.findLast((candidate) => candidate.row < row);
  if (!heading || heading.date !== snapshot.date) return [];
  const end = data.dates.find((candidate) => candidate.row > heading.row)?.row ?? data.boundary;
  for (let index = heading.row + 1; index < end; index++) {
    if (index !== row && !isBlankTransactionRow(data, index)) return [];
  }

  const cells = data.rows[heading.row]?.values ?? [];
  if (cells[0]?.userEnteredValue?.formulaValue || cells[0]?.note || hasCellContent({ values: cells.slice(1) })) return [];
  const range = transactionRowRange(sheetId, heading.row);
  const merged = overlapsMerge(data, heading.row);
  if (merged && !isDateHeadingMerge(data, heading.row)) return [];
  return [
    ...(merged ? [{ unmergeCells: { range } }] : []),
    { repeatCell: { range, cell: {}, fields: "userEnteredValue,userEnteredFormat" } },
  ];
}

export function isDateHeadingMerge(data: Awaited<ReturnType<typeof grid>>, row: number) {
  return data.merges.some((merge) => (merge.startRowIndex ?? 0) === row && merge.endRowIndex === row + 1 &&
    (merge.startColumnIndex ?? 0) === 0 && merge.endColumnIndex === 5);
}

export function transactionPlacement(
  data: Awaited<ReturnType<typeof grid>> & ReturnType<typeof scan>,
  date: string,
  taggedRows: ReadonlySet<number>,
) {
  const free = (row: number) => isBlankTransactionRow(data, row) && !taggedRows.has(row);
  const blocks = data.dates.map((heading, index) => ({ ...heading, next: data.dates[index + 1]?.row }));
  const matching = blocks.filter((block) => block.date === date);
  const block = matching.find(({ row, next }) =>
    data.entries.some((entry) => entry.row > row && entry.row < (next ?? data.boundary))) ?? matching[0];

  if (block) {
    const end = block.next ?? data.boundary;
    for (let row = block.row + 1; row < end; row++) {
      if (free(row)) return { row, heading: false, insert: false };
    }
    if (block.next !== undefined) return { row: block.next, heading: false, insert: true };
  } else {
    const next = blocks.find((candidate) => candidate.date > date);
    if (next) return { row: next.row, heading: true, insert: true };
  }

  const heading = !block;
  let row = data.boundary;
  while (!free(row) || (heading && !free(row + 1))) row++;
  return { row, heading, insert: false };
}

export function transactionRowRange(sheetId: number, row: number, endColumnIndex = 5) {
  return { sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: 0, endColumnIndex };
}

export function copyTransactionFormat(sourceSheet: number, sourceRow: number, targetSheet: number, targetRow: number, endRow = targetRow + 1) {
  const source = transactionRowRange(sourceSheet, sourceRow);
  const destination = { ...transactionRowRange(targetSheet, targetRow), endRowIndex: endRow };
  return ["PASTE_FORMAT", "PASTE_DATA_VALIDATION"].map((pasteType) => ({
    copyPaste: { source, destination, pasteType, pasteOrientation: "NORMAL" },
  }));
}

export function insertedTransactionFormat(
  data: Awaited<ReturnType<typeof grid>> & ReturnType<typeof scan>,
  sheetId: number,
  insertAt: number,
  count: number,
) {
  const previous = data.entries.findLast((entry) => entry.row < insertAt && !overlapsMerge(data, entry.row));
  const next = data.entries.find((entry) => entry.row >= insertAt && !overlapsMerge(data, entry.row));
  const example = previous?.row ?? (next && next.row + count);
  if (example === undefined) return [];
  return copyTransactionFormat(sheetId, example, sheetId, insertAt + count - 1);
}

export function dateHeadingFormat(data: Awaited<ReturnType<typeof grid>>, headings: { row: number }[], sheetId: number, row: number, inserted = 0, sourceSheet = sheetId) {
  const range = (index: number, endColumnIndex = 5) => transactionRowRange(sheetId, index, endColumnIndex);
  const merged = new Set(data.merges.filter((merge) => (merge.startColumnIndex ?? 0) === 0 &&
    merge.endColumnIndex === 5 && merge.endRowIndex === (merge.startRowIndex ?? 0) + 1)
    .map((merge) => merge.startRowIndex ?? 0));
  const source = headings
    .filter(({ row: index }) => {
      const format = data.rows[index]?.values?.[0]?.userEnteredFormat;
      return (sourceSheet !== sheetId || inserted > 0 || index !== row) && merged.has(index) &&
        (format?.textFormat?.bold || format?.backgroundColor || format?.backgroundColorStyle || format?.horizontalAlignment === "LEFT");
    })
    .sort((a, b) => Math.abs(a.row - row) - Math.abs(b.row - row))[0];
  const numberFormat = source && data.rows[source.row]?.values?.[0]?.userEnteredFormat?.numberFormat;
  return [
    ...(source ? [{ copyPaste: {
      source: transactionRowRange(sourceSheet, source.row < row ? source.row : source.row + inserted),
      destination: range(row), pasteType: "PASTE_FORMAT", pasteOrientation: "NORMAL",
    } }] : []),
    { repeatCell: {
      range: range(row, 1),
      cell: { userEnteredFormat: {
        numberFormat: numberFormat?.type === "DATE" ? numberFormat : { type: "DATE", pattern: "d mmm yyyy" },
        ...(source ? {} : { horizontalAlignment: "LEFT", textFormat: { bold: true } }),
      } },
      fields: source ? "userEnteredFormat.numberFormat" :
        "userEnteredFormat.numberFormat,userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat.bold",
    } },
  ];
}

function string(value?: Value) { return value?.stringValue?.trim() ?? ""; }

function dateAt(row: Row) {
  const cell = row.values?.[0];
  if (row.values?.[1]?.userEnteredValue || row.values?.[3]?.userEnteredValue) return "";
  const value = cell?.effectiveValue;
  if (value?.numberValue !== undefined && /^DATE/.test(cell?.effectiveFormat?.numberFormat?.type ?? "")) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(value.numberValue) * 86400000).toISOString().slice(0, 10);
  }
  let date = string(value);
  const local = date.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i);
  if (local) {
    const abbreviation = local[2].slice(0, 3).toLowerCase();
    const month = ({ may: 4, aug: 7, oct: 9, dec: 11 } as Record<string, number>)[abbreviation]
      ?? "jan feb mar apr mei jun jul agu sep okt nov des".split(" ").indexOf(abbreviation);
    if (month < 0) return "";
    date = local[3] + "-" + String(month + 1).padStart(2, "0") + "-" + local[1].padStart(2, "0");
  }
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return "";
  const parsed = new Date(date);
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date ? date : "";
}

function amount(value?: Value) {
  if (value?.numberValue !== undefined) return value.numberValue;
  const cleaned = string(value).replace(/^rp\s*/i, "");
  return /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,00)?$/.test(cleaned) ? Number(cleaned.replaceAll(".", "").replace(",00", "")) : 0;
}

export function scan(data: Awaited<ReturnType<typeof grid>>, sheetId: number) {
  const entries: (Source & Omit<Transaction, "id"> & { formula: boolean })[] = [];
  const dates: { row: number; date: string }[] = [];
  let date = "";
  for (let row = 1; row < data.boundary; row++) {
    const line = data.rows[row];
    if (!line) continue;
    const heading = dateAt(line);
    if (heading) { date = heading; dates.push({ row, date }); continue; }
    const cells = Array.from({ length: 5 }, (_, i) => line.values?.[i]?.userEnteredValue ?? null);
    const effective = line.values?.map((cell) => cell.effectiveValue) ?? [];
    const outgoing = amount(effective[1]);
    const incoming = amount(effective[3]);
    if (!date || Boolean(outgoing) === Boolean(incoming)) continue;
    const account = string(effective[incoming ? 4 : 2]);
    if (!account) continue;
    entries.push({
      row, sheetId, date, snapshot: { date, cells }, formula: cells.some((cell) => cell?.formulaValue !== undefined),
      kind: account.toLowerCase() === "alokasi investasi" ? "investment_pending" : incoming ? "income" : "expense",
      note: string(effective[0]), amount: incoming || outgoing, account,
    });
  }
  return { entries, dates };
}

export async function rowMetadata(access: string, id: string) {
  const response = await google<{ matchedDeveloperMetadata?: { developerMetadata: Metadata }[] }>(
    access, id + "/developerMetadata:search", {
      dataFilters: [{ developerMetadataLookup: { locationType: "ROW", visibility: "PROJECT" } }],
    },
  );
  return response.matchedDeveloperMetadata?.map(({ developerMetadata }) => developerMetadata)
    .filter((item) => item.metadataKey.startsWith("rekap_dompi_")) ?? [];
}

export function addMetadata(sheetId: number, row: number, key: string, revision: string) {
  return { createDeveloperMetadata: { developerMetadata: {
    metadataKey: key, metadataValue: revision, visibility: "PROJECT",
    location: { dimensionRange: { sheetId, dimension: "ROWS", startIndex: row, endIndex: row + 1 } },
  } } };
}

export function removeMetadata(metadataId: number) {
  return { deleteDeveloperMetadata: { dataFilter: { developerMetadataLookup: { metadataId } } } };
}

export function writeRows(sheetId: number, rowIndex: number, values: (Value | null)[][], columnIndex = 0) {
  return { updateCells: {
    start: { sheetId, rowIndex, columnIndex }, fields: "userEnteredValue",
    rows: values.map((line) => ({ values: line.map((value) => value ? { userEnteredValue: value } : {}) })),
  } };
}

export function transactionCells(transaction: Transaction) {
  const note = transaction.note ? { stringValue: transaction.note } : null;
  const value = { numberValue: transaction.amount };
  const account = { stringValue: transaction.kind === "investment" ? "Alokasi Investasi" : transaction.account };
  return transaction.kind === "income" ? [note, null, null, value, account] : [note, value, account, null, null];
}

export const emptyCells = [null, null, null, null, null];
export function equalSnapshot(left: Snapshot, right?: Snapshot) {
  return left.date === right?.date && JSON.stringify(left.cells) === JSON.stringify(right.cells);
}
