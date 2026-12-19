import { z } from "zod";
import { bilibiliImage, bvid } from "../bilibili/schema.ts";
import {
  ChannelError,
  encodeCursor,
  fail,
  json,
  label,
  makeReader,
  parseCursor,
  youtubeChannel,
  youtubeId,
  type ChannelPage,
  type ReadSource,
  type Video,
} from "./source-utils.ts";
import { fetchPublicUploads } from "./youtube-list.ts";

export { ChannelError, type ChannelPage } from "./source-utils.ts";

const youtubeHandle = z
  .string()
  .max(100)
  .regex(/^@[\p{L}\p{M}\p{N}_.·-]+$/u);
const uid = z.string().regex(/^[1-9]\d{0,18}$/);
const cursor = z.string().min(1).max(8191).nullable();
const playlistId = z.string().regex(/^[A-Za-z0-9_-]{10,100}$/);
const youtubeSource = z.union([youtubeChannel, youtubeHandle]);
export const sourceFields = z.object({
  platform: z.enum(["youtube", "bilibili"]),
  kind: z.enum(["channel", "import", "watch", "poll", "playlist"]).optional(),
  channel: z.string().min(1).max(120),
});
const sourceSchema = sourceFields
  .extend({ cursor })
  .refine(({ platform, kind, channel }) => {
    if (kind === "playlist")
      return platform === "youtube" && playlistId.safeParse(channel).success;
    return (platform === "youtube" ? youtubeSource : uid).safeParse(channel)
      .success;
  });
export type ChannelSource = z.infer<typeof sourceSchema>;

const biliEnvelope = z.object({
  code: z.number().int(),
  data: z.unknown().optional(),
});
const aid = z.number().int().positive();
const biliPage = z.object({
  has_more: z.boolean(),
  total_count: z.number().int().nonnegative(),
  media_list: z.array(z.unknown()).max(50).nullable(),
});
const biliItem = z.object({
  id: aid,
  bv_id: bvid,
  type: z.literal(2),
  title: label,
  upper: z.object({ mid: z.union([aid, uid]), name: label }),
  cover: z.string().nullish(),
  pubtime: z.number().int().positive().max(253402300799).optional(),
  rights: z
    .object({ pay: z.number().optional(), ugc_pay: z.number().optional() })
    .optional(),
});

async function bilibili(
  read: ReadSource,
  channel: string,
  cursor: string | null,
): Promise<ChannelPage> {
  const resume =
    cursor === null
      ? null
      : parseCursor(
          cursor,
          z.object({
            mid: z.literal(channel),
            oid: aid,
            seen: z.number().int().nonnegative(),
          }),
        );
  const url = new URL("https://api.bilibili.com/x/v2/medialist/resource/list");
  url.search = new URLSearchParams({
    type: "1",
    biz_id: channel,
    otype: "2",
    ps: "20",
    direction: "false",
    desc: "true",
    sort_field: "1",
    tid: "0",
    with_current: "false",
    ...(resume ? { oid: String(resume.oid) } : {}),
  }).toString();
  const result = biliEnvelope.parse(json(await read(url)));
  if ([-352, -412, -799, -509, -403].includes(result.code))
    fail("rate_limited");
  if ([-404, -400, -626].includes(result.code)) fail("not_found");
  if (result.code !== 0) fail("upstream_error");
  const page = biliPage.parse(result.data);
  const list = page.media_list ?? [];
  const seen = (resume?.seen ?? 0) + list.length;
  if (!list.length && (page.has_more || (!resume && page.total_count)))
    fail("invalid_response");
  if (!page.has_more && seen < page.total_count) fail("incomplete");
  const items: Video[] = [];
  let name: string | undefined;
  for (const raw of list) {
    const item = biliItem.safeParse(raw);
    if (!item.success) continue;
    const row = item.data;
    if (String(row.upper.mid) !== channel) continue;
    name = row.upper.name;
    if (row.rights?.pay || row.rights?.ugc_pay) continue;
    const cover = bilibiliImage.safeParse(
      row.cover?.replace(/^http:\/\//, "https://"),
    );
    items.push({
      id: row.bv_id,
      title: row.title,
      creator: name,
      image: cover.data ?? "",
      publishedAt: row.pubtime
        ? new Date(row.pubtime * 1000).toISOString()
        : null,
    });
  }
  if (list.length && !name) fail("invalid_response");
  let next: string | null = null;
  if (page.has_more) {
    const tail = z.object({ id: aid }).safeParse(list.at(-1));
    if (!tail.success || tail.data.id === resume?.oid) fail("invalid_response");
    next = encodeCursor({ mid: channel, oid: tail.data.id, seen });
  }
  return {
    name: name ?? channel,
    channelId: channel,
    total: page.total_count,
    items,
    next,
    skipped: list.length - items.length,
  };
}

const youtubeToken = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[A-Za-z0-9_+%.=/-]+$/);
const channelInfo = z.object({
  id: youtubeChannel,
  snippet: z.object({ title: label }),
  contentDetails: z.object({
    relatedPlaylists: z.object({ uploads: z.string().regex(/^UU[\w-]{22}$/) }),
  }),
});
const playlist = z.object({
  items: z.array(z.unknown()).max(50),
  pageInfo: z.object({ totalResults: z.number().int().nonnegative() }),
  nextPageToken: youtubeToken.optional(),
});
const entry = z.object({ contentDetails: z.object({ videoId: youtubeId }) });
const publicVideo = z.object({
  id: youtubeId,
  snippet: z.object({
    title: label,
    channelId: youtubeChannel,
    channelTitle: label.optional(),
    publishedAt: z.iso.datetime().optional(),
  }),
  status: z.object({ privacyStatus: z.literal("public") }),
});

