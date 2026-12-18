import { z } from "zod";
import { bilibiliImage, bvid } from "../bilibili/schema.ts";
import {
  ChannelError,
  label,
  makeReader,
  youtubeId,
} from "../channel-import/source-utils.ts";

const videoRef = z.discriminatedUnion("platform", [
  z.object({ platform: z.literal("youtube"), externalId: youtubeId }),
  z.object({ platform: z.literal("bilibili"), externalId: bvid }),
]);
export type VideoRef = z.infer<typeof videoRef>;
export type VideoMetadata = {
  title: string;
  channelTitle?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  publishedAt?: string;
};

// Bilibili's 51-bit AV/BV identifier encoding. Convert locally even if the
// metadata endpoint is rate limited, without losing precision to JS bitwise ops.
const alphabet = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";
function biliVideo(id: string): VideoRef | null {
  if (/^bv[0-9a-z]{10}$/i.test(id))
    return { platform: "bilibili", externalId: "BV" + id.slice(2) };
  if (!/^av[1-9]\d{0,15}$/i.test(id)) return null;
  const aid = BigInt(id.slice(2));
  const limit = BigInt(2) ** BigInt(51);
  if (aid >= limit) return null;
  let value = (limit | aid) ^ BigInt(23442827791579);
  const chars = ["B", "V", "1"];
  for (let i = 11; i >= 3; i--) {
    chars[i] = alphabet[Number(value % BigInt(58))];
    value /= BigInt(58);
  }
  [chars[3], chars[9]] = [chars[9], chars[3]];
  [chars[4], chars[7]] = [chars[7], chars[4]];
  return { platform: "bilibili", externalId: chars.join("") };
}

function param(url: URL, name: string) {
  const values = url.searchParams.getAll(name);
  return values.length === 1 ? values[0] : "";
}

function youtubeVideo(url: URL, allowWrapper = true): VideoRef | null {
  const path = url.pathname;
  let id: string | undefined;
  if (["youtu.be", "www.youtu.be"].includes(url.hostname))
    id = path.match(/^\/([\w-]{11})\/?$/)?.[1];
  else if (
    ["youtube-nocookie.com", "www.youtube-nocookie.com"].includes(url.hostname)
  )
    id = path.match(/^\/embed\/([\w-]{11})\/?$/)?.[1];
  else if (
    [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "music.youtube.com",
    ].includes(url.hostname)
  ) {
    if (/^\/watch\/?$/.test(path)) id = param(url, "v");
    else if (allowWrapper && path === "/attribution_link") {
      const target = new URL(param(url, "u"), "https://www.youtube.com");
      return safeUrl(target) ? youtubeVideo(target, false) : null;
    } else id = path.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})\/?$/)?.[1];
  }
  return id && youtubeId.safeParse(id).success
    ? { platform: "youtube", externalId: id }
    : null;
}

function safeUrl(url: URL) {
  return (
    ["http:", "https:"].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.port
  );
}

type Candidate = VideoRef | { short: string };
function parseLink(link: string): Candidate | null {
  if (
    !/^(?:https?:\/\/)?[a-z0-9.-]+\//i.test(link) ||
    link.length > 8192 ||
    /[\s\\\p{Cc}]/u.test(link)
  )
    return null;
  try {
    const url = new URL(
      (/^https?:/i.test(link) ? link : "https://" + link).replace(
        /&amp;/gi,
        "&",
      ),
    );
    if (!safeUrl(url)) return null;
    const { hostname, pathname } = url;
    if (hostname === "b23.tv") {
      const code = pathname.match(/^\/([\w-]{3,32})\/?$/)?.[1];
      if (!code) return null;
      return biliVideo(code) ?? { short: "https://b23.tv/" + code };
    }
    if (
      ["www.bilibili.com", "m.bilibili.com", "bilibili.com"].includes(hostname)
    )
      return biliVideo(
        pathname.match(/^\/(?:s\/)?video\/(\w+)\/?$/)?.[1] ?? "",
      );
    if (hostname === "player.bilibili.com" && pathname === "/player.html") {
      return biliVideo(
        url.searchParams.has("bvid")
          ? param(url, "bvid")
          : "av" + param(url, "aid"),
      );
    }
    return youtubeVideo(url);
  } catch {
    return null;
  }
}

