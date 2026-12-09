import { notFound } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { AuthLayout } from "@/components/auth-layout";
import { flows, isFlow } from "@/lib/auth/flows";

type Props = {
  params: Promise<{ flow: string }>;
  searchParams: Promise<{ token_hash?: string | string[] }>;
};

export async function generateMetadata({ params }: Props) {
  const { flow } = await params;
  return { title: isFlow(flow) ? flows[flow].title : "Halaman tidak ditemukan" };
}

export default async function AuthPage({ params, searchParams }: Props) {
  const { flow } = await params;
  if (!isFlow(flow)) notFound();
  const { token_hash } = await searchParams;
  const tokenHash = typeof token_hash === "string" && /^[\w-]{16,256}$/.test(token_hash) ? token_hash : "";
  return <AuthLayout><AuthForm key={flow} flow={flow} tokenHash={tokenHash} /></AuthLayout>;
}
