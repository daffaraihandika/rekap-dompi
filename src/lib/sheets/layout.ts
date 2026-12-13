import "server-only";
import { ApiError } from "@/lib/api";
import { google } from "./google";
import type { Transaction } from "./store";

type Value = { stringValue?: string; numberValue?: number; formulaValue?: string; boolValue?: boolean };
type Cell = { userEnteredValue?: Value; effectiveValue?: Value; effectiveFormat?: { numberFormat?: { type: string } } };
type Row = { values?: Cell[] };
export type Tab = { sheetId: number; title: string; gridProperties: { rowCount: number }; sheetType: string };
type Metadata = { metadataId: number; metadataKey: string; metadataValue: string;
  location: { dimensionRange: { sheetId: number; startIndex: number } } };
export type Snapshot = { date: string; cells: (Value | null)[] };
export type Source = { sheetId: number; row: number; snapshot: Snapshot };
export const review = (message: string) => new ApiError(409, "SHEETS_REVIEW", message);

export function transactionKey(id: string) { return "rekap_dompi_" + id; }

export async function workbook(access: string, id: string) {
  const book = await google<{ properties: { title: string }; sheets: { properties: Tab }[] }>(
    access, id + "?fields=properties(title),sheets(properties(sheetId,title,gridProperties(rowCount),sheetType))",
  );
  return { title: book.properties.title, tabs: book.sheets.map((sheet) => sheet.properties).filter((tab) => tab.sheetType === "GRID") };
}

export async function grid(access: string, id: string, tab: Tab) {
  const range = "'" + tab.title.replaceAll("'", "''") + "'!A:F";
  const params = new URLSearchParams({ ranges: range, fields: "sheets(data(rowData(values(userEnteredValue,effectiveValue,effectiveFormat(numberFormat)))))" });
  const response = await google<{ sheets: { data?: { rowData?: Row[] }[] }[] }>(access, id + "?" + params);
  const rows = response.sheets[0]?.data?.[0]?.rowData ?? [];
  const header = Array.from({ length: 5 }, (_, i) => string(rows[0]?.values?.[i]?.effectiveValue).toLowerCase());
  const markers = rows.flatMap((row, i) => string(row.values?.[5]?.userEnteredValue) === "DOMPI_RINGKASAN" ? [i] : []);
  if (header.join("|") !== "item|outflow|via|inflow|via" || markers.length !== 1 || markers[0] < 1) {
    throw review("Tab " + tab.title + " perlu header Item | Outflow | Via | Inflow | Via dan penanda DOMPI_RINGKASAN di kolom F.");
  }
  return { rows, boundary: markers[0] };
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

export async function rowMetadata(access: string, id: string, key?: string) {
  const response = await google<{ matchedDeveloperMetadata?: { developerMetadata: Metadata }[] }>(
    access, id + "/developerMetadata:search", {
      dataFilters: [{ developerMetadataLookup: { locationType: "ROW", visibility: "PROJECT", ...(key ? { metadataKey: key } : {}) } }],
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

export function writeRows(sheetId: number, rowIndex: number, values: (Value | null)[][]) {
  return { updateCells: {
    start: { sheetId, rowIndex, columnIndex: 0 }, fields: "userEnteredValue",
    rows: values.map((line) => ({ values: line.map((value) => value ? { userEnteredValue: value } : {}) })),
  } };
}

export function transactionCells(transaction: Transaction) {
  const note = transaction.note ? { stringValue: transaction.note } : null;
  const value = { numberValue: transaction.amount };
  const account = { stringValue: transaction.account };
  return transaction.kind === "income" ? [note, null, null, value, account] : [note, value, account, null, null];
}

export const emptyCells = [null, null, null, null, null];
export function equalSnapshot(left: Snapshot, right?: Snapshot) {
  return left.date === right?.date && JSON.stringify(left.cells) === JSON.stringify(right.cells);
}

export function assertTemplate(data: Awaited<ReturnType<typeof grid>>) {
  if (data.rows.slice(1, data.boundary).some((row) => row.values?.slice(0, 5).some((cell) => cell.userEnteredValue))) {
    throw review("Kosongkan area transaksi pada tab templat sebelum penanda ringkasan.");
  }
}
