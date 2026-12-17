import { z } from "zod";
import { bvid, metadata, type Metadata } from "./schema.ts";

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
const view = z.object({
  code: z.literal(0),
  data: z.object({
    bvid,
    title: label,
    owner: z.object({ name: label }),
    pic: z.string(),
  }),
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "apikey, content-type",
};

// Bilibili only provides public fields here. Never forward client headers,
// cookies or a caller-provided upstream URL.
async function lookup(id: string): Promise<Metadata> {
  const url = new URL("https://api.bilibili.com/x/web-interface/view");
  url.searchParams.set("bvid", id);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error("Bilibili upstream unavailable");
  const { data } = view.parse(await response.json());
  if (data.bvid !== id) throw new Error("Unexpected BV identifier");
  return metadata.parse({
    title: data.title,
    creator: data.owner.name,
    image: data.pic.replace(/^http:\/\//, "https://"),
  });
}

// Bound calls and space per warm Edge worker, including duplicate misses.
const cache = new Map<string, { data: Metadata; expires: number }>();
let nextLookup = 0;

export async function handleRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors });
  if (request.method !== "GET")
    return new Response(null, { status: 405, headers: cors });
  const query = new URL(request.url).searchParams;
  const parsed = bvid.safeParse(query.get("bvid"));
  if (!parsed.success || query.size !== 1)
    return new Response(null, { status: 400, headers: cors });
  const id = parsed.data;
  const cached = cache.get(id);
  const now = Date.now();
  if (cached && cached.expires > now)
    return Response.json(cached.data, { headers: cors });
  if (now < nextLookup)
    return new Response(null, {
      status: 429,
      headers: { ...cors, "Retry-After": "1" },
    });
  nextLookup = now + 500;
  try {
    const data = await lookup(id).catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return lookup(id);
    });
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(id, { data, expires: Date.now() + 86400000 });
    return Response.json(data, { headers: cors });
  } catch {
    return new Response(null, { status: 502, headers: cors });
  }
}
