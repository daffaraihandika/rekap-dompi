import "server-only";
import { createHash } from "node:crypto";
import { google } from "./google";
import { copyTransactionFormat, dateHeadingFormat, grid, overlapsMerge, scan, sheetRange, transactionRowRange, writeRows, type Source, type Tab } from "./layout";
import { monthlySummary, readSummaryArea, summaryColumn, summaryEnd, summaryEndColumn, summaryFingerprint,
  summaryStart, writeMonthlySummary, type SummaryValue } from "./monthly-summary";
import { periodTabTitle } from "./periods";

type Period = { start: string; end: string };
const headers = ["Item", "Outflow", "Via", "Inflow", "Via"];
const periodKey = (userId: string) => "rekap_dompi_period_" + userId;
const layoutKey = "rekap_dompi_period_layout_v2";

export function periodLayoutSignature(tab: Tab | undefined) {
  return tab?.developerMetadata?.find(({ metadataKey }) => metadataKey === layoutKey)?.metadataValue;
}

export function ownedPeriod(tab: Tab | undefined, userId: string): Period | undefined {
  const value = tab?.developerMetadata?.find(({ metadataKey }) => metadataKey === periodKey(userId))?.metadataValue;
  if (!value || !/^\d{4}-\d\d-\d\d\/\d{4}-\d\d-\d\d$/.test(value)) return;
  const [start, end] = value.split("/");
  if (start < end) return { start, end };
}

export function periodSheetId(spreadsheetId: string, userId: string, period: Period) {
  return (createHash("sha256").update([spreadsheetId, userId, period.start].join(":")).digest().readUInt32BE() & 0x7fffffff) || 1;
}

export async function createPeriodTab(
  access: string, spreadsheetId: string, sheetId: number, period: Period, userId: string, example?: Tab,
) {
  const rowCount = example?.gridProperties.rowCount ?? 200;
  const requests: object[] = [
    { addSheet: { properties: { sheetId, title: periodTabTitle(period), index: 0,
      gridProperties: { rowCount, columnCount: Math.max(summaryEndColumn, example?.gridProperties.columnCount ?? 26), frozenRowCount: 1 } } } },
    { createDeveloperMetadata: { developerMetadata: {
      metadataKey: periodKey(userId), metadataValue: period.start + "/" + period.end,
      visibility: "PROJECT", location: { sheetId },
    } } },
  ];
  const data = example && await grid(access, spreadsheetId, example);
  if (example && data) {
    const layout = scan(data, example.sheetId);
    requests.push({ copyPaste: {
      source: transactionRowRange(example.sheetId, 0), destination: transactionRowRange(sheetId, 0),
      pasteType: "PASTE_FORMAT", pasteOrientation: "NORMAL",
    } });
    data.columns.forEach(({ pixelSize }, index) => {
      if (!pixelSize) return;
      requests.push({ updateDimensionProperties: {
        range: { sheetId, dimension: "COLUMNS", startIndex: index, endIndex: index + 1 },
        properties: { pixelSize }, fields: "pixelSize",
      } });
    });
    requests.push(...dateHeadingFormat(data, layout.dates, sheetId, 1, 0, example.sheetId));
    const exampleRow = layout.entries.find(({ row }) => !overlapsMerge(data, row));
    if (exampleRow) requests.push(...copyTransactionFormat(example.sheetId, exampleRow.row, sheetId, 2, rowCount));
  } else {
    requests.push({ repeatCell: {
      range: transactionRowRange(sheetId, 1, 1),
      cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "d mmm yyyy" },
        horizontalAlignment: "LEFT", textFormat: { bold: true } } },
      fields: "userEnteredFormat",
    } });
  }
  requests.push(writeRows(sheetId, 0, [headers.map((stringValue) => ({ stringValue }))]));
  const summary = example && await monthlySummary(access, spreadsheetId, example);
  if (summary) requests.push(...prepareSummary(sheetId, summary));
  return { requests, hasSummary: Boolean(summary) };
}

function prepareSummary(sheetId: number, summary: NonNullable<Awaited<ReturnType<typeof monthlySummary>>>) {
  return [
    ...summary.columns.flatMap(({ pixelSize }, index) => pixelSize ? [{ updateDimensionProperties: {
      range: { sheetId, dimension: "COLUMNS", startIndex: index + 5, endIndex: index + 6 },
      properties: { pixelSize }, fields: "pixelSize",
    } }] : []),
    ...writeMonthlySummary(sheetId, summary),
    { createDeveloperMetadata: { developerMetadata: {
      metadataKey: layoutKey, metadataValue: summary.signature, visibility: "PROJECT", location: { sheetId },
    } } },
  ];
}

