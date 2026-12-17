import {
  bvid,
  metadata,
  type Metadata,
} from "../supabase/functions/bilibili/schema.ts";
export { bilibiliImage } from "../supabase/functions/bilibili/schema.ts";

const cache = new Map<string, { data: Metadata; expires: number }>();

export async function fetchBilibiliMetadata(
  id: string,
  signal?: AbortSignal,
): Promise<Metadata> {
  bvid.parse(id);
  signal?.throwIfAborted();
  const cached = cache.get(id);
  if (cached && cached.expires > Date.now()) return { ...cached.data };
  cache.delete(id);

  const project = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!project) throw new Error("Missing Supabase project URL");
  const url = new URL("/functions/v1/bilibili", project);
  url.searchParams.set("bvid", id);
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(
    () =>
      controller.abort(new DOMException("Bilibili timeout", "TimeoutError")),
    9000,
  );
  try {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Bilibili HTTP ${response.status}`);
    const data = metadata.parse(await response.json());
    controller.signal.throwIfAborted();
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(id, { data, expires: Date.now() + 86400000 });
    return { ...data };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}
