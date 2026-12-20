"use client";

import { useEffect, useState } from "react";
import { FinanceDeleteDialog } from "@/components/finance-actions";
import { AppTopbar } from "@/components/app-topbar";
import type { SheetChange } from "@/lib/sheets/changes";

const endpoint = "/api/v1/sheets";
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
type Tab = { sheetId: number; title: string };
type Status = {
  available: boolean; authorized: boolean; active: boolean; id?: string; title?: string;
  periods?: Record<string, number>; periodStartDay: number; lastSyncedAt?: string;
  jobs?: { id: string; status: "pending" | "review"; error?: string }[];
};
type Transaction = { id: string; date: string; note: string; kind: string; account: string; amount: number };
type Row = Omit<Transaction, "id"> & { row: number; sheetId: number; title: string; snapshot: object; owner: string | null };
type Preview = { matches: { transaction: Transaction; row: Row }[]; unmatched: Transaction[]; candidates: Row[]; digest: string };
type PickerBuilder = {
  setAppId(value: string): PickerBuilder; setDeveloperKey(value: string): PickerBuilder;
  setOAuthToken(value: string): PickerBuilder; setOrigin(value: string): PickerBuilder;
  addView(value: unknown): PickerBuilder;
  setCallback(value: (result: { action: string; docs?: { id: string }[] }) => void): PickerBuilder;
  build(): { setVisible(open: boolean): void };
};
type PickerWindow = Window & {
  gapi?: { load(name: string, callback: { callback: () => void; onerror: () => void; timeout: number; ontimeout: () => void }): void };
  google?: { picker: { PickerBuilder: new () => PickerBuilder; ViewId: { SPREADSHEETS: string } } };
};

async function request<T>(url: string, payload?: object, method?: string): Promise<T> {
  const response = await fetch(url, {
    method: method ?? (payload ? "POST" : "GET"),
    headers: payload ? { "Content-Type": "application/json" } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? "Permintaan gagal.");
  return body.data;
}

let pickerLoading: Promise<void> | undefined;
function loadPicker() {
  const browser = window as PickerWindow;
  if (browser.google?.picker) return Promise.resolve();
  pickerLoading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    const fail = () => { script.remove(); reject(new Error("Google Picker gagal dimuat.")); };
    script.onerror = fail;
    script.onload = () => browser.gapi?.load("picker", { callback: resolve, onerror: fail, timeout: 8000, ontimeout: fail });
    document.head.append(script);
  }).catch((error) => { pickerLoading = undefined; throw error; });
  return pickerLoading;
}

function describe(row: Omit<Transaction, "id">) {
  const kinds: Record<string, string> = { income: "Pemasukan", expense: "Pengeluaran", investment: "Alokasi investasi", investment_pending: "Alokasi investasi" };
  return [row.date, row.note || "Tanpa keterangan", kinds[row.kind] || row.kind, row.account, rupiah.format(row.amount)].join(" · ");
}

const changeLabels = { new: "Transaksi baru", updated: "Transaksi berubah", missing: "Baris hilang dari Sheets" };