// Match entire URL tokens before validating the host. A URL embedded in an
// unrelated URL's path, query or credentials must not trigger a group reply.
const linkToken =
  /(?:^|[\s(<'"\x60\[{},;【】「」『』（）“”‘’，。！：？、；\u200b]|[\u0080-\uffff](?=https?:\/\/))((?:https?:\/\/|[a-z0-9.-]+\/)[^\s<>()\[\]{}'"\x60,;【】「」『』（）“”‘’，。！：？、；\u200b]+)/gi;
const shareText = z.string().max(16384);
export function extractVideoLinks(text: string): string[] {
  if (!shareText.safeParse(text).success) return [];
  const links = new Map<string, string>();
  for (const match of text.replace(/&amp;/gi, "&").matchAll(linkToken)) {
    const link = match[1].replace(/[.!?]+$/, "");
    const ref = parseLink(link);
    if (!ref) continue;
    const key =
      "short" in ref ? ref.short : ref.platform + ":" + ref.externalId;
    if (!links.has(key)) links.set(key, link);
  }
  return [...links.values()];
}

export async function resolveVideoLink(
  link: string,
  fetcher: typeof fetch = fetch,
): Promise<VideoRef | null> {
  if (!shareText.safeParse(link).success) return null;
  let ref = parseLink(link.trim());
  if (!ref || !("short" in ref)) return ref;
  // Only contact b23.tv. Never forward query strings, credentials, or headers
  // from a message, and never request a redirect destination automatically.
  const visited = new Set<string>();
  const signal = AbortSignal.timeout(3000);
  try {
    while (ref && "short" in ref && visited.size < 3) {
      if (visited.has(ref.short)) return null;
      visited.add(ref.short);
      const response = await fetcher(ref.short, {
        credentials: "omit",
        redirect: "manual",
        signal,
      });
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (
        ![301, 302, 303, 307, 308].includes(response.status) ||
        !location ||
        location.length > 8192
      )
        return null;
      ref = parseLink(new URL(location, ref.short).href);
    }
    return ref && "platform" in ref && ref.platform === "bilibili" ? ref : null;
  } catch {
    return null;
  }
}

const oEmbed = z.object({ title: label, author_name: label });
const view = z.object({
  code: z.literal(0),
  data: z.object({
    bvid,
    title: label,
    owner: z.object({ name: label }),
    pic: z.string().nullish(),
    duration: z
      .number()
      .int()
      .positive()
      .max(999999999)
      .optional()
      .catch(undefined),
    pubdate: z
      .number()
      .int()
      .positive()
      .max(253402300799)
      .optional()
      .catch(undefined),
  }),
});

async function lookup(
  ref: VideoRef,
  fetcher: typeof fetch,
): Promise<VideoMetadata> {
  const read = makeReader((url, init) =>
    fetcher(url, {
      ...init,
      signal: AbortSignal.timeout(2500),
    }),
  );
  const id = ref.externalId;
  if (ref.platform === "youtube") {
    const url = new URL("https://www.youtube.com/oembed");
    url.searchParams.set("url", "https://www.youtube.com/watch?v=" + id);
    url.searchParams.set("format", "json");
    const data = oEmbed.parse(JSON.parse(await read(url)));
    // The website derives YouTube covers from the verified video ID.
    return { title: data.title, channelTitle: data.author_name };
  }
  const url = new URL("https://api.bilibili.com/x/web-interface/view");
  url.searchParams.set("bvid", id);
  const { data } = view.parse(JSON.parse(await read(url)));
  if (data.bvid !== id) throw new Error("Unexpected video ID");
  const image = bilibiliImage.safeParse(
    data.pic?.replace(/^http:\/\//, "https://"),
  );
  return {
    title: data.title,
    channelTitle: data.owner.name,
    ...(image.success && { thumbnailUrl: image.data }),
    ...(data.duration && { durationSec: data.duration }),
    ...(data.pubdate && {
      publishedAt: new Date(data.pubdate * 1000).toISOString(),
    }),
  };
}

const cache = new Map<string, { data: VideoMetadata; expires: number }>();
export async function fetchVideoMetadata(
  input: VideoRef,
  fetcher: typeof fetch = fetch,
): Promise<VideoMetadata> {
  const ref = videoRef.parse(input);
  const key = ref.platform + ":" + ref.externalId;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return { ...cached.data };
  cache.delete(key);
  try {
    const data = await lookup(ref, fetcher).catch(async (error) => {
      if (
        ref.platform !== "bilibili" ||
        (error instanceof ChannelError &&
          ["not_found", "rate_limited"].includes(error.code))
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
      return lookup(ref, fetcher);
    });
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(key, { data, expires: Date.now() + 86400000 });
    return { ...data };
  } catch {
    return {
      title:
        (ref.platform === "youtube" ? "YouTube " : "哔哩哔哩 ") +
        ref.externalId,
    };
  }
}