export async function upgradePeriodTab(access: string, id: string, tab: Tab, example: Tab | undefined) {
  if (!example || example.sheetId === tab.sheetId || periodLayoutSignature(tab)) return [];
  const [destination, summary] = await Promise.all([readSummaryArea(access, id, tab), monthlySummary(access, id, example)]);
  if (!summary || destination?.occupied) return [];
  const [source, target] = await Promise.all([grid(access, id, example), grid(access, id, tab)]);
  const requests: object[] = [{ updateSheetProperties: { properties: { sheetId: tab.sheetId, index: 0 }, fields: "index" } }];
  const columns = tab.gridProperties.columnCount ?? summaryEndColumn;
  if (columns < summaryEndColumn) requests.push({ appendDimension: {
    sheetId: tab.sheetId, dimension: "COLUMNS", length: summaryEndColumn - columns,
  } });
  const rowCount = Math.max(source.rowCount, target.rowCount, summaryEnd);
  if (rowCount > target.rowCount) requests.push({ appendDimension: {
    sheetId: tab.sheetId, dimension: "ROWS", length: rowCount - target.rowCount,
  } });
  const styleRow = scan(source, example.sheetId).entries.find(({ row }) => !overlapsMerge(source, row));
  if (styleRow && target.boundary < rowCount) {
    requests.push(...copyTransactionFormat(example.sheetId, styleRow.row, tab.sheetId, target.boundary, rowCount));
  }
  requests.push(...prepareSummary(tab.sheetId, summary));
  return requests;
}

type WholeCell = {
  userEnteredValue?: SummaryValue & { numberValue?: number };
  effectiveValue?: object;
  note?: string;
};

export async function emptyPeriodTab(
  access: string, spreadsheetId: string, tab: Tab, headings: ReadonlySet<number>, clearing: Source,
) {
  const params = new URLSearchParams({
    ranges: sheetRange(tab.title),
    fields: "sheets(data(rowData(values(userEnteredValue,effectiveValue,note))))",
  });
  const [{ sheets: [sheet] }, objectBook] = await Promise.all([
    google<{ sheets: { data?: { rowData?: { values?: WholeCell[] }[] }[] }[] }>(access, spreadsheetId + "?" + params),
    google<{ sheets: { properties: { sheetId: number }; charts?: object[]; protectedRanges?: object[];
      filterViews?: object[]; basicFilter?: object }[] }>(access,
      spreadsheetId + "?fields=sheets(properties(sheetId),charts(chartId),protectedRanges(protectedRangeId),filterViews(filterViewId),basicFilter)"),
  ]);
  const rows = sheet?.data?.[0]?.rowData;
  const objects = objectBook.sheets.find(({ properties }) => properties.sheetId === tab.sheetId);
  if (!rows || !objects || objects.charts?.length || objects.protectedRanges?.length || objects.filterViews?.length || objects.basicFilter) return false;
  if (!headers.every((header, column) => rows[0]?.values?.[column]?.userEnteredValue?.stringValue === header)) return false;
  const clearedCells = Array.from({ length: headers.length }, (_, column) =>
    rows[clearing.row]?.values?.[column]?.userEnteredValue ?? null);
  if (JSON.stringify(clearedCells) !== JSON.stringify(clearing.snapshot.cells)) return false;
  const signature = periodLayoutSignature(tab);
  const trustedSummary = signature && signature === summaryFingerprint(
    Array.from({ length: summaryEnd - summaryStart }, (_, row) =>
      Array.from({ length: summaryEndColumn - summaryColumn }, (_, column) =>
        rows[row + summaryStart]?.values?.[column + summaryColumn]?.userEnteredValue ?? null)),
  );

  return rows.every(({ values = [] }, row) => values.every(({ userEnteredValue, effectiveValue, note }, column) => {
    if (note) return false;
    if (trustedSummary && row >= summaryStart && row < summaryEnd && column >= summaryColumn && column < summaryEndColumn) return true;
    if (row === clearing.row && column < headers.length) return Boolean(userEnteredValue) || !effectiveValue;
    if (row === 0 && column < headers.length && userEnteredValue?.stringValue === headers[column]) return true;
    if (column === 0 && headings.has(row) && typeof userEnteredValue?.numberValue === "number") return true;
    return !userEnteredValue && !effectiveValue;
  }));
}
