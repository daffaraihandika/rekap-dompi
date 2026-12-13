import { z } from "zod";
import { ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { lockFinance } from "@/lib/finance/accounts";

export const GET = authenticatedApi(async (_request, { user }) => withUserDatabase(user, async (client) => {
  const { rows: [profile] } = await client.query(
    "SELECT display_name, time_zone, period_start_day FROM public.profiles WHERE user_id = $1", [user.id],
  );
  return ok({ id: user.id, email: user.email, profile });
}));

export const PATCH = authenticatedApi(async (request, { user }) => {
  const { periodStartDay } = await readJson(request, z.object({ periodStartDay: z.number().int().min(1).max(31) }));
  return withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    const changed = await client.query(
      "UPDATE public.profiles SET period_start_day = $2 WHERE user_id = $1 AND period_start_day <> $2", [user.id, periodStartDay],
    );
    const paused = changed.rowCount ? await client.query(
      "UPDATE public.google_sheet_connections SET active = false WHERE user_id = $1 AND active", [user.id],
    ) : null;
    return ok({ periodStartDay, syncPaused: Boolean(paused?.rowCount) });
  });
});
