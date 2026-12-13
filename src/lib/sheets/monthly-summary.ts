import "server-only";
import { createHash } from "node:crypto";
import { google } from "./google";
import { sheetRange, writeRows, type Tab } from "./layout";

export const summaryStart = 1;
export const summaryEnd = 20;
export const summaryColumn = 6;
export const summaryEndColumn = 8;
export const summaryTargets = ["H12", "H6", "H18", "H17", "H20"];
const labels: Record<number, string> = {
  2: "Total Pengeluaran", 6: "Total Pengeluaran", 8: "Total Pemasukan", 12: "Total Pemasukan",
  16: "Summary", 17: "Alokasi Investasi", 18: "Sisa Kas Bank", 19: "Pengeluaran", 20: "Savings & Invest Rate",
};
const expenseRows = [3, 4, 5];
const incomeRows = [9, 10, 11];

export type SummaryValue = { stringValue?: string; formulaValue?: string };
type NumberFormat = { type: string; pattern?: string };
type SummaryCell = {
  userEnteredValue?: SummaryValue;
  effectiveValue?: object;
  userEnteredFormat?: { numberFormat?: NumberFormat };
  effectiveFormat?: { numberFormat?: NumberFormat };
  note?: string;
};

export function summaryFingerprint(rows: (SummaryValue | null)[][]) {
  return createHash("sha256").update(JSON.stringify(rows.map((row) => row.map((cell) =>
    cell?.formulaValue?.replace(/[;,]/g, ",") ?? cell?.stringValue ?? cell ?? null)))).digest("base64url");
}

export async function readSummaryArea(access: string, id: string, tab: Tab) {
  if ((tab.gridProperties.columnCount ?? 0) < summaryEndColumn) return;
  const params = new URLSearchParams({
    ranges: sheetRange(tab.title) + "!F1:H20",
    fields: "sheets(merges,data(columnMetadata(pixelSize),rowData(values(userEnteredValue,effectiveValue,note,userEnteredFormat(numberFormat),effectiveFormat(numberFormat)))))",
  });
  const { sheets: [sheet] } = await google<{ sheets: {
    merges?: { startRowIndex?: number; endRowIndex?: number; startColumnIndex?: number; endColumnIndex?: number }[];
    data?: { columnMetadata?: { pixelSize?: number }[]; rowData?: { values?: SummaryCell[] }[] }[];
  }[] }>(access, id + "?" + params);
  const data = sheet?.data?.[0];
  return {
    columns: data?.columnMetadata ?? [],
    cell: (row: number, column: number) => data?.rowData?.[row - 1]?.values?.[column - 5],
    occupied: (data?.rowData ?? []).some(({ values }) => values?.some((cell) =>
      cell.userEnteredValue || cell.effectiveValue || cell.note)) ||
      (sheet?.merges ?? []).some((merge) => (merge.endColumnIndex ?? 0) > 5 &&
        (merge.startColumnIndex ?? 0) < summaryEndColumn && (merge.startRowIndex ?? 0) < summaryEnd),
  };
}

export async function monthlySummary(access: string, id: string, source: Tab) {
  const area = await readSummaryArea(access, id, source);
  if (!area || !Object.entries(labels).every(([row, label]) => area.cell(Number(row), 6)?.userEnteredValue?.stringValue === label)) return;

  const separator = area.cell(17, 7)?.userEnteredValue?.formulaValue?.includes(";") ? ";" : ",";
  const args = (...values: string[]) => values.join(separator);
  const spacedArgs = (...values: string[]) => values.join(separator + " ");
  const names = Object.fromEntries([...expenseRows, ...incomeRows].map((row) => [row, area.cell(row, 6)?.userEnteredValue?.stringValue]));
  if ([...expenseRows, ...incomeRows].some((row) => !names[row]?.trim())) return;
  const criterion = (row: number) => '"' + names[row]!.replaceAll('"', '""') + '"';
  const formulas: Record<number, string> = {
    6: "=SUM(H3:H5)", 12: "=SUM(H9:H11)",
    17: "=SUMIF(" + spacedArgs("C:C", '"Alokasi Investasi"', "B:B") + ")",
    18: "=H12-H6-H17", 19: "=IFERROR(" + spacedArgs("H6/H12", "0") + ")",
    20: "=IFERROR(" + spacedArgs("(H17+H18)/H12", "0") + ")",
  };
  for (const row of expenseRows) formulas[row] = "=SUMIF(" + args("C:C", criterion(row), "B:B") + ")";
  for (const row of incomeRows) formulas[row] = "=SUMIF(" + args("E:E", criterion(row), "D:D") + ")";
  const formatAt = (row: number) => {
    const cell = area.cell(row, 7);
    return cell?.userEnteredFormat?.numberFormat ?? cell?.effectiveFormat?.numberFormat;
  };
  const formats = Object.keys(formulas).map(Number).map((row) => {
    const type = row >= 19 ? "PERCENT" : "CURRENCY";
    const expected = formatAt(row);
    const fallback = formatAt(type === "PERCENT" ? 20 : 6);
    const numberFormat = expected?.type === type ? expected : fallback?.type === type ? fallback :
      { type, pattern: type === "PERCENT" ? "0.00%" : "[$Rp]#,##0" };
    return { row, numberFormat };
  });
  const rows = Array.from({ length: summaryEnd - summaryStart }, (_, index) => {
    const row = index + summaryStart + 1;
    const label = labels[row] ?? names[row];
    return [
      label ? { stringValue: label } : null,
      row === 2 || row === 8 ? { stringValue: "Nilai" } : formulas[row] ? { formulaValue: formulas[row] } : null,
    ];
  });
  return { sourceId: source.sheetId, columns: area.columns, rows, formats, signature: summaryFingerprint(rows) };
}

export function writeMonthlySummary(sheetId: number, summary: NonNullable<Awaited<ReturnType<typeof monthlySummary>>>) {
  const range = { sheetId, startRowIndex: summaryStart, endRowIndex: summaryEnd,
    startColumnIndex: summaryColumn, endColumnIndex: summaryEndColumn };
  return [
    { copyPaste: {
      source: { ...range, sheetId: summary.sourceId }, destination: range, pasteType: "PASTE_FORMAT", pasteOrientation: "NORMAL",
    } },
    writeRows(sheetId, summaryStart, summary.rows, summaryColumn),
    ...summary.formats.map(({ row, numberFormat }) => ({ repeatCell: {
      range: { ...range, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: summaryEndColumn - 1 },
      cell: { userEnteredFormat: { numberFormat } },
      fields: "userEnteredFormat.numberFormat",
    } })),
    { mergeCells: { range: { ...range, startRowIndex: 15, endRowIndex: 16 }, mergeType: "MERGE_ALL" } },
  ];
}
