import "server-only";
import type { AuthError } from "@supabase/supabase-js";
import { api, ApiError, ok, readJson, requireSameOrigin } from "@/lib/api";
import { authConfig } from "./config";
import { authSchemas } from "./schema";
import { sessionClient, statelessClient } from "./session";

function checkProvider(error: AuthError | null, status: number, code: string, message: string) {
  if (!error) return;
  if (error.status === 429) throw new ApiError(429, "RATE_LIMITED", "Terlalu banyak percobaan. Coba lagi nanti.");
  if (!error.status || error.status >= 500) {
    throw new ApiError(503, "AUTH_UNAVAILABLE", "Layanan akun sedang tidak tersedia. Coba lagi.");
  }
  throw new ApiError(status, code, message);
}

function authPost(handler: (request: Request, origin: string) => Promise<Response>) {
  return api(async (request) => {
    const { origin } = authConfig();
    requireSameOrigin(request, origin);
    return handler(request, origin);
  });
}

export const register = authPost(async (request) => {
  const { email, password, displayName } = await readJson(request, authSchemas.register);
  const { error } = await statelessClient().auth.signUp({
    email, password, options: { data: { display_name: displayName } },
  });
  if (error?.code !== "user_already_exists" && error?.code !== "email_exists") {
    checkProvider(error, 422, "REGISTRATION_FAILED", "Pendaftaran gagal. Periksa email dan kata sandi.");
  }
  return ok({ message: "Jika pendaftaran tersedia untuk email ini, tautan verifikasi akan dikirim. Periksa kotak masuk dan spam." }, 202);
});

export const login = authPost(async (request) => {
  const credentials = await readJson(request, authSchemas.login);
  const client = await sessionClient();
  const { data, error } = await client.auth.signInWithPassword(credentials);
  checkProvider(error, 401, "LOGIN_FAILED", "Periksa email, kata sandi, dan status verifikasi akun.");
  if (!data.user?.email_confirmed_at) {
    await client.auth.signOut({ scope: "local" });
    throw new ApiError(401, "LOGIN_FAILED", "Verifikasi email sebelum masuk.");
  }
  return ok({ user: { id: data.user.id, email: data.user.email } });
});

export const logout = authPost(async () => {
  const client = await sessionClient();
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error?.name !== "AuthSessionMissingError") {
    checkProvider(error, 400, "LOGOUT_FAILED", "Gagal keluar. Coba lagi.");
  }
  return ok({ signedOut: true });
});

export const forgot = authPost(async (request) => {
  const { email } = await readJson(request, authSchemas.forgot);
  const { error } = await statelessClient().auth.resetPasswordForEmail(email);
  if (error?.code !== "user_not_found") {
    checkProvider(error, 422, "RECOVERY_FAILED", "Permintaan gagal. Periksa alamat email dan coba lagi.");
  }
  return ok({ message: "Jika email terdaftar, kamu akan menerima tautan untuk mengatur ulang kata sandi." }, 202);
});

export const resend = authPost(async (request) => {
  const { email } = await readJson(request, authSchemas.forgot);
  const { error } = await statelessClient().auth.resend({ type: "signup", email });
  if (error?.code !== "user_not_found" && error?.code !== "user_already_exists" && error?.code !== "email_exists") {
    checkProvider(error, 422, "RESEND_FAILED", "Tautan gagal dikirim. Coba lagi nanti.");
  }
  return ok({ message: "Jika akun menunggu verifikasi, tautan baru akan dikirim ke emailmu." }, 202);
});

export const confirm = authPost(async (request) => {
  const { tokenHash } = await readJson(request, authSchemas.confirm);
  const { error } = await statelessClient().auth.verifyOtp({ token_hash: tokenHash, type: "email" });
  checkProvider(error, 400, "INVALID_LINK", "Tautan verifikasi tidak valid atau sudah kedaluwarsa.");
  return ok({ message: "Email sudah terverifikasi." });
});

export const reset = authPost(async (request) => {
  const { tokenHash, password } = await readJson(request, authSchemas.reset);
  const client = statelessClient();
  const { error: verificationError } = await client.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
  checkProvider(verificationError, 400, "INVALID_LINK", "Tautan tidak valid atau sudah dipakai. Minta tautan baru.");
  const { error } = await client.auth.updateUser({ password });
  checkProvider(error, 422, "RESET_FAILED", "Kata sandi gagal diubah. Minta tautan baru dan coba lagi.");
  const { error: signOutError } = await client.auth.signOut({ scope: "global" });
  if (signOutError) console.error("Failed to revoke sessions after password reset.");
  return ok({ message: "Kata sandi sudah diperbarui." });
});
