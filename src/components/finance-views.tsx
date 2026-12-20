"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "react-toastify";
import { AmountInput } from "@/components/amount-input";
import { AssetImport } from "@/components/asset-import";
import { FinanceDeleteDialog, FinanceRowActions, FinanceToasts } from "@/components/finance-actions";
import { AppTopbar } from "@/components/app-topbar";

const money = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 2 });
const labels = { income: "Pemasukan", expense: "Pengeluaran", investment: "Alokasi investasi", investment_pending: "Perlu ditinjau" };

type Asset = { id: string; name: string; value_idr: number | null; valued_on: string | null; allocation_idr: number; archived_at: string | null; has_transactions: boolean };
type Portfolio = { assets: Asset[]; cash: number; investment: number; total: number; missing: number; pending: number; today: string };
type TransactionKind = keyof typeof labels;
type Transaction = {
  id: string; kind: TransactionKind; occurred_on: string; amount_idr: number; note: string;
  account_id: string | null; account_name: string | null; asset_id: string | null; asset_name: string | null;
};
type History = {
  rows: Transaction[]; hasMore: boolean; today: string; assets: Asset[];
  accounts: { id: string; name: string; archived_at: string | null }[];
};

function FinancePage({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <><AppTopbar /><main className="finance-main finance-feature">
    <div className="finance-feature-heading"><h1>{title}</h1>{action}</div>
    {children}
    <FinanceToasts />
  </main></>;
}

function useFinanceData<T>(url: string, refreshKey = 0) {
  const router = useRouter();
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState("");
  const key = `${url}|${revision}|${refreshKey}`;

  useEffect(() => {
    const signal = new AbortController();
    fetch(url, { signal: signal.signal }).then(async (response) => {
      if (response.status === 401) { router.replace("/masuk"); return; }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? "Data gagal dimuat.");
      if (!signal.signal.aborted) { setData(body.data); setLoaded(key); }
    }).catch((failure: Error) => {
      if (!signal.signal.aborted) { setError(failure.message); setLoaded(key); }
    });
    return () => signal.abort();
  }, [url, key, router]);

  async function save(path: string, method: "POST" | "DELETE", payload: object) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (response.status === 401) { router.replace("/masuk"); return false; }
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? "Perubahan gagal disimpan.");
      setRevision((value) => value + 1);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Coba lagi.");
      return false;
    } finally { setBusy(false); }
  }

  return { data, error, busy: busy || loaded !== key, revision, setError, save, reload: () => { setError(""); setRevision((value) => value + 1); } };
}

const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function displayDate(date: string) {
  return dateFormatter.format(new Date(date + "T00:00:00Z"));
}

