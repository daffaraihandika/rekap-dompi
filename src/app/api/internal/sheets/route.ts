import { timingSafeEqual } from "node:crypto";
import { ApiError, api, ok } from "@/lib/api";
import { readySheetUsers, withUserDatabase } from "@/lib/db";
import { syncNext } from "@/lib/sheets/sync";

export const maxDuration = 60;

export const POST = api(async (request) => {
  const secret = process.env.GOOGLE_SHEETS_WORKER_SECRET;
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + (secret ?? ""));
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new ApiError(401, "UNAUTHORIZED", "Akses pekerja sinkronisasi ditolak.");
  }
  const users = await readySheetUsers();
  let processed = 0;
  const deadline = Date.now() + 35000;
  for (const { user_id } of users) {
    if (Date.now() > deadline) break;
    if (await withUserDatabase({ id: user_id, user_metadata: {} }, (client) => syncNext(client, user_id))) processed++;
  }
  return ok({ processed });
});
