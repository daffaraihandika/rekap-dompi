import { z } from "zod";
import { ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { accountName, completeOnboarding, lockFinance } from "@/lib/finance/accounts";

const input = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("skip") }),
  z.object({
    mode: z.literal("account"),
    name: z.string().trim().max(80).optional(),
    kind: z.enum(["cash", "bank", "ewallet", "other"]),
    balance: z.number().int().min(0).max(1e12),
  }),
]);

export const POST = authenticatedApi(async (request, { user }) => {
  const setup = await readJson(request, input);
  return withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    if (setup.mode === "account") {
      const name = await accountName(client, user.id, setup);
      await client.query(
        "INSERT INTO public.accounts (user_id, name, kind, opening_balance_idr) VALUES ($1, $2, $3, $4)",
        [user.id, name, setup.kind, setup.balance],
      );
    }
    await completeOnboarding(client, user.id);
    return ok({ completed: true });
  });
});
