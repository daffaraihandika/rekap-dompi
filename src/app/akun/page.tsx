import { AuthLayout } from "@/components/auth-layout";
import { AccountView } from "@/components/account-view";

export const metadata = { title: "Akun saya" };

export default function AccountPage() {
  return <AuthLayout><AccountView /></AuthLayout>;
}
