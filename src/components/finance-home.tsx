"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { Archive, ArchiveRestore, ArrowLeft, FileSpreadsheet, Pencil, Plus, Trash2, UserRound, Wallet } from "lucide-react";

import { AssetImport } from "@/components/asset-import";
import { FinanceDeleteDialog, FinanceRowActions, FinanceToasts } from "@/components/finance-actions";

type Home = {
  summary: { income: number; expense: number; allocation: number; remaining: number; pendingAllocation: number; start: string; until: string; through: string; today: string };
  profile: { display_name: string; onboarding_completed_at: string | null };
  accounts: Account[];
  allocations: { asset_id: string; name: string; amount_idr: number }[];
};
type Account = {
  id: string;
  name: string;
  kind: keyof typeof kinds;
  opening_balance_idr: number;
  movement_idr: number;
  archived_at: string | null;
  has_transactions: boolean;
};
type Preview = {
  count: number; accounts: string[]; sheets: string[]; fingerprint: string; income: number; expense: number;
  missingAccounts: { sheet: string; row: number; column: "C" | "E" }[];
};
const kinds = { cash: "Tunai", bank: "Rekening bank", ewallet: "Dompet digital", other: "Lainnya" };
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const signedRupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0, signDisplay: "exceptZero" });
const periodDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const financeResetPath = "/api/v1/beranda/reset";
const financeResetConfirmation = "HAPUS";

function AccountActions({ account, busy, edit, archive, remove }: {
  account: Account;
  busy: boolean;
  edit: () => void;
  archive: () => void;
  remove: () => void;
}) {
  return <FinanceRowActions label={`Kelola akun ${account.name}`} busy={busy} actions={[
    { label: "Edit", icon: Pencil, action: edit },
    { label: account.archived_at ? "Aktifkan kembali" : "Arsipkan", icon: account.archived_at ? ArchiveRestore : Archive, action: archive },
    ...(!account.has_transactions ? [{ label: "Hapus permanen", icon: Trash2, action: remove, danger: true }] : []),
  ]} />;
}

