import "server-only";
import ExcelJS from "exceljs";
import { ApiError } from "@/lib/api";

type Entry = { account: string; kind: "income" | "expense"; date: string; amount: number; note: string };

const months = "jan feb mar apr mei jun jul agu sep okt nov des".split(" ");
const aliases: Record<string, number> = { may: 4, aug: 7, oct: 9, dec: 11 };

function dateValue(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== "string") return null;
  let iso = value.trim();
  const local = iso.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i);
  if (local) {
    const abbreviation = local[2].slice(0, 3).toLowerCase();
    const month = aliases[abbreviation] ?? months.indexOf(abbreviation);
    if (month < 0) return null;
    iso = `${local[3]}-${String(month + 1).padStart(2, "0")}-${local[1].padStart(2, "0")}`;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

function amount(text: string, value: unknown) {
  if (typeof value === "number") return value;
  const normalized = text.replace(/^rp\s*/i, "").trim();
  if (/^\d{1,3}(\.\d{3})+(,00)?$/.test(normalized)) return Number(normalized.replaceAll(".", "").replace(",00", ""));
  return /^\d+(,00)?$/.test(normalized) ? Number(normalized.replace(",00", "")) : NaN;
}

function cellValue(cell: ExcelJS.Cell): unknown {
  const value = cell.value;
  return value && typeof value === "object" && "result" in value ? value.result : value;
}

function cellText(cell: ExcelJS.Cell) {
  return cell.type === ExcelJS.ValueType.Merge ? "" : cell.text.trim();
}

const maxSize = 2 * 1024 * 1024;

export async function excelBytes(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "FILE_REQUIRED", "Pilih file Excel terlebih dahulu.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxSize) {
        await reader.cancel();
        throw new ApiError(413, "FILE_TOO_LARGE", "Ukuran file maksimal 2 MB.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

async function loadWorkbook(bytes: Buffer) {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(Uint8Array.from(bytes).buffer);
  } catch {
    throw new ApiError(422, "INVALID_WORKBOOK", "File tidak dapat dibaca. Unduh ulang sebagai Excel (.xlsx).");
  }

  return book;
}

export async function parseWorkbook(bytes: Buffer) {
  const book = await loadWorkbook(bytes);
  const entries: Entry[] = [];
  const missingAccounts: { sheet: string; row: number; column: "C" | "E" }[] = [];
  const sheets: string[] = [];
  for (const sheet of book.worksheets) {
    const header = sheet.getRow(1);
    const columns = [1, 2, 3, 4, 5].map((index) => header.getCell(index).text.trim().toLowerCase());
    if (columns.join("|") !== "item|outflow|via|inflow|via") continue;
    sheets.push(sheet.name);
    let currentDate: string | null = null;

    sheet.eachRow((row, index) => {
      if (index === 1) return;
      const [item, outflow, from, inflow, to] = [1, 2, 3, 4, 5].map((column) => row.getCell(column));
      const note = cellText(item);
      const incoming = cellText(inflow);
      const outgoing = cellText(outflow);
      if (!incoming && !outgoing) {
        currentDate = dateValue(cellValue(item)) ?? currentDate;
        return;
      }

      const account = cellText(incoming ? to : from);
      const value = amount(incoming || outgoing, cellValue(incoming ? inflow : outflow));
      if (!currentDate || (incoming && outgoing) || account.length > 80 ||
        note.length > 255 || !Number.isSafeInteger(value) || value < 1 || value > 1e12) {
        throw new ApiError(422, "INVALID_ROW", `Periksa tanggal, nominal, dan kolom Via di tab ${sheet.name}, baris ${index}.`);
      }
      if (account) entries.push({ account, kind: incoming ? "income" : "expense", date: currentDate, amount: value, note });
      else missingAccounts.push({ sheet: sheet.name, row: index, column: incoming ? "E" : "C" });
      if (entries.length + missingAccounts.length > 5000) {
        throw new ApiError(413, "TOO_MANY_ROWS", "Maksimal 5.000 transaksi per file.");
      }
    });
  }

  if (!entries.length && !missingAccounts.length) {
    throw new ApiError(422, "EMPTY_WORKBOOK", "Tidak ada transaksi dengan format Item, Outflow, Via, Inflow, Via.");
  }
  return { entries, sheets, missingAccounts };
}

export async function parseAssetWorkbook(bytes: Buffer) {
  const book = await loadWorkbook(bytes);
  const candidates: { name: string; value: number }[] = [];
  const names = new Set<string>();
  for (const sheet of book.worksheets) {
    let title: ExcelJS.Cell | undefined;
    sheet.eachRow((row) => row.eachCell((cell) => {
      if (cellText(cell).toLowerCase() === "alokasi portofolio aset") title = cell;
    }));
    if (!title) continue;
    const column = Number(title.col);
    const headerIndex = Number(title.row) + 1;
    const header = sheet.getRow(headerIndex);
    if (!/^instrumen\s*\/\s*aset$/i.test(cellText(header.getCell(column))) ||
      cellText(header.getCell(column + 1)).toLowerCase() !== "nilai") continue;
    for (let index = headerIndex + 1; index <= sheet.rowCount; index++) {
      const row = sheet.getRow(index);
      const name = cellText(row.getCell(column));
      if (!name) break;
      const key = name.toLowerCase();
      if (/^total(?:\s|$)/i.test(key) || /^tabungan\s*\(kas\)$/i.test(key)) continue;
      const cell = row.getCell(column + 1);
      const value = amount(cellText(cell), cellValue(cell));
      if (name.length > 80 || !Number.isSafeInteger(value) || value < 0 || value > 1e12 || names.has(key)) {
        throw new ApiError(422, "INVALID_ASSET_ROW", `Periksa nama unik dan nilai aset di tab ${sheet.name}, baris ${index}.`);
      }
      names.add(key);
      candidates.push({ name, value });
      if (candidates.length > 100) throw new ApiError(413, "TOO_MANY_ASSETS", "Maksimal 100 aset per file.");
    }
  }
  if (!candidates.length) {
    throw new ApiError(422, "NO_ASSETS", "Bagian Alokasi Portofolio Aset dengan kolom Instrumen / Aset dan Nilai tidak ditemukan atau kosong.");
  }
  return candidates;
}
