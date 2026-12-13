import "server-only";
import { after } from "next/server";
import { withUserDatabase } from "@/lib/db";
import { syncNext } from "./sync";

export function scheduleSheetSync(userId: string, transactionId?: string) {
  after(async () => {
    try {
      const started = Date.now();
      const limit = transactionId ? 1 : 3;
      for (let index = 0; index < limit && Date.now() - started < 25_000; index++) {
        const processed = await withUserDatabase({ id: userId, user_metadata: {} },
          (client) => syncNext(client, userId, transactionId));
        if (!processed) break;
      }
    } catch {
      console.error("Google Sheets queue could not be processed after the request");
    }
  });
}
