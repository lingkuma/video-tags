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
const sourceSchema = z.discriminatedUnion("platform", [
  z.object({
    platform: z.literal("youtube"),
    channel: z.union([youtubeChannel, youtubeHandle]),
    cursor,
  }),
  z.object({ platform: z.literal("bilibili"), channel: uid, cursor }),
]);
export type ChannelSource = z.infer<typeof sourceSchema>;

const biliEnvelope = z.object({
  code: z.number().int(),
  data: z.unknown().optional(),
});
const biliPage = z.object({
  page: z.object({
    pn: z.number().int().positive(),
    ps: z.number().int().min(1).max(50),
    count: z.number().int().nonnegative(),
  }),
  list: z.object({ vlist: z.array(z.unknown()).max(50) }),
});
const biliItem = z.object({
  bvid,
  title: label,
  author: label,
  mid: z.union([z.number().int().positive(), uid]),
  created: z.number().int().positive().max(253402300799).optional(),
  pic: z.string().nullish(),
  is_pay: z.number().optional(),
});

async function bilibili(
  read: ReadSource,
  channel: string,
  cursor: string | null,
): Promise<ChannelPage> {
  const pn =
    cursor === null
      ? 1
      : parseCursor(
          cursor,
          z.object({
            mid: z.literal(channel),
            pn: z.number().int().min(2),
          }),
        ).pn;
  const url = new URL("https://api.bilibili.com/x/space/arc/search");
  url.search = new URLSearchParams({
    mid: channel,
    pn: String(pn),
    ps: "30",
    order: "pubdate",
  }).toString();
  const result = biliEnvelope.parse(
    json(
      await read(url, {
        headers: { Referer: "https://space.bilibili.com/" + channel + "/" },
      }),
    ),
  );
  if ([-352, -412, -799, -509, -403].includes(result.code))
    fail("rate_limited");
  if ([-404, -400, -626].includes(result.code)) fail("not_found");
  if (result.code !== 0) fail("upstream_error");
  const {
    page,
    list: { vlist },
  } = biliPage.parse(result.data);
  if (page.pn !== pn || vlist.length > page.ps) fail("upstream_error");
  const more = page.ps * pn < page.count;
  if ((more && vlist.length < page.ps) || (!vlist.length && page.count > 0))
    fail("upstream_error");
  const items: Video[] = [];
  let name = channel;
  for (const raw of vlist) {
    const parsed = biliItem.safeParse(raw);
    if (!parsed.success) continue;
    const row = parsed.data;
    if (String(row.mid) !== channel) continue;
    name = row.author;
    if (row.is_pay) continue;
    const cover = bilibiliImage.safeParse(
      row.pic?.replace(/^http:\/\//, "https://"),
    );
    items.push({
      id: row.bvid,
      title: row.title,
      creator: row.author,
      image: cover.data ?? "",
      publishedAt: row.created
        ? new Date(row.created * 1000).toISOString()
        : null,
    });
  }
  if (
    vlist.length &&
    name === channel &&
    !items.length &&
    vlist.every((row) => !biliItem.safeParse(row).success)
  )
    fail("upstream_error");
  return {
    name,
    channelId: channel,
    total: page.count,
    items,
    next: more ? encodeCursor({ mid: channel, pn: pn + 1 }) : null,
    skipped: vlist.length - items.length,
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
    publishedAt: z.iso.datetime().optional(),
  }),
  status: z.object({ privacyStatus: z.literal("public") }),
});

async function youtubeApi(
  read: ReadSource,
  channel: string,
  cursor: string | null,
  key: string,
): Promise<ChannelPage> {
  function get(resource: string, params: Record<string, string>) {
    const url = new URL("https://www.googleapis.com/youtube/v3/" + resource);
    url.search = new URLSearchParams(params).toString();
    return read(url, { headers: { "X-Goog-Api-Key": key } }).then(json);
  }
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
  const result = playlist.parse(
    await get("playlistItems", {
      part: "contentDetails",
      playlistId: "UU" + id.slice(2),
      maxResults: "50",
      ...(resume ? { pageToken: resume.page } : {}),
    }),
  );
  if (
    result.nextPageToken &&
    (result.nextPageToken === resume?.page || result.items.length === 0)
  )
    fail("upstream_error");
  const ids = result.items.flatMap((raw) => {
    const parsed = entry.safeParse(raw);
    return parsed.success ? [parsed.data.contentDetails.videoId] : [];
  });
  if (result.items.length && !ids.length) fail("upstream_error");
  const found = new Map<string, Video>();
  if (ids.length) {
    const videos = z.object({ items: z.array(z.unknown()).max(50) }).parse(
      await get("videos", {
        part: "snippet,status",
        id: ids.join(","),
      }),
    );
    for (const raw of videos.items) {
      const parsed = publicVideo.safeParse(raw);
      if (parsed.success && parsed.data.snippet.channelId === id)
        found.set(parsed.data.id, {
          id: parsed.data.id,
          title: parsed.data.snippet.title,
          creator: name,
          image: "",
          publishedAt: parsed.data.snippet.publishedAt ?? null,
        });
    }
  }
  const items = [...new Set(ids)].flatMap((v) => found.get(v) ?? []);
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

export async function fetchChannelPage(
  input: ChannelSource,
  options: { youtubeKey?: string; fetch?: typeof fetch } = {},
): Promise<ChannelPage> {
  const parsed = sourceSchema.safeParse(input);
  if (!parsed.success) fail("invalid_channel");
  const { platform, channel, cursor } = parsed.data;
  const read = makeReader(options.fetch ?? fetch);
  try {
    if (platform === "bilibili") return await bilibili(read, channel, cursor);
    // Keep an in-progress job on its original pagination protocol.
    if (
      cursor === null ? !options.youtubeKey?.trim() : cursor.startsWith("web:")
    )
      return await fetchPublicUploads(read, channel, cursor);
    if (!options.youtubeKey?.trim()) fail("youtube_key");
    return await youtubeApi(read, channel, cursor, options.youtubeKey.trim());
  } catch (error) {
    if (error instanceof ChannelError) throw error;
    fail("upstream_error");
  }
}
