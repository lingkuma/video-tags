import { z } from "zod";

export const youtubeChannel = z.string().regex(/^UC[\w-]{22}$/);
export const youtubeId = z.string().regex(/^[\w-]{11}$/);
export const label = z
  .string()
  .transform((text) =>
    text
      .toWellFormed()
      .replace(/\p{Cc}/gu, " ")
      .trim()
      .slice(0, 120)
      .replace(/[\ud800-\udbff]$/, "")
      .trimEnd(),
  )
  .pipe(z.string().min(1));

export type Video = {
  id: string;
  title: string;
  creator: string;
  image: string;
  publishedAt: string | null;
};
export type ChannelPage = {
  name: string;
  channelId: string;
  total: number | null;
  items: Video[];
  next: string | null;
  skipped: number;
};

export type ChannelErrorCode =
  | "invalid_channel"
  | "invalid_cursor"
  | "not_found"
  | "invalid_response"
  | "incomplete"
  | "upstream_error"
  | "rate_limited"
  | "timeout"
  | "quota_exceeded"
  | "youtube_key";

export class ChannelError extends Error {
  readonly code: ChannelErrorCode;
  constructor(code: ChannelErrorCode) {
    super(code);
    this.code = code;
  }
}

export function fail(code: ChannelErrorCode): never {
  throw new ChannelError(code);
}

export function json(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    fail("upstream_error");
  }
}

export function parseCursor<T>(cursor: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(JSON.parse(cursor));
  } catch {
    fail("invalid_cursor");
  }
}

export function encodeCursor(payload: unknown) {
  const next = JSON.stringify(payload);
  if (next.length >= 8192) fail("upstream_error");
  return next;
}

// Bound the decompressed body as Content-Length can report only wire bytes.
async function readBody(response: Response) {
  const limit = 8 * 1024 * 1024;
  const reader = response.body?.getReader();
  if (!reader) fail("upstream_error");
  let bytes = 0;
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      fail("upstream_error");
    }
    text += decoder.decode(value, { stream: true });
  }
}

const googleError = z.object({
  error: z.object({ errors: z.array(z.object({ reason: z.string() })) }),
});

export function makeReader(request: typeof fetch) {
  const signal = AbortSignal.timeout(18000);
  return async (url: URL, init: RequestInit = {}) => {
    try {
      const response = await request(url, {
        ...init,
        credentials: "omit",
        redirect: "error",
        signal,
      });
      if (response.ok) return await readBody(response);
      if (response.status === 404) fail("not_found");
      if ([412, 429].includes(response.status)) fail("rate_limited");
      if (
        url.hostname === "www.googleapis.com" &&
        [400, 403].includes(response.status)
      ) {
        const data = googleError.safeParse(json(await readBody(response)));
        const reason = data.data?.error.errors[0]?.reason;
        if (reason === "invalidPageToken") fail("invalid_cursor");
        if (
          reason === "playlistItemsNotAccessible" ||
          reason === "playlistNotFound"
        )
          fail("not_found");
        if (reason === "quotaExceeded" || reason === "dailyLimitExceeded")
          fail("quota_exceeded");
        if (
          reason === "rateLimitExceeded" ||
          reason === "userRateLimitExceeded"
        )
          fail("rate_limited");
        if (
          reason === "keyInvalid" ||
          reason === "accessNotConfigured" ||
          reason === "forbidden"
        )
          fail("youtube_key");
      }
      if (response.status === 403) fail("rate_limited");
      fail("upstream_error");
    } catch (error) {
      if (error instanceof ChannelError) throw error;
      if (
        signal.aborted ||
        (error instanceof Error && error.name === "TimeoutError")
      )
        fail("timeout");
      // Network errors may contain the request URL or provider details.
      fail("upstream_error");
    }
  };
}

export type ReadSource = ReturnType<typeof makeReader>;
