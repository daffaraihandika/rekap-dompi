import { Wallet, ArrowDownLeft, ArrowUpRight, ArrowLeftRight } from "lucide-react";
import Link from "next/link";

export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-shell">
      <header className="brand-bar">
        <Link className="wordmark" href="/masuk">
          <span className="brand-icon"><Wallet size={20} aria-hidden="true" /></span>
          Rekap Dompi
        </Link>
      </header>
      <aside className="brand-panel" aria-label="Tentang Rekap Dompi">
        <div className="panel-copy">
          <p>Catat uang,<br />rekap sesuai <em>ritmemu.</em></p>
          <span>Buat kebiasaan kecil untuk memahami ke mana uangmu pergi.</span>
        </div>
        <div className="ledger-art" aria-hidden="true">
          <div className="ledger-sheet">
            <div className="ledger-heading"><Wallet size={19} /> Ringkasan Dompi</div>
            <div><ArrowDownLeft /> Pemasukan <i /></div>
            <div><ArrowUpRight /> Pengeluaran <i /></div>
            <div><ArrowLeftRight /> Transfer <i /></div>
          </div>
        </div>
      </aside>
      <main className="auth-main">{children}</main>
    </div>
  );
}
