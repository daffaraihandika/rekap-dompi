import { HistoryView } from "@/components/finance-views";
import { redirect } from "next/navigation";
import "../beranda/finance.css";

export const metadata = { title: "Riwayat transaksi" };

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ catat?: string; tinjau?: string }> }) {
  const { catat, tinjau } = await searchParams;
  if (tinjau === "1") redirect("/portofolio#tinjau-alokasi");
  return <HistoryView key={catat === "1" ? "record" : "history"} startRecording={catat === "1"} />;
}
