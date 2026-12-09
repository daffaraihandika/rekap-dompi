import "server-only";
import { api, requireSameOrigin } from "@/lib/api";
import { authConfig } from "./config";
import { requireUser } from "./session";

type AuthContext = Awaited<ReturnType<typeof requireUser>>;

export function authenticatedApi(handler: (request: Request, auth: AuthContext) => Promise<Response>) {
  return api(async (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && !request.headers.has("authorization")) {
      requireSameOrigin(request, authConfig().origin);
    }
    return handler(request, await requireUser(request));
  });
}