export function SheetsView({ imported, oauthFailed }: { imported: boolean; oauthFailed: boolean }) {
  const [status, setStatus] = useState<Status>();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [periods, setPeriods] = useState<Record<number, string>>({});
  const [preview, setPreview] = useState<Preview>();
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState(oauthFailed ? "Otorisasi Google gagal. Coba hubungkan kembali." : "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [disconnect, setDisconnect] = useState(false);
  const [periodDay, setPeriodDay] = useState(1);
  const [advanced, setAdvanced] = useState(false);
  const [changes, setChanges] = useState<SheetChange[]>();
  const [selection, setSelection] = useState<string[]>([]);
  const [visibleChanges, setVisibleChanges] = useState(25);
  const [confirmDeletion, setConfirmDeletion] = useState(false);

  useEffect(() => {
    let mounted = true;
    const load = () => request<Status>(endpoint).then((result) => { if (mounted) setStatus(result); })
      .catch((failure: Error) => { if (mounted) setError(failure.message); });
    void load();
    const timer = window.setInterval(load, 15000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Coba lagi."); }
    finally { setBusy(false); }
  }

  async function selectFile(id: string) {
    const result = await request<{ tabs: Tab[]; suggestion: { periodDay: number; dates: Record<number, string>; detected: number } }>(
      endpoint, { action: "select", id },
    );
    const state = await request<Status>(endpoint);
    setStatus(state);
    setTabs(result.tabs);
    setPeriodDay(result.suggestion.periodDay);
    setPeriods(result.suggestion.dates);
    if (result.suggestion.detected) setNotice("Tanggal terisi otomatis untuk " + result.suggestion.detected + " tab. Periksa sebelum menyimpan.");
    setPreview(undefined);
    setChanges(undefined);
    setSelection([]);
  }

  async function connectFile(id: string) {
    const result = await request<{ periods: number; linked: number; needsReview: number }>(endpoint, { action: "connect", id });
    setStatus(await request<Status>(endpoint));
    setPreview(undefined);
    setChanges(undefined);
    setSelection([]);
    setNotice("Spreadsheet terhubung. " + result.periods + " periode dikenali" +
      (result.linked ? " dan " + result.linked + " transaksi dipasangkan" : "") +
      (result.needsReview ? ". " + result.needsReview + " transaksi belum dapat dipasangkan. Detail tersedia di Pengaturan lanjutan." : "."));
  }

  async function checkChanges() {
    setChanges(await request<SheetChange[]>(endpoint, { action: "preview-changes" }));
    setSelection([]);
    setVisibleChanges(25);
  }

  async function applyChanges(confirmed: boolean) {
    const result = await request<{ added: number; updated: number; deleted: number }>(endpoint,
      { action: "apply-changes", tokens: selection, confirmDeletion: confirmed });
    setChanges((list) => list?.filter(({ token }) => !selection.includes(token)));
    setPreview(undefined);
    setSelection([]);
    setConfirmDeletion(false);
    setNotice([
      result.added ? result.added + " diimpor" : "",
      result.updated ? result.updated + " diperbarui" : "",
      result.deleted ? result.deleted + " dihapus" : "",
    ].filter(Boolean).join(" · "));
    setStatus(await request<Status>(endpoint));
  }

  async function pick() {
    const [data] = await Promise.all([
      request<{ access: string; apiKey: string; projectNumber: string }>(endpoint, { action: "picker" }),
      loadPicker(),
    ]);
    const picker = (window as PickerWindow).google?.picker;
    if (!picker) throw new Error("Google Picker gagal dimuat.");
    new picker.PickerBuilder().addView(picker.ViewId.SPREADSHEETS)
      .setAppId(data.projectNumber).setDeveloperKey(data.apiKey).setOAuthToken(data.access).setOrigin(window.location.origin)
      .setCallback((result) => {
        const chosen = result.docs?.[0]?.id;
        if (result.action === "picked" && chosen) void run(() => connectFile(chosen));
      }).build().setVisible(true);
  }

  const choices = preview?.candidates.filter((row) => (!row.owner || row.owner === "rekap_dompi_" + target) &&
    (row.title + " " + describe(row)).toLowerCase().includes(search.trim().toLowerCase())).slice(0, 80);
  const transactionChoices = preview ? [...preview.unmatched,
    ...(status?.jobs ?? []).filter((job) => job.status === "review" && !preview.unmatched.some((row) => row.id === job.id))
      .map((job) => ({ id: job.id, date: "", note: "Transaksi yang dihapus · " + job.id, kind: "", account: "", amount: 0 })),
  ] : [];
  const removals = changes?.filter((change) => change.kind === "missing" && selection.includes(change.token)).length ?? 0;

  return <><AppTopbar /><main className="finance-main finance-feature sheets-page">
    <h1>Google Sheets</h1>
    {imported && <p role="status">Impor selesai. Hubungkan spreadsheet asal untuk menyinkronkan transaksi.</p>}
    {error && <p className="notice-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!status && !error && <p role="status">Memuat koneksi…</p>}
    {status && !status.available && <p className="intro">Integrasi Google Sheets belum dikonfigurasi di server.</p>}
    {status?.available && <div className="sheets-sections" aria-busy={busy}>
      <section className="finance-feature-panel" aria-labelledby="sheets-connection">
        <h2 id="sheets-connection">Koneksi</h2>
        {status.id && <a href={"https://docs.google.com/spreadsheets/d/" + status.id + "/edit"} target="_blank" rel="noreferrer">{status.title}</a>}
        <p role="status">{!status.authorized ? "Belum terhubung" : status.active
          ? status.jobs?.some((job) => job.status === "review") ? "Perlu ditinjau"
            : status.jobs?.length ? "Menunggu sinkronisasi" : "Tersinkron"
          : Object.keys(status.periods ?? {}).length ? "Sinkronisasi belum aktif" : "Menunggu pengaturan"}</p>
        {status.id && !status.active && <p className="hint">
          Hubungkan untuk menyiapkan periode dan transaksi secara otomatis
        </p>}
        {status.lastSyncedAt && <p className="hint">Sinkron terakhir {new Date(status.lastSyncedAt).toLocaleString("id-ID")}</p>}
        <div className="finance-feature-toolbar">
          {status.id && !status.active && <button className="primary-button"
            disabled={busy} onClick={() => run(() => connectFile(status.id!))}>Hubungkan dan sinkronkan</button>}
          {!status.authorized && <button className="primary-button" disabled={busy} onClick={() => run(async () => {
            window.location.assign((await request<{ url: string }>(endpoint + "/oauth", {})).url);
          })}>Hubungkan Google Sheets</button>}
          {status.authorized && !status.id && <button className="primary-button" disabled={busy}
            onClick={() => run(pick)}>Pilih spreadsheet dan hubungkan</button>}
        </div>
        {status.authorized && <details onToggle={(event) => setAdvanced(event.currentTarget.open)}>
          <summary>Pengaturan lanjutan</summary>
          <div className="finance-feature-toolbar">
            <button className="finance-outline" disabled={busy} onClick={() => run(async () => {
              window.location.assign((await request<{ url: string }>(endpoint + "/oauth", {})).url);
            })}>Otorisasi ulang Google</button>
            {status.id && <button className="finance-outline" disabled={busy}
              onClick={() => run(() => connectFile(status.id!))}>Periksa dan hubungkan ulang</button>}
            {status.id && <button className="finance-outline" disabled={busy}
              onClick={() => run(() => selectFile(status.id!))}>Atur tab dan periode</button>}
            <button className="finance-outline" disabled={busy} onClick={() => setDisconnect(true)}>Putuskan koneksi</button>
          </div>
        </details>}
        {disconnect && <div className="finance-feature-toolbar">
          <p>Putuskan koneksi dan batalkan semua perubahan yang menunggu?</p>
          <button className="finance-outline" disabled={busy} onClick={() => setDisconnect(false)}>Batal</button>
          <button className="finance-delete-confirm" disabled={busy} onClick={() => run(async () => {
            await request(endpoint, undefined, "DELETE");
            setStatus(await request<Status>(endpoint));
            setTabs([]); setPreview(undefined); setDisconnect(false); setChanges(undefined); setSelection([]);
          })}>Putuskan</button>
        </div>}
      </section>

      {advanced && !!tabs.length && <form className="finance-feature-panel finance-form sheets-form" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const selected = Object.entries(periods).filter(([, date]) => date);
          const mapping = Object.fromEntries(selected.map(([id, date]) => [date, Number(id)]));
          if (Object.keys(mapping).length !== selected.length) throw new Error("Satu tanggal awal periode hanya bisa dipakai oleh satu tab.");
          await request(endpoint, { action: "configure", periods: mapping, periodDay });
          setChanges(undefined); setSelection([]);
          setStatus(await request<Status>(endpoint));
          setPreview(await request<Preview>(endpoint, { action: "preview" }));
        });
      }}>
        <h2>Tab dan periode</h2>
        <label>Hari awal periode<input type="number" min="1" max="31" required value={periodDay}
          onChange={(event) => setPeriodDay(Number(event.target.value))} /></label>
        <p className="hint">Tanggal terisi dari nama tab yang dikenali. Kamu bisa memperbaikinya jika perlu. Hari awal juga dipakai untuk periode berjalan di Beranda.</p>
        <div className="sheets-periods">{tabs.map((tab) =>
          <label key={tab.sheetId}>{tab.title}<input type="date" value={periods[tab.sheetId] ?? ""}
            onChange={(event) => setPeriods({ ...periods, [tab.sheetId]: event.target.value })} /></label>)}</div>
        <button className="primary-button" disabled={busy}>Simpan dan lihat pratinjau</button>
      </form>}

      {status.active && <section className="finance-feature-panel" aria-labelledby="sheets-changes">
        <h2 id="sheets-changes">Perubahan dari Google Sheets</h2>
        <div className="finance-feature-toolbar">
          <button className="finance-outline" type="button" disabled={busy} onClick={() => run(checkChanges)}>
            Cek perubahan dari Google Sheets
          </button>
        </div>
        {changes?.length === 0 && <p role="status">Tidak ada perubahan yang perlu diterapkan.</p>}
        {!!changes?.length && <>
          <ul className="finance-ledger-list sheet-change-list">{changes.slice(0, visibleChanges).map((change) => (
            <li key={change.token}>
              <label>
                <input type="checkbox" checked={selection.includes(change.token)} disabled={busy || Boolean(change.issue) ||
                  (selection.length >= 100 && !selection.includes(change.token))}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelection((current) => checked ? [...current, change.token] : current.filter((token) => token !== change.token));
                  }} />
                <span>
                  <strong>{changeLabels[change.kind]}</strong>
                  <small>{change.tab}{change.row ? ", baris " + change.row : ""}</small>
                  {change.before && <small>Di Dompi · {describe(change.before)}</small>}
                  {change.after && <small>Di Sheets · {describe(change.after)}</small>}
                  {change.issue && <small>{change.issue}</small>}
                </span>
              </label>
            </li>
          ))}</ul>
          <div className="finance-feature-toolbar">
            {visibleChanges < changes.length && <button className="finance-outline" type="button" disabled={busy}
              onClick={() => setVisibleChanges((count) => count + 25)}>Muat lebih banyak</button>}
            <button className="primary-button" type="button" disabled={busy || !selection.length}
              onClick={() => removals ? setConfirmDeletion(true) : void run(() => applyChanges(false))}>
              Terapkan pilihan{selection.length ? " (" + selection.length + ")" : ""}
            </button>
          </div>
        </>}
      </section>}
      {confirmDeletion && <FinanceDeleteDialog title={"Hapus " + removals + " transaksi dari Dompi?"}
        description="Pastikan barisnya memang dihapus dari Google Sheets. Perubahan lain yang dipilih juga akan diterapkan."
        busy={busy} error={error} cancel={() => setConfirmDeletion(false)} confirm={() => run(() => applyChanges(true))} />}

      {advanced && !!Object.keys(status.periods ?? {}).length && <section className="finance-feature-panel" aria-labelledby="sheets-match">
        <h2 id="sheets-match">Penautan transaksi</h2>
        <div className="finance-feature-toolbar">
          <button className="finance-outline" disabled={busy} onClick={() => run(async () => {
            setPreview(await request<Preview>(endpoint, { action: "preview" }));
          })}>Muat pratinjau</button>
          {preview && !status.active && <button className="primary-button" disabled={busy}
            onClick={() => run(async () => {
              await request(endpoint, { action: "activate" });
              setStatus(await request<Status>(endpoint));
              setNotice("Sinkronisasi aktif.");
            })}>{preview.matches.length ? "Aktifkan tanpa pasangan otomatis" : "Aktifkan sinkronisasi"}</button>}
        </div>
        {preview && <>
          <p>{preview.matches.length} cocok otomatis · {transactionChoices.length} perlu dipasangkan atau dilewati</p>
          {!!preview.matches.length && <>
            <details><summary>Lihat pasangan otomatis</summary><ul className="finance-ledger-list sheets-matches">
              {preview.matches.map(({ transaction, row }) => <li key={transaction.id}>{describe(transaction)} · {row.title}, baris {row.row + 1}</li>)}
            </ul></details>
            <button className="finance-outline" disabled={busy} onClick={() => run(async () => {
              const result = await request<{ linked: number }>(endpoint, { action: "link", digest: preview.digest });
              setPreview(await request<Preview>(endpoint, { action: "preview" }));
              setNotice(result.linked + " transaksi tertaut.");
            })}>Tautkan pasangan otomatis</button>
          </>}
          {!!transactionChoices.length && <form className="finance-form sheets-form" onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const row = choices?.find((item) => item.sheetId + ":" + item.row === source);
              if (!row) throw new Error("Pilih baris sumber.");
              await request(endpoint, { action: "pair", id: target, sheetId: row.sheetId, row: row.row, snapshot: JSON.stringify(row.snapshot) });
              setTarget(""); setSearch(""); setSource("");
              setStatus(await request<Status>(endpoint));
              setNotice("Pasangan ditambahkan ke antrean.");
            });
          }}>
            <label>Transaksi Dompi<select required value={target} onChange={(event) => { setTarget(event.target.value); setSource(""); }}>
              <option value="">Pilih transaksi</option>
              {transactionChoices.map((row) => <option key={row.id} value={row.id}>{row.date ? describe(row) : row.note}</option>)}
            </select></label>
            <label>Cari baris sumber<input value={search} onChange={(event) => { setSearch(event.target.value); setSource(""); }} /></label>
            <label>Baris Google Sheets<select required value={source} onChange={(event) => setSource(event.target.value)}>
              <option value="">Pilih dari maksimal 80 hasil pencarian</option>
              {choices?.map((row) => <option key={row.sheetId + ":" + row.row} value={row.sheetId + ":" + row.row}>
                {row.title}, baris {row.row + 1} · {describe(row)}</option>)}
            </select></label>
            <button className="finance-outline" disabled={busy}>Pasangkan baris</button>
          </form>}
        </>}
      </section>}

      {!!status.jobs?.length && <section className="finance-feature-panel" aria-labelledby="sheets-jobs">
        <h2 id="sheets-jobs">Antrean sinkronisasi</h2>
        <ul className="finance-ledger-list sheets-matches">{status.jobs.map((job) => <li key={job.id}>
          <span>{job.status === "review" ? "Perlu ditinjau" : "Menunggu"}{job.error ? " · " + job.error : ""}</span>
        </li>)}</ul>
        <div className="finance-feature-toolbar">
          <button className="finance-outline" disabled={busy} onClick={() => run(async () => setStatus(await request<Status>(endpoint)))}>Muat status</button>
          <button className="finance-outline" disabled={busy} onClick={() => run(async () => {
            await request(endpoint, { action: "retry" });
            setStatus(await request<Status>(endpoint));
          })}>Coba lagi</button>
        </div>
      </section>}
    </div>}
  </main></>;
}
