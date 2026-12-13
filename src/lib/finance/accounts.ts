import "server-only";
import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api";

export type AccountInput = { kind: string; name?: string; balance: number };
type TransactionInput = { account: string; kind: string; date: string; amount: number; note: string };

// Every finance mutation takes this lock so imports, archives and edits for one user serialize.
export async function lockFinance(client: PoolClient, userId: string) {
  await client.query("SELECT user_id FROM public.profiles WHERE user_id = $1 FOR UPDATE", [userId]);
}

export async function completeOnboarding(client: PoolClient, userId: string) {
  await client.query(
    "UPDATE public.profiles SET onboarding_completed_at = coalesce(onboarding_completed_at, now()) WHERE user_id = $1",
    [userId],
  );
}

export async function accountName(client: PoolClient, userId: string, input: AccountInput, excludeId?: string) {
  const name = input.kind === "cash" ? "Tunai" : input.name?.trim();
  if (!name) throw new ApiError(422, "VALIDATION_ERROR", "Isi nama akun terlebih dahulu.");
  const duplicate = await client.query(
    `SELECT 1 FROM public.accounts WHERE user_id = $1 AND lower(btrim(name)) = lower($2)
       AND ($3::uuid IS NULL OR id <> $3)`,
    [userId, name, excludeId ?? null],
  );
  if (duplicate.rowCount) throw new ApiError(409, "ACCOUNT_NAME_EXISTS", "Nama akun sudah dipakai. Gunakan nama lain.");
  return name;
}

export async function importTransactions(client: PoolClient, userId: string, fingerprint: string, entries: TransactionInput[]) {
  await lockFinance(client, userId);
  const imported = await client.query(
    "INSERT INTO public.onboarding_imports (user_id, fingerprint) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [userId, fingerprint],
  );
  if (!imported.rowCount) return;

  const names = [...new Set(entries.map((entry) => entry.account))].filter((name) => name.toLowerCase() !== "alokasi investasi");
  const { rows } = await client.query<{ id: string; name: string; archived_at: Date | null }>(
    "SELECT id, name, archived_at FROM public.accounts WHERE user_id = $1",
    [userId],
  );
  const byName = new Map(rows.map((account) => [account.name.trim().toLowerCase(), account]));
  const accountIds = new Map<string, string>();
  for (const name of names) {
    const key = name.toLowerCase();
    let account = byName.get(key);
    if (account?.archived_at) {
      throw new ApiError(409, "ACCOUNT_ARCHIVED", "File memakai akun yang diarsipkan. Aktifkan kembali akun itu sebelum mengimpor.");
    }
    if (!account) {
      const created = await client.query<{ id: string; name: string; archived_at: Date | null }>(
        `INSERT INTO public.accounts (user_id, name, kind, opening_balance_idr)
         VALUES ($1, $2, 'other', 0) RETURNING id, name, archived_at`,
        [userId, name],
      );
      account = created.rows[0];
      byName.set(key, account);
    }
    accountIds.set(name, account.id);
  }

  const data = entries.map(({ account, ...entry }) => account.toLowerCase() === "alokasi investasi"
    ? { ...entry, kind: "investment_pending", account_id: null }
    : { ...entry, account_id: accountIds.get(account) });
  await client.query(
    `INSERT INTO public.transactions (user_id, account_id, kind, occurred_on, amount_idr, note)
     SELECT $1, r.account_id, r.kind, r.date, r.amount, r.note
     FROM jsonb_to_recordset($2::jsonb) AS r(account_id uuid, kind text, date date, amount bigint, note text)`,
    [userId, JSON.stringify(data)],
  );
  await completeOnboarding(client, userId);
}
