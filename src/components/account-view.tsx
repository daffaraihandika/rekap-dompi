"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Account = { email: string; profile: { display_name: string; period_start_day: number } };

export function AccountView() {
  const router = useRouter();
  const [account, setAccount] = useState<Account>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [savingPeriod, setSavingPeriod] = useState(false);
  const [periodNotice, setPeriodNotice] = useState("");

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

  async function logout() {
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/v1/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      router.replace("/masuk");
    } catch {
      setError("Gagal keluar. Coba lagi.");
      setPending(false);
    }
  }

  return (
    <section className="auth-content" aria-labelledby="account-title">
      <h1 id="account-title">Akun saya</h1>
      {error && <p className="notice-error" role="alert">{error}</p>}
      {account ? (
        <div className="auth-form">
          <dl className="account-details">
            <dt>Nama</dt><dd>{account.profile.display_name}</dd>
            <dt>Email</dt><dd>{account.email}</dd>
          </dl>
          <form className="auth-form" onSubmit={async (event) => {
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
            <label>Hari awal periode<input name="periodStartDay" type="number" min="1" max="31" required
              aria-describedby="period-start-hint" defaultValue={account.profile.period_start_day} disabled={savingPeriod} /></label>
            <p id="period-start-hint" className="hint">Pilih tanggal 25 untuk periode seperti 25 Nov–24 Des. Untuk bulan yang lebih pendek, gunakan hari terakhir bulan itu.</p>
            <button className="primary-button" disabled={savingPeriod}>{savingPeriod ? "Menyimpan…" : "Simpan pengaturan periode"}</button>
            {periodNotice && <p role="status">{periodNotice}</p>}
          </form>
          {/* Load the Google Picker page with its own document referrer policy. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a className="inline-link" href="/akun/google-sheets">Hubungkan Google Sheets</a>
          <button className="primary-button" type="button" disabled={pending} onClick={logout}>
            {pending ? "Sedang keluar…" : "Keluar"}
          </button>
        </div>
      ) : error ? (
        <button className="primary-button" type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }}>
          Coba lagi
        </button>
      ) : <p className="intro" role="status">Memuat akun…</p>}
    </section>
  );
}
