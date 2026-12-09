import { ApiError, ok } from "@/lib/api";
import { authenticatedApi } from "@/lib/auth/guard";

export const GET = authenticatedApi(async (_request, { supabase, user }) => {
  const { data, error } = await supabase.from("profiles")
    .select("display_name, time_zone, period_start_day").eq("user_id", user.id).single();

  if (error) throw new ApiError(503, "PROFILE_UNAVAILABLE", "Profil belum tersedia. Coba lagi atau periksa setup database.");
  return ok({ id: user.id, email: user.email, profile: data });
});
