import { AppTopbar } from "@/components/app-topbar";
import { AccountView } from "@/components/account-view";
import "../beranda/finance.css";

export const metadata = { title: "Setting" };

export default function AccountPage() {
  return <><AppTopbar /><main className="finance-main finance-feature"><AccountView /></main></>;
}
