import { z } from "zod";

const videoId = z
  .string()
  .length(11)
  .regex(/^[\w-]+$/);
const label = z
  .string()
  .trim()
  .min(1)
  .transform((value) =>
    value
      .slice(0, 120)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd(),
  );
const oEmbed = z.object({ title: label, author_name: label });
type Metadata = { title: string; creator: string };

// Keep looked-up IDs out of persistent storage on shared devices.
const cache = new Map<string, { metadata: Metadata; expires: number }>();
const day = 24 * 60 * 60 * 1000;

export function youtubeCover(id: string): string {
  return `https://i.ytimg.com/vi/${videoId.parse(id)}/hqdefault.jpg`;
}

export async function fetchYoutubeMetadata(
  id: string,
  signal?: AbortSignal,
): Promise<Metadata> {
  videoId.parse(id);
  signal?.throwIfAborted();
  const cached = cache.get(id);
  if (cached && cached.expires > Date.now()) return { ...cached.metadata };
  cache.delete(id);

  const url = new URL("https://www.youtube.com/oembed");
  url.searchParams.set("url", `https://www.youtube.com/watch?v=${id}`);
  url.searchParams.set("format", "json");
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(
    () => controller.abort(new DOMException("YouTube timeout", "TimeoutError")),
    6000,
  );
  try {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`YouTube oEmbed HTTP ${response.status}`);
    const body = await response.json();
    controller.signal.throwIfAborted();
    const { title, author_name: creator } = oEmbed.parse(body);
    const metadata = { title, creator };
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(id, { metadata, expires: Date.now() + day });
    return { ...metadata };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}
