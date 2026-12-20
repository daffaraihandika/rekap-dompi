import "server-only";
import { Pool, type PoolClient } from "pg";
import { ApiError } from "@/lib/api";
import { databaseConnection } from "@/db/connection";

type Identity = { id: string; user_metadata: Record<string, unknown> };
let pool: Pool | undefined;

function databasePool() {
  if (!process.env.DATABASE_URL) {
    throw new ApiError(503, "DATABASE_UNAVAILABLE", "Isi DATABASE_URL pada konfigurasi server.");
  }
  pool ??= new Pool({ ...databaseConnection(), max: 5, connectionTimeoutMillis: 5000 });
  return pool;
}

export async function readySheetUsers() {
  const { rows } = await databasePool().query<{ user_id: string }>(
    `SELECT j.user_id FROM public.google_sheet_jobs j JOIN public.google_sheet_connections c USING (user_id)
     WHERE c.active AND j.status = 'pending' AND j.next_attempt_at <= now()
     GROUP BY j.user_id ORDER BY min(j.next_attempt_at) LIMIT 5`,
  );
  return rows;
}

export async function withUserDatabase<T>(user: Identity, run: (client: PoolClient) => Promise<T>) {
  const client = await databasePool().connect();
  let discard = false;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE rekap_dompi_backend");
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user.id]);
    const name = user.user_metadata.display_name;
    const displayName = typeof name === "string" ? [...name.trim()].slice(0, 80).join("") : "";
    await client.query(
      "INSERT INTO public.profiles (user_id, display_name) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING",
      [user.id, displayName || "Pengguna"],
    );

    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
