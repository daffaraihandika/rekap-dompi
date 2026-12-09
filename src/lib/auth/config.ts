import "server-only";
import { z } from "zod";

const schema = z.object({
  APP_URL: z.url().refine((url) => {
    const { protocol, hostname, origin } = new URL(url);
    return url.replace(/\/$/, "") === origin &&
      (protocol === "https:" || (protocol === "http:" && ["localhost", "127.0.0.1"].includes(hostname)));
  }),
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().startsWith("sb_publishable_"),
});

export function authConfig() {
  const result = schema.safeParse(process.env);
  if (!result.success) throw new Error("Konfigurasi autentikasi belum lengkap.");
  return {
    origin: new URL(result.data.APP_URL).origin,
    url: result.data.SUPABASE_URL,
    key: result.data.SUPABASE_PUBLISHABLE_KEY,
  };
}