function googleApi(read: ReadSource, key: string) {
  return (resource: string, params: Record<string, string>) => {
    const url = new URL("https://www.googleapis.com/youtube/v3/" + resource);
    url.search = new URLSearchParams(params).toString();
    return read(url, { headers: { "X-Goog-Api-Key": key } }).then(json);
  };
}
type GoogleApi = ReturnType<typeof googleApi>;

async function youtubeApi(
  get: GoogleApi,
  channel: string,
  cursor: string | null,
): Promise<ChannelPage> {
  const resume =
    cursor === null
      ? null
      : parseCursor(
          cursor,
          z.object({
            channel: z.literal(channel),
            id: youtubeChannel,
            name: label,
            page: youtubeToken,
          }),
        );
  let id: string, name: string;
  if (resume) ({ id, name } = resume);
  else {
    const rows = z.object({ items: z.array(channelInfo).max(1) }).parse(
      await get("channels", {
        part: "snippet,contentDetails",
        ...(channel.startsWith("@") ? { forHandle: channel } : { id: channel }),
      }),
    );
    const info = rows.items[0];
    if (!info) fail("not_found");
    id = info.id;
    name = info.snippet.title;
    if (
      (!channel.startsWith("@") && id !== channel) ||
      info.contentDetails.relatedPlaylists.uploads !== "UU" + id.slice(2)
    )
      fail("upstream_error");
  }
  const { result, videos } = await youtubeItems(
    get,
    "UU" + id.slice(2),
    resume?.page,
  );
  const items = videos
    .filter((v) => v.snippet.channelId === id)
    .map((v) => youtubeVideo(v, name));
  return {
    channelId: id,
    name,
    total: result.pageInfo.totalResults,
    items,
    next: result.nextPageToken
      ? encodeCursor({ channel, id, name, page: result.nextPageToken })
      : null,
    skipped: result.items.length - items.length,
  };
}

function youtubeVideo(v: z.infer<typeof publicVideo>, creator: string): Video {
  return {
    id: v.id,
    title: v.snippet.title,
    creator,
    image: "",
    publishedAt: v.snippet.publishedAt ?? null,
  };
}

