import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ApiError } from "@/lib/api";
import { authConfig } from "@/lib/auth/config";

export function googleConfig() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_PICKER_API_KEY: apiKey,
    GOOGLE_CLOUD_PROJECT_NUMBER: projectNumber, GOOGLE_TOKEN_ENCRYPTION_KEY: secret } = process.env;
  const key = Buffer.from(secret ?? "", "base64");
  if (!clientId || !clientSecret || !apiKey || !projectNumber || key.length !== 32) {
    throw new ApiError(503, "GOOGLE_CONFIG", "Koneksi Google Sheets belum dikonfigurasi.");
  }
  return { clientId, clientSecret, apiKey, projectNumber, key, redirect: authConfig().origin + "/api/v1/sheets/oauth" };
}

export function seal(value: object, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", googleConfig().key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function unseal<T>(value: string, context: string): T {
  const bytes = Buffer.from(value, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", googleConfig().key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
}

export function beginGoogle(state: string, verifier: string) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: googleConfig().clientId, redirect_uri: googleConfig().redirect,
    response_type: "code", scope: "https://www.googleapis.com/auth/drive.file", state, access_type: "offline", prompt: "consent",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  }).toString();
  return url;
}

async function token(params: Record<string, string>) {
  const { clientId, clientSecret } = googleConfig();
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
    signal: AbortSignal.timeout(6000),
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) {
    if (response.status === 429 || response.status >= 500) throw new Error("Google token temporarily unavailable");
    throw new ApiError(409, "GOOGLE_REAUTHORIZE", "Otorisasi Google kedaluwarsa atau ditolak. Hubungkan kembali.");
  }
  return body as { access_token: string; refresh_token?: string };
}

export async function exchangeGoogle(code: string, verifier: string) {
  const grant = await token({ code, code_verifier: verifier, redirect_uri: googleConfig().redirect, grant_type: "authorization_code" });
  if (!grant.refresh_token) throw new ApiError(409, "GOOGLE_REAUTHORIZE", "Google belum memberikan akses sinkronisasi. Ulangi otorisasi.");
  return grant.refresh_token;
}

export async function googleAccess(credential: string, userId: string) {
  const { refreshToken } = unseal<{ refreshToken: string }>(credential, "sheets-token:" + userId);
  return (await token({ refresh_token: refreshToken, grant_type: "refresh_token" })).access_token;
}

export async function google<T>(access: string, path: string, body?: object) {
  const response = await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    if (response.status === 429 || response.status >= 500) throw new Error("Google Sheets temporarily unavailable");
    throw new ApiError(409, "GOOGLE_SHEETS", "Google Sheets menolak perubahan. Periksa izin edit dan proteksi tab.");
  }
  return await response.json() as T;
}
