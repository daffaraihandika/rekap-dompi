import { z } from "zod";
import { ApiError, ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { accountName, lockFinance } from "@/lib/finance/accounts";

const actions = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("archive") }),
  z.object({ operation: z.literal("restore") }),
  z.object({
    operation: z.literal("edit"),
    kind: z.enum(["cash", "bank", "ewallet", "other"]),
    name: z.string().trim().max(80).optional(),
    balance: z.number().int().min(-1e12).max(1e12),
  }),
]);

function manage(method: "PATCH" | "DELETE") {
  return async (request: Request, context: RouteContext<"/api/v1/accounts/[id]">) =>
    authenticatedApi(async (incoming, { user }) => {
      const id = z.uuid().safeParse((await context.params).id);
      if (!id.success) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "Akun keuangan tidak ditemukan.");
      const action = method === "DELETE" ? { operation: "delete" } as const : await readJson(incoming, actions);
      try {
        return await withUserDatabase(user, async (client) => {
          await lockFinance(client, user.id);
          const params = [user.id, id.data];
          const { rows: [saved] } = await client.query(
            "SELECT opening_balance_idr FROM public.accounts WHERE user_id = $1 AND id = $2 FOR UPDATE",
            params,
          );
          if (!saved) throw new ApiError(404, "ACCOUNT_NOT_FOUND", "Akun keuangan tidak ditemukan.");
          switch (action.operation) {
            case "edit": {
              if (action.balance < 0 && action.balance !== Number(saved.opening_balance_idr)) {
                throw new ApiError(422, "INVALID_ACCOUNT", "Saldo awal harus nol atau lebih.");
              }
              const name = await accountName(client, user.id, action, id.data);
              await client.query(
                `UPDATE public.accounts SET name = $3, kind = $4, opening_balance_idr = $5
                 WHERE user_id = $1 AND id = $2`,
                [...params, name, action.kind, action.balance],
              );
              break;
            }
            case "archive":
              await client.query("UPDATE public.accounts SET archived_at = coalesce(archived_at, now()) WHERE user_id = $1 AND id = $2", params);
              break;
            case "restore":
              await client.query("UPDATE public.accounts SET archived_at = null WHERE user_id = $1 AND id = $2", params);
              break;
            case "delete":
              await client.query("DELETE FROM public.accounts WHERE user_id = $1 AND id = $2", params);
          }
          return ok({ updated: true });
        });
      } catch (error) {
        if (method === "DELETE" && error && typeof error === "object" && "code" in error && error.code === "23503") {
          throw new ApiError(409, "ACCOUNT_HAS_TRANSACTIONS", "Akun ini sudah memiliki transaksi. Pilih Arsipkan agar riwayatnya tetap tersimpan.");
        }
        throw error;
      }
    })(request);
}

export const PATCH = manage("PATCH");
export const DELETE = manage("DELETE");
