"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { FinanceDeleteDialog, FinanceToasts } from "@/components/finance-actions";
import { InstallApp } from "@/components/pwa-provider";

type Account = { email: string; profile: { display_name: string; period_start_day: number } };

export function AccountView() {
  const router = useRouter();
  const [account, setAccount] = useState<Account>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [savingPeriod, setSavingPeriod] = useState(false);
  const [periodNotice, setPeriodNotice] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState("");

  async function resetFinances() {
    if (resetting) return;
    setResetting(true);
    setResetError("");
    try {
      const response = await fetch("/api/v1/beranda/reset", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "HAPUS" }),
      });
      if (response.status === 401) { router.replace("/masuk"); return; }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? "Data keuangan gagal dihapus.");
      setConfirmReset(false);
      setPeriodNotice("");
      toast.success("Data keuangan sudah dihapus. Kamu bisa menyiapkan ulang keuangan dari Beranda.");
    } catch (failure) {
      setResetError(failure instanceof Error ? failure.message : "Data keuangan gagal dihapus.");
    } finally { setResetting(false); }
  }

  useEffect(() => {
    const controller = new AbortController();
    async function loadAccount() {
      try {
        const response = await fetch("/api/v1/me", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          router.replace("/masuk");
          return;
        }
        const result = await response.json();
        if (controller.signal.aborted) return;
        if (response.ok) setAccount(result.data);
        else setError(result.error?.message ?? "Gagal memuat akun.");
      } catch {
        if (!controller.signal.aborted) setError("Tidak dapat terhubung. Coba lagi.");
      }
    }
    void loadAccount();
    return () => controller.abort();
  }, [router, attempt]);

  return (
    <section className="account-settings" aria-labelledby="account-title">
      <h1 id="account-title">Setting</h1>
      {error && <p className="notice-error" role="alert">{error}</p>}
      {account ? (
        <div className="account-settings-content">
          <section className="finance-feature-panel"><h2>Profil</h2>
          <dl className="account-details">
            <dt>Nama</dt><dd>{account.profile.display_name}</dd>
            <dt>Email</dt><dd>{account.email}</dd>
          </dl></section>
          <form className="finance-feature-panel finance-form" onSubmit={async (event) => {
            event.preventDefault();
            const periodStartDay = Number(new FormData(event.currentTarget).get("periodStartDay"));
            setSavingPeriod(true);
            setPeriodNotice("");
            setError("");
            try {
              const response = await fetch("/api/v1/me", { method: "PATCH",
                headers: { "Content-Type": "application/json" }, body: JSON.stringify({ periodStartDay }) });
              if (response.status === 401) { router.replace("/masuk"); return; }
              const result = await response.json();
              if (!response.ok) throw new Error(result.error?.message ?? "Hari awal periode gagal disimpan.");
              setAccount({ ...account, profile: { ...account.profile, period_start_day: periodStartDay } });
              setPeriodNotice(result.data.syncPaused
                ? "Hari awal periode tersimpan. Periksa pemetaan tab di Google Sheets untuk mengaktifkan kembali sinkronisasi."
                : "Hari awal periode tersimpan.");
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : "Hari awal periode gagal disimpan.");
            } finally { setSavingPeriod(false); }
          }}>
            <h2>Periode transaksi</h2>
            <label>Hari awal periode<input name="periodStartDay" type="number" min="1" max="31" required
              aria-describedby="period-start-hint" defaultValue={account.profile.period_start_day} disabled={savingPeriod} /></label>
            <p id="period-start-hint" className="hint">Pilih tanggal 25 untuk periode seperti 25 Nov–24 Des. Untuk bulan yang lebih pendek, gunakan hari terakhir bulan itu.</p>
            <button className="primary-button" disabled={savingPeriod}>{savingPeriod ? "Menyimpan…" : "Simpan pengaturan periode"}</button>
            {periodNotice && <p role="status">{periodNotice}</p>}
          </form>
          {/* Load the Google Picker page with its own document referrer policy. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="finance-outline account-sheets-link" href="/akun/google-sheets">Pengaturan Google Sheets</a>
          <InstallApp />
          <section className="finance-reset" aria-labelledby="finance-reset-title">
            <h2 id="finance-reset-title">Data keuangan</h2>
            <p className="hint">Mulai ulang pencatatan dengan menghapus seluruh data keuangan di Rekap Dompi</p>
            <button className="finance-outline" type="button" disabled={resetting}
              onClick={() => { setResetError(""); setConfirmReset(true); }}>Hapus semua data keuangan</button>
          </section>
        </div>
      ) : error ? (
        <button className="primary-button" type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }}>
          Coba lagi
        </button>
      ) : <p className="intro" role="status">Memuat akun…</p>}
      {confirmReset && <FinanceDeleteDialog title="Hapus semua data keuangan?"
        description="Semua transaksi, akun keuangan, aset, penilaian, dan riwayat impor di Rekap Dompi akan dihapus permanen. Sinkronisasi Google Sheets dijeda agar kamu bisa menautkan ulang data setelah impor."
        busy={resetting} error={resetError} confirmationText="HAPUS"
        cancel={() => { setConfirmReset(false); setResetError(""); }} confirm={resetFinances} />}
      <FinanceToasts />
    </section>
  );
}
