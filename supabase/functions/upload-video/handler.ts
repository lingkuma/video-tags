import { z } from "zod";
import {
  readJson,
  type Rpc,
  UploadError,
  uploadVideo,
  visibility,
} from "../_shared/external-upload.ts";
import { extractVideoLinks } from "../_shared/share-video.ts";

const submission = z.strictObject({
  url: z.string().trim().min(1).max(4096),
  visibility: visibility.default("public"),
});
const headers = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type",
};
function failure(error: string, status: number) {
  return Response.json(
    { ok: false, error },
    {
      status,
      headers: {
        ...headers,
        ...(status === 429 ? { "Retry-After": "60" } : {}),
        ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}),
      },
    },
  );
}

export async function handleUpload(
  request: Request,
  rpc: Rpc,
  fetcher?: typeof fetch,
): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return failure("method_not_allowed", 405);
  const apiKey = /^Bearer (vt_[0-9a-f]{64})$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!apiKey) return failure("invalid_api_key", 401);
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      request.headers.get("content-type") ?? "",
    )
  )
    return failure("expected_json", 415);
  const input = submission.safeParse(await readJson(request, 16384));
  if (!input.success) return failure("invalid_request", 400);
  const links = extractVideoLinks(input.data.url);
  if (links.length !== 1) return failure("expected_one_video", 422);
  try {
    const result = await uploadVideo(
      rpc,
      { apiKey, visibility: input.data.visibility },
      links[0],
      fetcher,
    );
    return Response.json(
      { ok: true, ...result },
      {
        status: result.created ? 201 : 200,
        headers,
      },
    );
  } catch (error) {
    return error instanceof UploadError
      ? failure(error.code, error.status)
      : failure("unavailable", 503);
  }
}
