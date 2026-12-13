import { z } from "zod";
import { ok, readJson } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";
import { withUserDatabase } from "@/lib/db";
import { lockFinance } from "@/lib/finance/accounts";

const resetInput = z.object({ confirmation: z.literal("HAPUS") }).strict();

export const DELETE = authenticatedApi(async (request, { user }) => {
  await readJson(request, resetInput);

  return withUserDatabase(user, async (client) => {
    await lockFinance(client, user.id);
    // Acquire the connection lock before clearing the queue so any in-flight sync finishes first.
    await client.query(
      "UPDATE public.google_sheet_connections SET active = false, last_synced_at = NULL WHERE user_id = $1",
      [user.id],
    );
    await client.query("DELETE FROM public.google_sheet_jobs WHERE user_id = $1", [user.id]);
    await client.query("DELETE FROM public.google_sheet_rows WHERE user_id = $1", [user.id]);
    await client.query("DELETE FROM public.transactions WHERE user_id = $1", [user.id]);
    await client.query("DELETE FROM public.assets WHERE user_id = $1", [user.id]);
    await client.query("DELETE FROM public.accounts WHERE user_id = $1", [user.id]);
    await client.query("DELETE FROM public.onboarding_imports WHERE user_id = $1", [user.id]);
    await client.query("UPDATE public.profiles SET onboarding_completed_at = NULL WHERE user_id = $1", [user.id]);
    return ok({ reset: true });
  });
});