export function FinanceHome() {
  const router = useRouter();
  const [home, setHome] = useState<Home>();
  const [mode, setMode] = useState<"home" | "account" | "import">("home");
  const [accountToDelete, setAccountToDelete] = useState<Account>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState<Account>();
  const [accountKind, setAccountKind] = useState<keyof typeof kinds>("cash");
  const [balanceDigits, setBalanceDigits] = useState("0");
  const [file, setFile] = useState<File>();
  const [importAssetValues, setImportAssetValues] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [nameError, setNameError] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [dates, setDates] = useState<{ from: string; to: string }>();
  const [periodQuery, setPeriodQuery] = useState("");
  const [loadedPeriod, setLoadedPeriod] = useState<string>();
  const [periodError, setPeriodError] = useState("");
  const loadingPeriod = periodQuery !== loadedPeriod;
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/beranda" + periodQuery, { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) { router.replace("/masuk"); return; }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message ?? "Beranda belum dapat dimuat.");
        if (!controller.signal.aborted) {
          setHome(result.data);
          setLoadedPeriod(periodQuery);
          setPeriodError("");
        }
      })
      .catch((failure: Error) => {
        if (!controller.signal.aborted) {
          setLoadedPeriod(periodQuery);
          setPeriodError(failure.message);
        }
      });
    return () => controller.abort();
  }, [attempt, periodQuery, router]);

  function navigate(next: typeof mode, account?: Account) {
    setMode(next);
    setNameError("");
    setSelectedAccount(account);
    setAccountKind(account?.kind ?? "cash");
    setBalanceDigits(String(account?.opening_balance_idr ?? 0));
    setError("");
    setImportAssetValues(false);
    setPreview(undefined);
    setFile(undefined);
    requestAnimationFrame(() => heading.current?.focus());
  }

  async function send(path: string, options: RequestInit, showPreview = false) {
    setBusy(true);
    setNameError("");
    setError("");
    try {
      const response = await fetch(path, { method: "POST", ...options });
      if (response.status === 401) { router.replace("/masuk"); return; }
      const result = await response.json();
      if (!response.ok && mode === "account" && result.error?.code === "ACCOUNT_NAME_EXISTS" && accountKind !== "cash") {
        setNameError(result.error.message);
        requestAnimationFrame(() => document.getElementById("finance-account-name")?.focus());
        return;
      }
      if (!response.ok) throw new Error(result.error?.message ?? "Permintaan gagal.");
      if (path === financeResetPath) {
        setConfirmReset(false);
        setDates(undefined);
        setPeriodQuery("");
        toast.success("Data keuangan sudah dihapus. Kamu bisa impor ulang.");
        navigate("home");
        setHome(undefined);
        setAttempt((value) => value + 1);
      } else if (options.method === "DELETE" && accountToDelete) {
        setHome((current) => current && ({
          ...current,
          accounts: current.accounts.filter((account) => account.id !== accountToDelete.id),
        }));
        toast.success(`Akun ${accountToDelete.name} sudah dihapus.`);
        setAccountToDelete(undefined);
        requestAnimationFrame(() => document.getElementById("accounts-heading")?.focus());
      } else if (showPreview) setPreview(result.data);
      else if (path === "/api/v1/onboarding/import?commit=true") {
        // Reload the document to apply the Google Picker page's referrer policy.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/akun/google-sheets?impor=1");
      }
      else {
        navigate("home");
        setHome(undefined);
        setAttempt((value) => value + 1);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Permintaan gagal. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  function setup(data: object) {
    void send("/api/v1/onboarding", {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }

  function manageAccount(id: string, action: { operation: string } & Record<string, unknown>) {
    void send(`/api/v1/accounts/${id}`, {
      method: action.operation === "delete" ? "DELETE" : "PATCH",
      ...(action.operation === "delete" ? {} : {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      }),
    });
  }

  function upload(commit: boolean) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".xlsx") || file.size > 2 * 1024 * 1024) {
      setError("Pilih file .xlsx berukuran maksimal 2 MB.");
      return;
    }
    void send(`/api/v1/onboarding/import?commit=${commit}`, {
      headers: commit && preview ? { "X-Import-Fingerprint": preview.fingerprint } : undefined,
      body: file,
    }, !commit);
  }

  const onboarding = home && home.profile.onboarding_completed_at === null;
  const dateFields = dates ?? { from: home?.summary.start ?? "", to: home?.summary.until ?? "" };
  const invalidDates = Boolean(dates && (!dates.from || !dates.to || dates.from > dates.to ||
    dates.from.length !== 10 || dates.to.length !== 10 || dates.from < "0001-01-01"));

  function changePeriod(field: "from" | "to", value: string) {
    const next = { ...dateFields, [field]: value };
    setDates(next);
    if (next.from.length === 10 && next.to.length === 10 && next.from >= "0001-01-01" && next.from <= next.to) {
      const query = "?" + new URLSearchParams(next);
      if (query !== periodQuery) {
        setPeriodError("");
        setPeriodQuery(query);
      }
    }
  }
  const panelOpen = mode === "account" || mode === "import";
  const title = mode === "account" ? (selectedAccount ? "Edit akun keuangan" : "Tambah akun keuangan")
    : mode === "import" ? "Impor dari Excel"
    : onboarding ? "Mulai dengan caramu" : "Beranda";

  return (
    <div className="finance-shell">
      <header className="finance-header">
        <Link className="wordmark" href="/beranda"><span className="brand-icon"><Wallet size={20} aria-hidden="true" /></span>Rekap Dompi</Link>
        <Link className="finance-profile" href="/akun"><UserRound size={18} aria-hidden="true" /> Akun saya</Link>
      </header>
      <main className="finance-main" aria-busy={busy}>
        {!panelOpen && <h1 tabIndex={-1} ref={heading}>{title}</h1>}
        {home && !onboarding && mode === "home" && (
          <>
            <nav className="finance-feature-toolbar" aria-label="Navigasi keuangan">
              <Link className="primary-button" href="/riwayat?catat=1">Catat transaksi</Link>
              <Link className="finance-outline" href="/riwayat">Riwayat</Link>
              <Link className="finance-outline" href="/portofolio">Portofolio</Link>
            </nav>
            <section className="finance-period" aria-labelledby="finance-period-heading" aria-busy={loadingPeriod}>
              <div className="finance-section-header">
                <h2 id="finance-period-heading">Ringkasan periode</h2>
                <p className="hint">
                  {periodDate.formatRange(new Date(home.summary.start), new Date(home.summary.until))}
                </p>
              </div>
              <fieldset className="finance-period-filter finance-form">
                <legend className="sr-only">Pilih periode transaksi</legend>
                <label>Dari tanggal<input type="date" value={dateFields.from}
                  aria-describedby={invalidDates ? "finance-period-error" : undefined}
                  onChange={(event) => changePeriod("from", event.target.value)} /></label>
                <label>Sampai tanggal<input type="date" value={dateFields.to}
                  aria-describedby={invalidDates ? "finance-period-error" : undefined}
                  onChange={(event) => changePeriod("to", event.target.value)} /></label>
                {dates && <button type="button" className="finance-outline" onClick={() => {
                  setDates(undefined); setPeriodError(""); setPeriodQuery("");
                }}>Periode berjalan</button>}
              </fieldset>
              {invalidDates && <p id="finance-period-error" role="alert" className="hint">Isi kedua tanggal dan pastikan tanggal awal tidak melewati tanggal akhir.</p>}
              {loadingPeriod && <p role="status" className="hint">Memuat data periode…</p>}
              {periodError && <div className="finance-feature-toolbar">
                <p role="alert" className="notice-error">{periodError}</p>
                <button type="button" className="finance-outline" onClick={() => {
                  setPeriodError(""); setLoadedPeriod(undefined); setAttempt((value) => value + 1);
                }}>Coba lagi</button>
              </div>}
              {home.summary.through < home.summary.until && <p className="hint">Data sampai {periodDate.format(new Date(home.summary.through))}</p>}
              <dl className="finance-period-summary">
                <div className="finance-period-remaining">
                  <dt>Sisa kas</dt><dd>{rupiah.format(home.summary.remaining)}</dd>
                  <dd className="finance-period-explanation">Pemasukan setelah dikurangi pengeluaran dan alokasi investasi</dd>
                </div>
                <div><dt>Pemasukan</dt><dd>{rupiah.format(home.summary.income)}</dd></div>
                <div><dt>Pengeluaran</dt><dd>{rupiah.format(home.summary.expense)}</dd></div>
                <div><dt>Alokasi investasi</dt><dd>{rupiah.format(home.summary.allocation)}</dd></div>
              </dl>
            </section>
          </>
        )}
        {!panelOpen && !accountToDelete && !confirmReset && error && <p className="notice-error finance-error" role="alert">{error}</p>}
        {!home && (error || periodError
          ? <>{periodError && <p role="alert" className="notice-error">{periodError}</p>}
            <button className="finance-secondary" onClick={() => { setError(""); setPeriodError(""); setAttempt((value) => value + 1); }}>Coba lagi</button></>
          : <p className="intro" role="status">Memuat beranda…</p>)}
        {home && (mode === "home" || panelOpen) && (
          <div className={panelOpen ? "finance-workspace finance-workspace-edit" : "finance-workspace"}>
            <section className="finance-ledger" aria-labelledby="accounts-heading">
              {onboarding && mode === "home" && <p className="intro">Siapkan tempat menyimpan uangmu atau bawa catatan yang sudah kamu punya.</p>}
              <div className="finance-ledger-header">
                <h2 id="accounts-heading" tabIndex={-1}>Akun keuangan</h2>
                <div className="finance-toolbar">
                  <button type="button" className="finance-outline" disabled={busy || mode === "import"} onClick={() => navigate("import")}>
                    <FileSpreadsheet size={18} strokeWidth={1.5} aria-hidden="true" /> Impor Excel
                  </button>
                  <button type="button" className="primary-button" disabled={busy || mode === "account"} onClick={() => navigate("account")}>
                    <Plus size={18} strokeWidth={1.5} aria-hidden="true" /> Tambah akun
                  </button>
                </div>
              </div>
              {!home.accounts.some((account) => !account.archived_at) && (
                <p className="finance-empty">{home.accounts.length ? "Belum ada akun aktif" : "Belum ada akun keuangan"}</p>
              )}
              {[false, true].map((archived) => {
                const accounts = home.accounts.filter((account) => Boolean(account.archived_at) === archived);
                if (!accounts.length) return null;
                const list = <ul className="finance-ledger-list">{accounts.map((account) => (
                  <li key={account.id}>
                    <div className="finance-account-details">
                      <span><strong>{account.name}</strong><small>{kinds[account.kind]}</small></span>
                      <span><strong>{signedRupiah.format(account.movement_idr)}</strong></span>
                    </div>
                    <AccountActions account={account} busy={busy}
                      edit={() => navigate("account", account)}
                      archive={() => manageAccount(account.id, { operation: archived ? "restore" : "archive" })}
                      remove={() => { setError(""); setAccountToDelete(account); }} />
                  </li>
                ))}</ul>;
                return archived
                  ? <details key="archived" className="finance-archived"><summary>Diarsipkan <span>({accounts.length})</span></summary>{list}</details>
                  : <div key="active" className="finance-active">{list}</div>;
              })}
              {onboarding && mode === "home" && <button className="finance-secondary" disabled={busy} onClick={() => setup({ mode: "skip" })}>{busy ? "Memproses…" : "Lewati dulu"}</button>}
            </section>
            {panelOpen && (
              <section className="finance-account-editor" aria-labelledby="finance-editor-title">
                <button type="button" className="finance-back" disabled={busy} onClick={() => navigate("home")}>
                  <ArrowLeft size={18} strokeWidth={1.5} aria-hidden="true" /> Kembali
                </button>
                <h1 id="finance-editor-title" tabIndex={-1} ref={heading}>{title}</h1>
                {error && <p className="notice-error finance-error" role="alert">{error}</p>}
                {mode === "account" ? <form key={selectedAccount?.id ?? "new"} className="auth-form finance-form" onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  if ((!/^\d+$/.test(balanceDigits) && Number(balanceDigits) !== selectedAccount?.opening_balance_idr) || Number(balanceDigits) > 1e12) {
                    setError("Masukkan saldo awal antara Rp0 dan Rp1.000.000.000.000.");
                    return;
                  }
                  const values = {
                    kind: accountKind, balance: Number(balanceDigits),
                    ...(accountKind === "cash" ? {} : { name: data.get("name") }),
                  };
                  if (selectedAccount) manageAccount(selectedAccount.id, { operation: "edit", ...values });
                  else setup({ mode: "account", ...values });
                }}>
                  <label>Jenis akun<select name="kind" value={accountKind} onChange={(event) => {
                setAccountKind(event.target.value as keyof typeof kinds);
                setNameError("");
                setError("");
              }}>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                  {accountKind !== "cash" && <label>Nama akun<input id="finance-account-name" name="name" aria-invalid={Boolean(nameError)} aria-describedby={nameError ? "finance-account-name-error" : undefined} onChange={() => setNameError("")} defaultValue={selectedAccount?.kind === "cash" ? undefined : selectedAccount?.name} required maxLength={80} placeholder="Contoh: BCA" />{nameError && <span className="field-error" id="finance-account-name-error" role="alert">{nameError}</span>}</label>}
                  <label>Saldo awal (Rp)<input
                    name="balance"
                    type="text"
                    inputMode="numeric"
                    value={balanceDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}
                    onChange={(event) => setBalanceDigits(event.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 13))}
                    required
                  /></label>
                  <button className="primary-button" disabled={busy}>{busy ? "Menyimpan…" : selectedAccount ? "Simpan perubahan" : "Simpan akun"}</button>
                </form> : (
                  <div className="auth-form finance-form">
                    <label>File Excel (.xlsx)<input type="file" accept=".xlsx" disabled={busy} onChange={(event) => {
                      setFile(event.target.files?.[0]);
                      setImportAssetValues(false);
                      setPreview(undefined);
                      setError("");
                    }} /></label>
                    <p className="hint">Unduh Google Sheets sebagai .xlsx. Maksimal 2 MB dan 5.000 transaksi.</p>
                    <p className="hint">Isi Via di kolom C untuk pengeluaran atau di kolom E untuk pemasukan. Via di sisi lain boleh kosong.</p>
                    {file && <button type="button" className="finance-outline" disabled={busy}
                      aria-expanded={importAssetValues} onClick={() => setImportAssetValues((show) => !show)}>
                      Impor nilai aset
                    </button>}
                    {importAssetValues && <AssetImport initialFile={file} today={home.summary.today}
                      onDone={() => setImportAssetValues(false)} />}
                    {preview && <div className="finance-preview" role="status">
                      <h2>{preview.count} transaksi siap diimpor</h2>
                      <p>Tab: {preview.sheets.join(", ")}</p>
                      {preview.accounts.length > 0 && <p>Akun dari kolom Via: {preview.accounts.join(", ")}</p>}
                      <p>Pemasukan {rupiah.format(preview.income)} · Pengeluaran {rupiah.format(preview.expense)}</p>
                      {preview.missingAccounts.length > 0 && <>
                        <h3>{preview.missingAccounts.length} transaksi perlu diisi kolom Via</h3>
                        <p>Isi nama akun pada sisi transaksi yang berisi nominal, lalu unduh ulang sebagai Excel.</p>
                        <ul className="list-disc pl-5">
                          {preview.missingAccounts.map(({ sheet, row, column }) =>
                            <li key={`${sheet}:${column}${row}`}>{sheet} · <strong>{column}{row}</strong> ({column === "C" ? "pengeluaran" : "pemasukan"})</li>)}
                        </ul>
                      </>}
                    </div>}
                    <button className="primary-button" disabled={busy || !file || Boolean(preview?.missingAccounts.length)} onClick={() => upload(Boolean(preview))}>
                      {busy ? "Memproses…" : preview ? "Simpan transaksi" : "Lihat pratinjau"}
                    </button>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
        {home && !onboarding && mode === "home" && (
          <section className="finance-workspace finance-allocations" aria-labelledby="allocations-heading" aria-busy={loadingPeriod}>
            <div className="finance-ledger-header"><h2 id="allocations-heading">Alokasi investasi</h2></div>
            {home.allocations.length || home.summary.pendingAllocation > 0 ? (
              <ul className="finance-ledger-list">
                {home.allocations.map((asset) => (
                  <li key={asset.asset_id}>
                    <div className="finance-account-details">
                      <span>{asset.name}</span>
                      <span><strong>{rupiah.format(asset.amount_idr)}</strong></span>
                    </div>
                  </li>
                ))}
                {home.summary.pendingAllocation > 0 && <li>
                  <div className="finance-account-details">
                    <span>Perlu ditinjau<small><Link href="/portofolio#tinjau-alokasi">Tinjau di Portofolio</Link></small></span>
                    <span><strong>{rupiah.format(home.summary.pendingAllocation)}</strong></span>
                  </div>
                </li>}
              </ul>
            ) : <p className="finance-empty">Belum ada alokasi investasi</p>}
          </section>
        )}
        {home && mode === "home" && <div className="finance-reset">
          <button className="finance-outline" type="button" disabled={busy}
            onClick={() => { setError(""); setConfirmReset(true); }}>
            <Trash2 size={18} strokeWidth={1.5} aria-hidden="true" /> Hapus semua data keuangan
          </button>
        </div>}
        {confirmReset && <FinanceDeleteDialog title="Hapus semua data keuangan?"
          description="Semua transaksi, akun keuangan, aset, penilaian, dan riwayat impor di Rekap Dompi akan dihapus permanen. Sinkronisasi Google Sheets dijeda agar kamu bisa menautkan ulang data setelah impor."
          busy={busy} error={error} confirmationText={financeResetConfirmation}
          cancel={() => { setError(""); setConfirmReset(false); }}
          confirm={() => send(financeResetPath, {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirmation: financeResetConfirmation }),
          })} />}
        {accountToDelete && <FinanceDeleteDialog title="Hapus akun keuangan?"
          description={<>Akun <strong>{accountToDelete.name}</strong> akan dihapus permanen.</>} busy={busy} error={error}
          cancel={() => { setError(""); setAccountToDelete(undefined); }}
          confirm={() => manageAccount(accountToDelete.id, { operation: "delete" })} />}
      </main>
      <FinanceToasts />
    </div>
  );
}
