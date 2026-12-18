import { z } from "zod";
import { fetchVideoMetadata, resolveVideoLink } from "./share-video.ts";

export const visibility = z.enum(["public", "private"]);
export type Rpc = (
  name: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

// Only these errors can cross the database boundary. A PostgREST diagnostic
// may contain submitted data, so never forward or log an arbitrary message.
const failures = {
  invalid_api_key: 401,
  not_bound: 403,
  already_bound: 409,
  invalid_visibility: 400,
  invalid_ticket: 409,
  invalid_video: 422,
  removed: 410,
  library_full: 409,
  rate_limited: 429,
  unavailable: 503,
};
export type Failure = keyof typeof failures;
export class UploadError extends Error {
  readonly code: Failure;
  readonly status: number;
  constructor(code: Failure) {
    super(code);
    this.code = code;
    this.status = failures[code];
  }
}

export function serviceRpc(
  project: string | undefined,
  service: string | undefined,
): Rpc {
  return async (name, params) => {
    if (!project || !service) throw new UploadError("unavailable");
    const response = await fetch(new URL("/rest/v1/rpc/" + name, project), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        apikey: service,
        Authorization: "Bearer " + service,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(params),
    });
    const data = await response.json();
    if (!response.ok) {
      const code = data?.message;
      throw new UploadError(
        typeof code === "string" && Object.hasOwn(failures, code)
          ? (code as Failure)
          : "unavailable",
      );
    }
    return data;
  };
}

// Check the stream as well as Content-Length for requests using chunked transfer.
export async function readJson(
  request: Request,
  limit: number,
): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

const permit = z.object({ ticket: z.string().min(1), visibility });
const receipt = z.object({
  visibility,
  created: z.boolean(),
  workId: z.string().min(1),
});
type Principal =
  | { apiKey: string; visibility: z.infer<typeof visibility> }
  | { telegramId: number };

// The server chooses the uploader, rate limit and visibility before any
// third-party lookup. The short-lived permit is rechecked when committing.
export async function uploadVideo(
  rpc: Rpc,
  principal: Principal,
  link: string,
  fetcher?: typeof fetch,
) {
  const { ticket } = permit.parse(
    await rpc("begin_external_upload", {
      p_api_key: "apiKey" in principal ? principal.apiKey : null,
      p_telegram_id: "telegramId" in principal ? principal.telegramId : null,
      p_visibility: "visibility" in principal ? principal.visibility : null,
    }),
  );
  const ref = await resolveVideoLink(link, fetcher);
  if (!ref) throw new UploadError("invalid_video");
  const metadata = await fetchVideoMetadata(ref, fetcher);
  return receipt.parse(
    await rpc("finish_external_upload", {
      p_ticket: ticket,
      p_video: { ...ref, ...metadata },
    }),
  );
}
