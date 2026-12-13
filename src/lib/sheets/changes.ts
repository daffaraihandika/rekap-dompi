import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { saveFinanceTransaction } from "@/lib/finance/transactions";
import { isBlankTransactionRow, review, transactionKey, type Snapshot, type Source } from "./layout";
import { readSheetRows, signature } from "./matching";
import { enqueueSheetLink, type Connection, type Transaction } from "./store";
import { receipt } from "./sync";

type Values = Omit<Transaction, "id">;
export type SheetChange = {
  token: string;
  kind: "new" | "updated" | "missing";
  tab: string;
  row?: number;
  before?: Values;
  after?: Values;
  issue?: string;
};
type Candidate = Awaited<ReturnType<typeof readSheetRows>>["candidates"][number];
type LocalLinks = { id: string; account_id: string | null; asset_id: string | null };
type Account = { id: string; name: string; archived_at: string | null };
type Draft = Omit<SheetChange, "token">;
type Change = {
  preview: SheetChange;
  transaction?: Transaction;
  row?: Candidate;
  accountId?: string | null;
  assetId?: string | null;
  kind?: string;
};

function rowLocation(sheetId: number, row: number) {
  return sheetId + ":" + row;
}

function display({ date, note, kind, account, amount }: Values): Values {
  return { date, note, kind, account, amount };
}

function resolveFields(row: Candidate, transaction: Transaction | undefined, links: LocalLinks | undefined, accounts: Map<string, Account>) {
  if (!Number.isSafeInteger(row.amount) || row.amount < 1 || row.amount > 1e12 || row.note.length > 255) {
    return { issue: "Periksa nominal dan keterangan di Google Sheets." };
  }
  if (transaction?.kind === "investment") {
    if (row.kind !== "investment_pending" || row.note !== transaction.note || !links?.asset_id || !links.account_id) {
      return { issue: "Ubah jenis atau aset tujuan alokasi ini di Dompi." };
    }
    return { kind: "investment", accountId: links.account_id, assetId: links.asset_id };
  }
  if (row.kind === "investment_pending") {
    if (row.snapshot.cells[1]?.numberValue === undefined && row.snapshot.cells[1]?.stringValue === undefined) {
      return { issue: "Tulis alokasi investasi sebagai pengeluaran di Google Sheets." };
    }
    return { kind: "investment_pending", accountId: null, assetId: null };
  }
  if (transaction?.kind === "investment_pending") {
    return { issue: "Selesaikan tinjauan alokasi ini di Portofolio." };
  }
  const account = accounts.get(row.account.trim().toLowerCase());
  if (!account) return { issue: "Tambahkan akun " + row.account + " di Dompi sebelum mengimpor." };
  if (account.archived_at && account.id !== links?.account_id) return { issue: "Aktifkan kembali akun " + row.account + " di Dompi." };
  return { kind: row.kind, accountId: account.id, assetId: null };
}