function formData(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

export function HistoryView({ startRecording }: { startRecording: boolean }) {
  return <FinancePage title="Riwayat transaksi"><TransactionWorkspace startRecording={startRecording} /></FinancePage>;
}

function TransactionWorkspace({ startRecording = false, reviewOnly = false, refreshKey, onChanged }: {
  startRecording?: boolean; reviewOnly?: boolean; refreshKey?: number; onChanged?: () => void;
}) {
  const defaultQuery = reviewOnly ? "kind=investment_pending" : "";
  const [query, setQuery] = useState(defaultQuery);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [formOpen, setFormOpen] = useState(startRecording);
  const [kind, setKind] = useState<Exclude<TransactionKind, "investment_pending">>("expense");
  const [extraRows, setExtraRows] = useState<{ key: string; kind: Exclude<TransactionKind, "investment_pending"> }[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const url = `/api/v1/transactions?page=${page}&${query}`;
  const { data, busy, error, setError, save, reload } = useFinanceData<History>(url, refreshKey);
  const groups = Object.groupBy(data?.rows ?? [], (row) => row.occurred_on);
  const availableAssets = data?.assets.filter((asset) => !asset.archived_at || asset.id === editing?.asset_id) ?? [];
  const reviewing = editing?.kind === "investment_pending";
  const activeAccounts = data?.accounts.filter((account) => !account.archived_at || (!reviewing && account.id === editing?.account_id));

  function openForm(row: Transaction | null) {
    setError("");
    setEditing(row);
    setExtraRows([]);
    setKind(row?.kind === "investment_pending" ? "investment" : row?.kind ?? "expense");
    setFormOpen(true);
    setDeleteTarget(null);
    requestAnimationFrame(() => document.getElementById(reviewOnly ? "transaction-account" : "transaction-kind")?.focus());
  }

  return <>
    {error && !deleteTarget && <p role="alert" className="notice-error">{error}</p>}
    {!data && (error ? <button className="finance-outline" onClick={reload}>Coba lagi</button> : <p role="status">Memuat riwayat…</p>)}
    {data && <>
      <div className={formOpen ? "finance-split finance-split-open" : "finance-split"}>
        <section className="finance-feature-content" aria-label="Daftar transaksi">
          <div className="finance-section-header">
            <h2>{reviewOnly ? "Alokasi dari Excel" : "Daftar transaksi"}</h2>
            {!reviewOnly && <button className="primary-button" onClick={() => openForm(null)} disabled={busy}>Catat transaksi</button>}
          </div>
      {!reviewOnly && <form className="finance-filter finance-form" onSubmit={(event) => event.preventDefault()}
        onChange={(event) => {
          const search = new URLSearchParams(defaultQuery);
          new FormData(event.currentTarget).forEach((value, name) => {
            if (value) search.set(name, String(value));
          });
          setError(""); setPage(1); setQuery(search.toString());
        }}
        onReset={() => { setError(""); setPage(1); setQuery(defaultQuery); }}>
        <label>Dari tanggal<input type="date" name="from" /></label>
        <label>Sampai tanggal<input type="date" name="to" /></label>
        <label>Akun<select name="account"><option value="">Semua akun</option>{data.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        <label>Jenis<select name="kind"><option value="">Semua jenis</option>{(["income", "expense", "investment"] as const).map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
        <button type="reset" className="finance-outline" disabled={query === defaultQuery}>Reset filter</button>
      </form>}
      {deleteTarget && <FinanceDeleteDialog title="Hapus transaksi?" busy={busy} error={error}
        description={<>Transaksi <strong>{deleteTarget.note || labels[deleteTarget.kind]}</strong> senilai {money.format(deleteTarget.amount_idr)} akan dihapus permanen.</>}
        cancel={() => { setDeleteTarget(null); setError(""); }}
        confirm={async () => {
          if (await save("/api/v1/transactions", "DELETE", { id: deleteTarget.id })) {
            if (data.rows.length === 1 && page > 1) setPage(page - 1);
            setDeleteTarget(null);
            onChanged?.();
            toast.success("Transaksi sudah dihapus.");
          }
        }} />}
      {!data.rows.length && <p className="finance-empty">{reviewOnly ? "Semua alokasi sudah ditinjau" : "Tidak ada transaksi untuk filter ini"}</p>}
      <div className="finance-date-groups" aria-busy={busy}>
        {Object.entries(groups).map(([date, rows]) => <section key={date} aria-labelledby={`ledger-${date}`}>
          <h3 id={`ledger-${date}`}><time dateTime={date}>{displayDate(date)}</time></h3>
          <ul className="finance-ledger-list finance-feature-list">{rows?.map((row) => <li key={row.id}>
            <div className="finance-account-details">
              <span><strong>{row.note || labels[row.kind]}</strong><small>{row.kind === "investment_pending" ? "Impor Excel" : labels[row.kind]}{row.account_name ? ` · ${row.account_name}` : ""}{row.asset_name ? ` → ${row.asset_name}` : ""}</small></span>
              <span><strong>{money.format(row.amount_idr)}</strong></span>
            </div>
            <FinanceRowActions label={`Kelola transaksi ${row.note || labels[row.kind]}`} busy={busy} actions={[
              { label: row.kind === "investment_pending" ? "Tinjau" : "Edit", icon: Pencil, action: () => openForm(row) },
              { label: "Hapus", icon: Trash2, danger: true, action: () => { setDeleteTarget(row); setError(""); } },
            ]} />
          </li>)}</ul>
        </section>)}
      </div>
      {(page > 1 || data.hasMore) && <div className="finance-feature-toolbar">
        <button className="finance-outline" disabled={busy || page === 1} onClick={() => { setError(""); setPage(page - 1); }}>Sebelumnya</button>
        <span>Halaman {page}</span>
        <button className="finance-outline" disabled={busy || !data.hasMore} onClick={() => { setError(""); setPage(page + 1); }}>Berikutnya</button>
      </div>}
        </section>
      {formOpen && <form className="finance-feature-panel finance-form finance-workspace-panel" key={editing?.id ?? "new"} onSubmit={async (event) => {
        const fields = formData(event);
        const entries = [{ kind }, ...extraRows].map((row, index) => {
          const field = (name: string) => fields.get(index + "." + name);
          const digits = String(field("amount") ?? "").replaceAll(".", "");
          return { kind: row.kind, accountId: field("account"), assetId: field("asset") || undefined,
            date: field("date"), amount: reviewing ? editing.amount_idr : Number(digits), note: field("note") ?? "" };
        });
        const invalid = entries.findIndex((entry) => !Number.isSafeInteger(entry.amount) || entry.amount < 1 || entry.amount > 1e12);
        if (invalid >= 0) {
          setError("Transaksi " + (invalid + 1) + " · Masukkan nominal antara Rp1 dan Rp1.000.000.000.000.");
          return;
        }
        const payload = editing ? { ...entries[0], id: editing.id } : { transactions: entries };
        if (await save("/api/v1/transactions", "POST", payload)) {
          if (reviewOnly && data.rows.length === 1 && page > 1) setPage(page - 1);
          setFormOpen(false);
          setExtraRows([]);
          onChanged?.();
          toast.success(entries.length > 1 ? entries.length + " transaksi sudah disimpan." : "Transaksi sudah disimpan.");
        }
      }}>
        <h2>{reviewing ? "Tinjau alokasi impor" : editing ? "Edit transaksi" : "Catat transaksi"}</h2>
        {[{ key: "first", kind }, ...extraRows].map((row, index) => <fieldset className="transaction-entry" key={row.key} disabled={busy}>
          {extraRows.length > 0 && <legend className="sr-only">Transaksi {index + 1}</legend>}
          {extraRows.length > 0 && <div className="transaction-entry-heading">
            <span aria-hidden="true">Transaksi {index + 1}</span>
            {index > 0 && <button type="button" className="transaction-remove"
              aria-label={"Hapus transaksi " + (index + 1) + " dari formulir"} title="Hapus dari formulir"
              onClick={() => setExtraRows((current) => current.filter((item) => item.key !== row.key))}>
              <Trash2 size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>}
          </div>}
          <label>Jenis<select id={index === 0 ? "transaction-kind" : undefined} value={row.kind} disabled={reviewing} onChange={(event) => {
              const next = event.target.value as typeof kind;
              if (index === 0) setKind(next);
              else setExtraRows((current) => current.map((item) => item.key === row.key ? { ...item, kind: next } : item));
            }}>
            {(["income", "expense", "investment"] as const).map((value) => <option key={value} value={value}>{labels[value]}</option>)}
          </select></label>
          <label>{row.kind === "investment" ? "Akun sumber" : "Akun"}<select id={index === 0 ? "transaction-account" : undefined} name={index + ".account"} defaultValue={reviewing ? "" : editing?.account_id ?? ""} required>
            <option value="">Pilih akun</option>
            {activeAccounts?.map((account) => <option key={account.id} value={account.id}>{account.name}{account.archived_at ? " (arsip)" : ""}</option>)}
          </select></label>
          {!activeAccounts?.length && <Link href="/beranda">Tambahkan akun di Beranda</Link>}
          {row.kind === "investment" && <label>Aset tujuan<select name={index + ".asset"} defaultValue={editing?.asset_id ?? ""} required>
            <option value="">Pilih aset</option>{availableAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}{asset.archived_at ? " (arsip)" : ""}</option>)}
          </select></label>}
          {row.kind === "investment" && !availableAssets.length && <p className="hint">Tambahkan aset di Portofolio sebelum mengonfirmasi alokasi.</p>}
          <label>Tanggal<input type="date" name={index + ".date"} defaultValue={editing?.occurred_on ?? data.today} readOnly={reviewing} required /></label>
          <label>Nominal (Rp){reviewing
            ? <AmountInput value={editing.amount_idr} readOnly />
            : <AmountInput name={index + ".amount"} defaultValue={editing?.amount_idr.toLocaleString("id-ID")}
              required />}
          </label>
          {row.kind !== "investment" && <label>
            Keterangan<input name={index + ".note"} maxLength={255} defaultValue={editing?.note} />
          </label>}
        </fieldset>)}
        {!editing && <button type="button" className="finance-outline transaction-add" disabled={busy || extraRows.length >= 49}
          onClick={() => setExtraRows((current) => [...current, { key: crypto.randomUUID(), kind: "expense" }])}>
          <Plus size={18} strokeWidth={1.5} aria-hidden="true" />Tambah transaksi
        </button>}
        <div className="finance-feature-toolbar">
          <button type="button" className="finance-outline" disabled={busy} onClick={() => { setFormOpen(false); setError(""); }}>Batal</button>
          <button className="primary-button" disabled={busy}>{busy ? "Menyimpan…" : reviewing ? "Konfirmasi alokasi" : extraRows.length ? "Simpan " + (extraRows.length + 1) + " transaksi" : "Simpan transaksi"}</button>
        </div>
      </form>}
      </div>
    </>}
  </>;
}

export function PortfolioView() {
  const { data, busy, error, revision, setError, save, reload } = useFinanceData<Portfolio>("/api/v1/assets");
  const [showImport, setShowImport] = useState(false);
  const [selected, setSelected] = useState<Asset | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Asset | null>(null);
  const asset = selected === "new" ? null : selected;

  function openAsset(value: Asset | "new") {
    setError("");
    setShowImport(false);
    setSelected(value);
    requestAnimationFrame(() => document.getElementById(value === "new" ? "asset-name" : "asset-value")?.focus());
  }

  return <FinancePage title="Portofolio aset" action={
    <div className="finance-feature-toolbar">
      <button className="finance-outline" disabled={busy} aria-expanded={showImport}
        onClick={() => { setSelected(null); setShowImport((open) => !open); }}>Impor nilai aset</button>
      <button className="primary-button" disabled={busy} onClick={() => openAsset("new")}>Tambah aset</button>
    </div>
  }>
    {error && !deleteTarget && <p role="alert" className="notice-error">{error}</p>}
    {!data ? (error ? <button className="finance-outline" onClick={reload}>Coba lagi</button> : <p role="status">Memuat portofolio…</p>) : <>
      {deleteTarget && <FinanceDeleteDialog title="Hapus aset?" busy={busy} error={error}
        description={<>Aset <strong>{deleteTarget.name}</strong> dan seluruh riwayat penilaiannya akan dihapus permanen.</>}
        cancel={() => { setDeleteTarget(null); setError(""); }}
        confirm={async () => {
          if (await save("/api/v1/assets", "DELETE", { id: deleteTarget.id })) {
            if (asset?.id === deleteTarget.id) setSelected(null);
            setDeleteTarget(null);
            toast.success("Aset sudah dihapus.");
          }
        }} />}
      <div className="finance-summary finance-portfolio-summary">
        <div><span>Total aset tercatat</span><strong>{money.format(data.total)}</strong></div>
        <div><span>Kas dan tabungan</span><strong>{money.format(data.cash)}</strong></div>
        <div><span>Nilai investasi tercatat</span><strong>{money.format(data.investment)}</strong></div>
      </div>
      {showImport && <AssetImport today={data.today} onDone={() => { setShowImport(false); reload(); }} />}
      {data.pending > 0 && <p className="hint">Kas tercatat sudah dikurangi alokasi yang belum memiliki akun sumber.</p>}
      <div className={selected ? "finance-split finance-split-open" : "finance-split"}>
        <section className="finance-feature-content" aria-labelledby="composition-title">
          <div className="finance-section-header"><h2 id="composition-title">Komposisi aset</h2></div>
          {data.missing > 0 && <p className="intro">{data.missing} aset belum dinilai. Nilainya belum masuk total.</p>}
          <ul className="finance-ledger-list finance-feature-list">
            <li>
              <div className="finance-account-details"><span><strong>Kas dan tabungan</strong></span>
                <span><strong>{money.format(data.cash)}</strong>{data.total > 0 && <small>{percent.format(data.cash / data.total)} dari total</small>}</span></div>
              <span className="finance-row-menu-space" aria-hidden="true" />
            </li>
            {data.assets.map((item) => <li key={item.id}>
              <div className="finance-account-details">
                <span><strong>{item.name}</strong>{item.archived_at && <small>Diarsipkan</small>}</span>
                <span><strong>{item.value_idr === null ? "—" : money.format(item.value_idr)}</strong>
                  <small>{item.valued_on
                    ? <>{item.allocation_idr > 0 ? "Penilaian terakhir " : "Nilai per "}<time dateTime={item.valued_on}>{displayDate(item.valued_on)}</time></>
                    : item.value_idr === null ? "Belum dinilai" : "Berdasarkan alokasi tercatat"}</small>
                  {item.valued_on && item.allocation_idr > 0 && <small>+{money.format(item.allocation_idr)} dari alokasi setelah penilaian</small>}
                  {item.value_idr !== null && data.total > 0 && <small>{percent.format(item.value_idr / data.total)} dari total</small>}</span>
              </div>
              <FinanceRowActions label={`Kelola aset ${item.name}`} busy={busy} actions={[
                { label: item.value_idr === null ? "Isi nilai" : "Perbarui nilai", icon: Pencil, action: () => openAsset(item) },
                {
                  label: item.archived_at ? "Aktifkan kembali" : "Arsipkan",
                  icon: item.archived_at ? ArchiveRestore : Archive,
                  action: async () => {
                    if (await save("/api/v1/assets", "POST", { action: "archive", id: item.id, archived: !item.archived_at })) {
                      toast.success(item.archived_at ? "Aset kembali aktif." : "Aset sudah diarsipkan.");
                    }
                  },
                },
                ...(!item.has_transactions ? [{
                  label: "Hapus permanen", icon: Trash2, danger: true,
                  action: () => { setDeleteTarget(item); setError(""); },
                }] : []),
              ]} />
            </li>)}
          </ul>
        </section>
        {selected && <form key={asset?.id ?? "new"} className="finance-feature-panel finance-form finance-workspace-panel" onSubmit={async (event) => {
          const fields = formData(event);
          const raw = String(fields.get("value")).replaceAll(".", "");
          if (!/^\d+$/.test(raw) || Number(raw) > 1e12) {
            setError("Masukkan nilai antara Rp0 dan Rp1.000.000.000.000.");
            return;
          }
          const valuation = { date: fields.get("date"), value: Number(raw) };
          const payload = asset ? { action: "value", id: asset.id, ...valuation }
            : { action: "create", name: fields.get("name"), ...valuation };
          if (await save("/api/v1/assets", "POST", payload)) setSelected(null);
        }}>
          <h2>{asset ? `Nilai aset ${asset.name}` : "Tambah aset"}</h2>
          {!asset && <label>Nama aset<input id="asset-name" name="name" required maxLength={80} placeholder="Contoh: Deposito" /></label>}
          <label>Nilai total aset (Rp)<AmountInput id="asset-value" name="value"
            defaultValue={asset?.value_idr ?? undefined} required /></label>
          <label>Tanggal penilaian<input type="date" name="date" defaultValue={data.today} max={data.today} required /></label>
          <p className="hint">Masukkan nilai seluruh aset pada tanggal penilaian, termasuk alokasi yang sudah tercakup. Alokasi setelah penilaian akan ditambahkan otomatis.</p>
          <div className="finance-feature-toolbar">
            <button type="button" className="finance-outline" disabled={busy} onClick={() => { setError(""); setSelected(null); }}>Batal</button>
            <button className="primary-button" disabled={busy}>{busy ? "Menyimpan…" : asset ? "Simpan penilaian" : "Simpan aset"}</button>
          </div>
        </form>}
      </div>
      {data.pending > 0 && <section id="tinjau-alokasi" className="finance-investment-review" aria-labelledby="investment-review-title">
        <h2 id="investment-review-title">Tinjau alokasi investasi dari Excel</h2>
        <p className="hint">{data.pending} alokasi perlu akun sumber dan aset tujuan.</p>
        <TransactionWorkspace reviewOnly refreshKey={revision} onChanged={reload} />
      </section>}
    </>}
  </FinancePage>;
}
