"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Account = { email: string; profile: { display_name: string } };

export function AccountView() {
  const router = useRouter();
  const [account, setAccount] = useState<Account>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);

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
