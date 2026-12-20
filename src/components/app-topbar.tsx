"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut, Menu, Settings, UserRound, Wallet } from "lucide-react";
import "./app-topbar.css";

const destinations = [
  { href: "/beranda", label: "Beranda" },
  { href: "/riwayat", label: "Riwayat" },
  { href: "/portofolio", label: "Portofolio" },
];

export function AppTopbar() {
  const pathname = usePathname();
  const router = useRouter();
  const mobile = useRef<HTMLDetailsElement>(null);
  const account = useRef<HTMLDetailsElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const menus = [mobile.current, account.current];
    function outside(event: PointerEvent) {
      for (const menu of menus) if (menu && !menu.contains(event.target as Node)) menu.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      for (const menu of menus) {
        if (!menu?.open) continue;
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  function closeMenus() {
    if (mobile.current) mobile.current.open = false;
    if (account.current) account.current.open = false;
  }

  function destination(href: string, label: React.ReactNode, active = false, className?: string) {
    const props = { className, "aria-current": active ? "page" as const : undefined, onClick: closeMenus };
    // Leaving Picker requires a new document to restore the normal referrer policy.
    if (pathname === "/akun/google-sheets") {
      return <a key={href} href={href} {...props}>{label}</a>;
    }
    return <Link key={href} href={href} {...props}>{label}</Link>;
  }

  async function logout() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/v1/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      router.replace("/masuk");
      router.refresh();
    } catch {
      setError("Gagal keluar. Silakan coba lagi");
      setPending(false);
    }
  }

  const links = destinations.map(({ href, label }) => destination(href, label, pathname === href));
  return <>
    <header className="app-topbar">
      <div className="app-topbar-inner">
        {destination("/beranda", <><Wallet size={20} strokeWidth={1.5} aria-hidden="true" /><span>Rekap Dompi</span></>, false, "app-brand")}
        <nav className="app-navigation" aria-label="Navigasi utama">{links}</nav>
        <div className="app-topbar-actions">
          <details ref={mobile} className="app-mobile-menu" onToggle={(event) => {
            if (event.currentTarget.open && account.current) account.current.open = false;
          }}>
            <summary aria-label="Buka navigasi"><Menu size={18} strokeWidth={1.5} aria-hidden="true" /></summary>
            <nav className="app-dropdown" aria-label="Navigasi utama di ponsel">{links}</nav>
          </details>
          <details ref={account} className="app-account-menu" onToggle={(event) => {
            if (event.currentTarget.open && mobile.current) mobile.current.open = false;
          }}>
            <summary><UserRound size={18} strokeWidth={1.5} aria-hidden="true" /><span>Akun saya</span>
              <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" /></summary>
            <div className="app-dropdown">
              {destination("/akun", <><Settings size={18} strokeWidth={1.5} aria-hidden="true" />Setting</>, pathname.startsWith("/akun"))}
              <button type="button" disabled={pending} onClick={logout}>
                <LogOut size={18} strokeWidth={1.5} aria-hidden="true" />{pending ? "Sedang keluar…" : "Logout"}
              </button>
            </div>
          </details>
        </div>
      </div>
    </header>
    {error && <p className="app-topbar-error" role="alert">{error}</p>}
  </>;
}