async function collectChanges(client: PoolClient, userId: string, access: string, connection: Connection) {
  if (!connection.active || !connection.spreadsheet_id) throw review("Aktifkan sinkronisasi Google Sheets terlebih dahulu.");
  const { candidates, transactions, tagged, jobs, grids, metadata, tabs } = await readSheetRows(client, userId, access, connection);
  const { rows: stored } = await client.query<{ transaction_id: string; sheet_id: number; snapshot: Snapshot }>(
    "SELECT transaction_id, sheet_id, snapshot FROM public.google_sheet_rows WHERE user_id = $1", [userId],
  );
  const { rows: accountRows } = await client.query<Account>(
    "SELECT id, name, archived_at FROM public.accounts WHERE user_id = $1", [userId],
  );
  const { rows: links } = await client.query<LocalLinks>(
    "SELECT id, account_id, asset_id FROM public.transactions WHERE user_id = $1", [userId],
  );
  const accounts = new Map(accountRows.map((account) => [account.name.trim().toLowerCase(), account]));
  const localLinks = new Map(links.map((row) => [row.id, row]));
  const before = new Map(transactions.map((transaction) => [transactionKey(transaction.id), transaction]));
  const saved = new Map(stored.map((row) => [row.transaction_id, row]));
  const queue = new Map(jobs.map((job) => [job.transaction_id, job]));
  const tags = new Map<string, typeof metadata>();
  const locations = new Map<string, number>();
  for (const tag of metadata) {
    tags.set(tag.metadataKey, [...(tags.get(tag.metadataKey) ?? []), tag]);
    if (before.has(tag.metadataKey)) {
      const { sheetId, startIndex } = tag.location.dimensionRange;
      const key = rowLocation(sheetId, startIndex);
      locations.set(key, (locations.get(key) ?? 0) + 1);
    }
  }
  const unlinked = new Set(transactions.filter((row) => !tagged.has(transactionKey(row.id))).map(signature));
  const freeRows = candidates.filter((row) => !row.owner);
  const freeSignatures = new Set(freeRows.map(signature));
  const freeSnapshots = new Set(freeRows.map((row) => JSON.stringify(row.snapshot)));
  const reserved = new Set(jobs.flatMap((job) => job.source ? [JSON.stringify(job.source.snapshot)] : []));
  const changes: Change[] = [];
  function add(draft: Draft, context: Omit<Change, "preview">, sourceState?: unknown) {
    const token = createHash("sha256").update(JSON.stringify([
      connection.spreadsheet_id, draft, context.transaction?.id, context.row?.sheetId,
      context.row?.snapshot, context.accountId, context.assetId, context.kind, sourceState,
    ])).digest("base64url");
    changes.push({ preview: { ...draft, token }, ...context });
  }

  for (const row of candidates) {
    const transaction = row.owner ? before.get(row.owner) : undefined;
    const linked = transaction && row.owner ? tags.get(row.owner) : undefined;
    if (row.owner && (!transaction || !linked?.length || queue.get(transaction.id)?.source)) continue;
    const tag = linked?.[0];
    if (tag && tag.metadataValue === receipt(tag.metadataValue.split(":")[0], row.snapshot)) continue;
    if (!transaction && reserved.has(JSON.stringify(row.snapshot))) continue;
    const related = !transaction && unlinked.has(signature(row));
    const ambiguous = tag && (linked!.length !== 1 || locations.get(rowLocation(row.sheetId, row.row)) !== 1);
    const fields = resolveFields(row, transaction, transaction && localLinks.get(transaction.id), accounts);
    const issue = related ? "Ada transaksi Dompi yang cocok. Gunakan Penautan transaksi untuk mencegah duplikat." :
      ambiguous ? "Baris ini punya penanda ganda. Periksa penautannya." : fields.issue;
    add({
      kind: transaction ? "updated" : "new", tab: row.title, row: row.row + 1,
      before: transaction && display(transaction), after: display(row), issue,
    }, { transaction, row, ...fields }, tag?.metadataValue);
  }

  for (const transaction of transactions) {
    if (queue.get(transaction.id)?.source) continue;
    const linked = tags.get(transactionKey(transaction.id)) ?? [];
    const [tag] = linked;
    const last = saved.get(transaction.id);
    const sheetId = tag?.location.dimensionRange.sheetId ?? last?.sheet_id;
    if (sheetId === undefined || !Object.values(connection.periods).includes(sheetId) || linked.length > 1) continue;
    const tab = tabs.find((item) => item.sheetId === sheetId);
    const row = tag?.location.dimensionRange.startIndex;
    const data = grids.get(sheetId);
    if (row !== undefined && (!data || row >= data.rowCount || !isBlankTransactionRow(data, row))) continue;
    // A matching free row may be the same transaction moved in Sheets.
    const issue = freeSignatures.has(signature(transaction)) || (last && freeSnapshots.has(JSON.stringify(last.snapshot))) ?
      "Ada baris lain yang cocok. Periksa apakah transaksi hanya dipindahkan." : undefined;
    add({ kind: "missing", tab: tab?.title ?? "Tab periode tidak tersedia", row: row === undefined ? undefined : row + 1,
      before: display(transaction), issue }, { transaction }, [sheetId, tag?.metadataValue, last?.snapshot]);
  }
  return changes.sort((a, b) => (b.preview.after ?? b.preview.before)!.date.localeCompare((a.preview.after ?? a.preview.before)!.date));
}

export async function previewSheetChanges(client: PoolClient, userId: string, access: string, connection: Connection) {
  return (await collectChanges(client, userId, access, connection)).map(({ preview }) => preview);
}

export async function applySheetChanges(
  client: PoolClient, userId: string, access: string, connection: Connection, tokens: string[], confirmDeletion: boolean,
) {
  const current = new Map((await collectChanges(client, userId, access, connection)).map((change) => [change.preview.token, change]));
  const selected = [...new Set(tokens)].map((token) => {
    const change = current.get(token);
    if (!change || change.preview.issue) throw review("Perubahan sudah bergeser atau tidak bisa diterapkan. Cek perubahan lagi.");
    return change;
  });
  if (!confirmDeletion && selected.some(({ preview }) => preview.kind === "missing")) {
    throw review("Konfirmasi penghapusan transaksi dari Dompi terlebih dahulu.");
  }
  const result = { added: 0, updated: 0, deleted: 0 };
  for (const change of selected) {
    const { transaction, row } = change;
    if (change.preview.kind === "missing" && transaction) {
      await client.query("DELETE FROM public.transactions WHERE user_id = $1 AND id = $2", [userId, transaction.id]);
      await client.query("DELETE FROM public.google_sheet_jobs WHERE user_id = $1 AND transaction_id = $2", [userId, transaction.id]);
      await client.query("DELETE FROM public.google_sheet_rows WHERE user_id = $1 AND transaction_id = $2", [userId, transaction.id]);
      result.deleted++;
    } else if (row && change.kind) {
      const id = await saveFinanceTransaction(client, userId, {
        id: transaction?.id, kind: change.kind, accountId: change.accountId ?? null, assetId: change.assetId ?? null,
        date: row.date, amount: row.amount, note: row.note,
      });
      const source: Source = { sheetId: row.sheetId, row: row.row, snapshot: row.snapshot };
      await enqueueSheetLink(client, userId, id, { ...source, apply: false, intake: true });
      if (transaction) result.updated++;
      else result.added++;
    }
  }
  return result;
}
