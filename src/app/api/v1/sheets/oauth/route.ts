import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { ApiError } from "@/lib/api";
import { authConfig } from "@/lib/auth/config";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { beginGoogle, exchangeGoogle, seal, unseal } from "@/lib/sheets/google";
import { lockFinance } from "@/lib/finance/accounts";

const name = "dompi_google_oauth";

export const POST = authenticatedApi(async (_request, { user }) => {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = beginGoogle(state, verifier);
  (await cookies()).set(name, seal({ state, verifier, expires: Date.now() + 600000 }, "sheets-oauth:" + user.id), {
    httpOnly: true, sameSite: "lax", secure: url.protocol === "https:" && authConfig().origin.startsWith("https:"),
    maxAge: 600, path: "/api/v1/sheets/oauth",
  });
  return Response.json({ data: { url: url.toString() } }, { headers: { "Cache-Control": "no-store" } });
});

export const GET = authenticatedApi(async (request, { user }) => {
  const target = new URL("/akun/google-sheets", authConfig().origin);
  const jar = await cookies();
  const encrypted = jar.get(name)?.value;
  jar.set(name, "", { maxAge: 0, path: "/api/v1/sheets/oauth" });
  try {
    const query = new URL(request.url).searchParams;
    if (!encrypted || !query.get("code")) throw new ApiError(400, "GOOGLE_STATE", "Otorisasi Google dibatalkan atau kedaluwarsa.");
    const auth = unseal<{ state: string; verifier: string; expires: number }>(encrypted, "sheets-oauth:" + user.id);
    if (query.get("state") !== auth.state || auth.expires < Date.now()) throw new ApiError(400, "GOOGLE_STATE", "Otorisasi Google kedaluwarsa.");
    const refreshToken = await exchangeGoogle(query.get("code")!, auth.verifier);
    await withUserDatabase(user, async (client) => {
      await lockFinance(client, user.id);
      await client.query(
        `INSERT INTO public.google_sheet_connections (user_id, credential) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET credential = excluded.credential`,
        [user.id, seal({ refreshToken }, "sheets-token:" + user.id)],
      );
    });
  } catch {
    target.searchParams.set("google", "gagal");
  }
  return Response.redirect(target, 303);
});
