import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { authConfig } from "./config";
import { ApiError } from "@/lib/api";

export async function sessionClient() {
  const { url, key, origin } = authConfig();
  const store = await cookies();

  return createServerClient(url, key, {
    cookieOptions: { path: "/", httpOnly: true, sameSite: "lax", secure: origin.startsWith("https:") },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (entries) => {
        for (const { name, value, options } of entries) store.set(name, value, options);
      },
    },
  });
}

export function statelessClient(token?: string) {
  const { url, key } = authConfig();
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });
}

export async function requireUser(request: Request) {
  const header = request.headers.get("authorization");
  const token = header?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1];
  if (header !== null && !token) throw new ApiError(401, "UNAUTHENTICATED", "Sesi tidak valid.");

  const supabase = token ? statelessClient(token) : await sessionClient();
  // Auth verifies the signed access JWT and resolves the corresponding user.
  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error?.status === 0 || (error?.status && error.status >= 500)) {
    throw new ApiError(503, "AUTH_UNAVAILABLE", "Layanan akun sedang tidak tersedia. Coba lagi.");
  }
  if (!user?.email_confirmed_at || error) {
    throw new ApiError(401, "UNAUTHENTICATED", "Silakan masuk dengan akun yang sudah diverifikasi.");
  }
  return { user, supabase };
}
