import "server-only";
import { google } from "./google";
import { sheetRange, writeRows, type Tab } from "./layout";
import { summaryTargets, type SummaryValue } from "./monthly-summary";
import { periodTabTitle } from "./periods";

type DashboardPeriod = { start: string; end: string; title: string };
type GridRange = {
  sheetId: number; startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number;
};
type ChartData = { sourceRange?: { sources?: GridRange[] } };
type Chart = {
  chartId: number;
  spec: { basicChart?: { domains?: { domain?: ChartData }[]; series?: { series?: ChartData }[] } };
};
type DashboardCell = { userEnteredValue?: SummaryValue; effectiveValue?: object; note?: string };
const title = "Rekap Historis Arus Kas & Tabungan Bulanan";
const headers = ["Periode", "Pemasukan", "Pengeluaran", "Tabungan", "Investasi", "Savings Rate"];
const headerRow = 11;
const startColumn = 1;
const dateRangeTitle = /^\d{1,2}\s+\p{L}+.*\s+[-–—]\s+\d{1,2}\s+\p{L}+\.?\s+\d{4}$/u;

function updateCashflowChart(chart: Chart, sheetId: number, endRowIndex: number) {
  const groups = [
    ...(chart.spec.basicChart?.domains ?? []).map(({ domain }) => domain?.sourceRange?.sources),
    ...(chart.spec.basicChart?.series ?? []).map(({ series }) => series?.sourceRange?.sources),
  ];
  if (groups.length < 2 || groups[0]?.[0]?.startColumnIndex !== startColumn) return;
  const sources = groups.flatMap((ranges) => ranges ?? []);
  if (groups.some((ranges) => ranges?.length !== 1) || sources.some((range) =>
    range.sheetId !== sheetId || range.startRowIndex !== headerRow ||
    (range.startColumnIndex ?? 0) < startColumn || (range.endColumnIndex ?? 99) > startColumn + headers.length)) return;
  if (sources.every((range) => range.endRowIndex === undefined || range.endRowIndex === endRowIndex)) return;
  for (const range of sources) if (range.endRowIndex !== undefined) range.endRowIndex = endRowIndex;
  return { updateChartSpec: { chartId: chart.chartId, spec: chart.spec } };
}

export async function dashboardPeriods(
  access: string, id: string, tab: Tab | undefined, add?: DashboardPeriod, remove?: DashboardPeriod,
) {
  const requests: object[] = [];
  if (!tab || (!add && !remove)) return { requests, keepPeriod: false };
  const params = new URLSearchParams({
    ranges: sheetRange(tab.title) + "!B11:G",
    fields: "sheets(data(rowData(values(userEnteredValue,effectiveValue,note))))",
  });
  const [{ sheets: [sheet] }, chartBook] = await Promise.all([
    google<{ sheets: { data?: { rowData?: { values?: DashboardCell[] }[] }[] }[] }>(access, id + "?" + params),
    google<{ sheets: { properties: { sheetId: number }; charts?: Chart[] }[] }>(access,
      id + "?fields=sheets(properties(sheetId),charts(chartId,spec))"),
  ]);
  const rows = sheet?.data?.[0]?.rowData ?? [];
  if (rows[0]?.values?.[0]?.userEnteredValue?.stringValue !== title ||
    !headers.every((header, column) => rows[1]?.values?.[column]?.userEnteredValue?.stringValue === header)) {
    return { requests, keepPeriod: false };
  }
  const valueAt = (row: number) => rows[row - 10]?.values ?? [];
  const populated = (row: number) => valueAt(row).some((cell) => cell.userEnteredValue || cell.effectiveValue || cell.note);
  const caption = (row: number) => valueAt(row)[0]?.userEnteredValue?.stringValue;
  const historical = new Set<number>();
  let boundary = tab.gridProperties.rowCount;
  for (let row = headerRow + 1; row < rows.length + 10; row++) {
    if (!populated(row)) continue;
    const label = caption(row);
    if (!label || !dateRangeTitle.test(label)) { boundary = row; break; }
    historical.add(row);
  }
  const rowFor = (period: DashboardPeriod) => [...historical].find((row) =>
    caption(row) === periodTabTitle(period) || caption(row) === period.title);
  const references = (period: DashboardPeriod) => summaryTargets.map((cell) => "=" + sheetRange(period.title) + "!" + cell);

  let keepPeriod = false;
  let freed: number | undefined;
  if (remove) {
    const row = rowFor(remove);
    if (row !== undefined) {
      const cells = valueAt(row);
      if (cells.some((cell) => cell.note) ||
        !references(remove).every((formula, i) => cells[i + 1]?.userEnteredValue?.formulaValue === formula)) {
        keepPeriod = true;
      } else {
        requests.push(writeRows(tab.sheetId, row, [headers.map(() => null)], startColumn));
        historical.delete(row);
        freed = row;
      }
    }
  }

  if (add && rowFor(add) === undefined) {
    const end = Math.max(headerRow, ...historical);
    const row = end + 1;
    if (row < boundary || row === tab.gridProperties.rowCount) {
      if (row >= tab.gridProperties.rowCount) requests.push({ appendDimension: { sheetId: tab.sheetId, dimension: "ROWS", length: 1 } });
      if (end > headerRow) {
        const range = { sheetId: tab.sheetId, startColumnIndex: startColumn, endColumnIndex: startColumn + headers.length };
        requests.push({ copyPaste: {
          source: { ...range, startRowIndex: end, endRowIndex: end + 1 },
          destination: { ...range, startRowIndex: row, endRowIndex: row + 1 },
          pasteType: "PASTE_FORMAT", pasteOrientation: "NORMAL",
        } });
      }
      requests.push(writeRows(tab.sheetId, row, [[{ stringValue: periodTabTitle(add) },
        ...references(add).map((formulaValue) => ({ formulaValue }))]], startColumn));
      historical.add(row);
    }
  }
  if (freed !== undefined || add) {
    const end = Math.max(headerRow, ...historical) + 1;
    for (const chart of chartBook.sheets.find(({ properties }) => properties.sheetId === tab.sheetId)?.charts ?? []) {
      const change = updateCashflowChart(chart, tab.sheetId, end);
      if (change) requests.push(change);
    }
  }
  return { requests, keepPeriod };
}