// videos.list can change the order or omit inaccessible entries. Reconstruct
// the original order from playlistItems and never include unrelated results.
async function youtubeItems(
  get: GoogleApi,
  playlistId: string,
  pageToken?: string,
) {
  const result = playlist.parse(
    await get("playlistItems", {
      part: "contentDetails",
      playlistId,
      maxResults: "50",
      ...(pageToken ? { pageToken } : {}),
    }),
  );
  if (
    result.nextPageToken &&
    (result.nextPageToken === pageToken || result.items.length === 0)
  )
    fail("upstream_error");
  const ids = result.items.flatMap((raw) => {
    const parsed = entry.safeParse(raw);
    return parsed.success ? [parsed.data.contentDetails.videoId] : [];
  });
  if (result.items.length && !ids.length) fail("upstream_error");
  const found = new Map<string, z.infer<typeof publicVideo>>();
  const uniqueIds = [...new Set(ids)];
  if (ids.length) {
    const videos = z.object({ items: z.array(z.unknown()).max(50) }).parse(
      await get("videos", {
        part: "snippet,status",
        id: uniqueIds.join(","),
      }),
    );
    for (const raw of videos.items) {
      const parsed = publicVideo.safeParse(raw);
      if (parsed.success) found.set(parsed.data.id, parsed.data);
    }
  }
  return { result, videos: uniqueIds.flatMap((id) => found.get(id) ?? []) };
}

const playlistInfo = z.object({
  id: z.string(),
  snippet: z.object({ title: label }),
  status: z.object({ privacyStatus: z.string() }),
});

async function youtubePlaylist(
  get: GoogleApi,
  playlistId: string,
  cursor: string | null,
) {
  const resume =
    cursor === null
      ? null
      : parseCursor(
          cursor,
          z.object({
            playlistId: z.literal(playlistId),
            page: youtubeToken,
            seen: z.number().int().nonnegative(),
          }),
        );
  // Recheck visibility when a paused job resumes, even if the ID is unchanged.
  const info = z
    .object({ items: z.array(playlistInfo).max(1) })
    .parse(await get("playlists", { part: "snippet,status", id: playlistId }))
    .items[0];
  if (!info || info.status.privacyStatus !== "public") fail("not_found");
  if (info.id !== playlistId) fail("invalid_response");
  const { result, videos } = await youtubeItems(get, playlistId, resume?.page);
  const seen = (resume?.seen ?? 0) + result.items.length;
  if (!result.nextPageToken && seen < result.pageInfo.totalResults)
    fail("incomplete");
  if (result.nextPageToken && seen >= result.pageInfo.totalResults)
    fail("invalid_response");
  const items = videos.flatMap((v) =>
    v.snippet.channelTitle
      ? [
          {
            ...youtubeVideo(v, v.snippet.channelTitle),
            channelId: v.snippet.channelId,
          },
        ]
      : [],
  );
  return {
    playlistId,
    name: info.snippet.title,
    total: result.pageInfo.totalResults,
    items,
    next: result.nextPageToken
      ? encodeCursor({ playlistId, page: result.nextPageToken, seen })
      : null,
    skipped: result.items.length - items.length,
  };
}

export async function fetchChannelPage(
  input: ChannelSource,
  options: { youtubeKey?: string; fetch?: typeof fetch } = {},
) {
  const parsed = sourceSchema.safeParse(input);
  if (!parsed.success) fail("invalid_channel");
  const { platform, channel, cursor } = parsed.data;
  const read = makeReader(options.fetch ?? fetch);
  try {
    if (platform === "bilibili") return await bilibili(read, channel, cursor);
    const key = options.youtubeKey?.trim();
    if (parsed.data.kind === "playlist") {
      if (!key) fail("youtube_key");
      return await youtubePlaylist(googleApi(read, key), channel, cursor);
    }
    // Keep an in-progress job on its original pagination protocol.
    if (cursor === null ? !key : cursor.startsWith("web:"))
      return await fetchPublicUploads(read, channel, cursor);
    if (!key) fail("youtube_key");
    return await youtubeApi(googleApi(read, key), channel, cursor);
  } catch (error) {
    if (error instanceof ChannelError) throw error;
    fail("upstream_error");
  }
}
