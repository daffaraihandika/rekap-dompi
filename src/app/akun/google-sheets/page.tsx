import { SheetsView } from "@/components/sheets-view";
import "../../beranda/finance.css";

export const metadata = { title: "Google Sheets" };

export default async function GoogleSheetsPage({ searchParams }: {
  searchParams: Promise<{ impor?: string; google?: string }>;
}) {
  const query = await searchParams;
  return <SheetsView imported={query.impor === "1"} oauthFailed={query.google === "gagal"} />;
}
