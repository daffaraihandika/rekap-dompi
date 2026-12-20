import "server-only";
import type { z } from "zod";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string[] | undefined>,
  ) {
    super(message);
  }
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function ok(data: unknown, status = 200) {
  return json({ data }, status);
}

export function api(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    try {
      return await handler(request);
    } catch (error) {
      if (error instanceof ApiError) {
        return json({ error: { code: error.code, message: error.message, fields: error.fields } }, error.status);
      }
      console.error("Request failed", request.method, new URL(request.url).pathname);
      return json({ error: { code: "INTERNAL", message: "Permintaan gagal. Periksa konfigurasi atau coba lagi." } }, 500);
    }
  };
}

export function requireSameOrigin(request: Request, origin: string) {
  if (request.headers.get("origin") !== origin) {
    throw new ApiError(403, "INVALID_ORIGIN", "Permintaan berasal dari alamat yang tidak diizinkan.");
  }
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>, maxBytes = 8192): Promise<T> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "INVALID_CONTENT_TYPE", "Gunakan application/json.");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "INVALID_JSON", "Isi permintaan tidak tersedia.");

  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Data yang dikirim terlalu besar.");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Format JSON tidak valid.");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Periksa kembali data yang kamu isi.", parsed.error.flatten().fieldErrors);
  }
  return parsed.data;
}
