import { createHash } from "node:crypto";
import { ApiError, ok } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { importTransactions } from "@/lib/finance/accounts";
import { excelBytes, parseWorkbook } from "@/lib/onboarding/workbook";

export const POST = authenticatedApi(async (request, { user }) => {
  const bytes = await excelBytes(request);
  const fingerprint = createHash("sha256").update(bytes).digest("hex");
  const { entries, sheets, missingAccounts } = await parseWorkbook(bytes);

  if (new URL(request.url).searchParams.get("commit") === "true") {
    if (request.headers.get("x-import-fingerprint") !== fingerprint) {
      throw new ApiError(409, "IMPORT_CHANGED", "File berubah. Muat ulang pratinjau.");
    }
    if (missingAccounts.length) {
      throw new ApiError(422, "MISSING_IMPORT_ACCOUNTS", "Isi kolom Via yang tercantum di pratinjau sebelum menyimpan.");
    }
    await withUserDatabase(user, (client) => importTransactions(client, user.id, fingerprint, entries));
    return ok({ completed: true });
  }

  return ok({
    fingerprint, sheets, missingAccounts, count: entries.length,
    accounts: [...new Set(entries.map((entry) => entry.account))],
    income: entries.reduce((total, entry) => total + (entry.kind === "income" ? entry.amount : 0), 0),
    expense: entries.reduce((total, entry) => total + (entry.kind === "expense" ? entry.amount : 0), 0),
  });
});
