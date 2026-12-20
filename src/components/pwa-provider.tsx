"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
type PwaState = { installed: boolean; canInstall: boolean; installing: boolean; error: string; install: () => Promise<void> };
const PwaContext = createContext<PwaState | null>(null);

export function PwaProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)");
    const updateDisplay = () => setInstalled(standalone.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    const available = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const complete = () => { setInstalled(true); setPrompt(null); };
    updateDisplay();
    standalone.addEventListener("change", updateDisplay);
    window.addEventListener("beforeinstallprompt", available);
    window.addEventListener("appinstalled", complete);
    if ("serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
        setError("Persiapan aplikasi gagal. Muat ulang halaman untuk mencoba lagi");
      });
    }
    return () => {
      standalone.removeEventListener("change", updateDisplay);
      window.removeEventListener("beforeinstallprompt", available);
      window.removeEventListener("appinstalled", complete);
    };
  }, []);

  async function install() {
    if (!prompt || installing) return;
    setInstalling(true);
    setError("");
    try {
      await prompt.prompt();
      await prompt.userChoice;
      setPrompt(null);
    } catch {
      setPrompt(null);
      setError("Pemasangan belum berhasil. Coba melalui menu browser");
    } finally { setInstalling(false); }
  }

  return <PwaContext.Provider value={{ installed, canInstall: Boolean(prompt), installing, error, install }}>
    {children}
  </PwaContext.Provider>;
}

export function InstallApp() {
  const pwa = useContext(PwaContext);
  if (!pwa) return null;
  return <section className="finance-feature-panel" aria-labelledby="install-app-title">
    <h2 id="install-app-title">Aplikasi Rekap Dompi</h2>
    {pwa.installed ? <p role="status">Rekap Dompi sudah berjalan sebagai aplikasi</p> : <>
      <p className="hint">Pasang Rekap Dompi agar mudah dibuka dari layar utama</p>
      {pwa.canInstall ? <button type="button" className="finance-outline" disabled={pwa.installing} onClick={pwa.install}>
        {pwa.installing ? "Membuka pemasangan…" : "Pasang aplikasi"}
      </button> : <p className="hint">
        Buka menu browser dan pilih Pasang aplikasi. Di Safari iPhone atau iPad, pilih Bagikan lalu Tambahkan ke Layar Utama.
      </p>}
    </>}
    {pwa.error && <p className="notice-error" role="alert">{pwa.error}</p>}
  </section>;
}
