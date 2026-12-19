import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { bilibiliImage } from "./bilibili.ts";
import type { DemoVideo } from "./demo-library.ts";

const workId = z
  .string()
  .regex(/^(?:youtube-[\w-]{11}|bilibili-BV[A-Za-z0-9]{10})$/);
const timestamp = z.iso.datetime({ offset: true });
const channel = z.object({
  id: z.uuid(),
  platform: z.enum(["youtube", "bilibili"]),
  external_id: z.string().min(1),
  title: z.string().min(1),
  following: z.boolean(),
  checked_at: timestamp.nullable(),
  error: z.string().nullable(),
});
const update = z.object({
  work_id: workId,
  channel_id: z.uuid(),
  title: z.string().trim().min(1),
  creator: z.string().trim().min(1),
  image: z.union([z.literal(""), bilibiliImage]),
  published_at: timestamp,
  unread: z.boolean(),
  created_at: timestamp,
});
const feedSchema = z.object({
  channels: z.array(channel),
  updates: z.array(update),
});

export type ChannelFeed = z.infer<typeof feedSchema>;
export const emptyFeed: ChannelFeed = { channels: [], updates: [] };

// A reminder can be played without a catalog record, even if a different
// copy of the same work is already in a public or private library.
export function updateVideo(row: ChannelFeed["updates"][number]): DemoVideo {
  const id = row.work_id;
  const platform = id.startsWith("youtube-") ? "youtube" : "bilibili";
  const externalId = id.slice(platform.length + 1);
  return {
    id,
    platform,
    externalId,
    watchUrl:
      platform === "youtube"
        ? `https://www.youtube.com/watch?v=${externalId}`
        : `https://www.bilibili.com/video/${externalId}`,
    title: row.title,
    creator: row.creator,
    image: platform === "bilibili" ? row.image : "",
    duration: "",
    tags: [],
  };
}

export async function loadChannelFeed(
  client: SupabaseClient,
  signal?: AbortSignal,
) {
  const request = client.rpc("channel_feed");
  const { data, error } = await (signal
    ? request.abortSignal(signal)
    : request);
  if (error) throw error;
  return feedSchema.parse(data);
}

export async function setChannelFollow(
  client: SupabaseClient,
  id: string,
  enabled: boolean,
) {
  const { error } = await client.rpc("follow_channel", {
    p_id: z.uuid().parse(id),
    p_enabled: z.boolean().parse(enabled),
  });
  if (error) throw error;
}

export async function readChannelUpdates(
  client: SupabaseClient,
  id: string | null,
) {
  const { error } = await client.rpc("read_channel_updates", {
    p_work_id: workId.nullable().parse(id),
  });
  if (error) throw error;
}

export function hasNewUpdates(previous: ChannelFeed, next: ChannelFeed) {
  const known = new Set(previous.updates.map((row) => row.work_id));
  return next.updates.some((row) => row.unread && !known.has(row.work_id));
}

export function summarizeFeed(feed: ChannelFeed, search: string) {
  const counts = new Map<string, number>();
  let unread = 0;
  for (const row of feed.updates) {
    if (row.unread) {
      counts.set(row.channel_id, (counts.get(row.channel_id) ?? 0) + 1);
      unread++;
    }
  }
  const q = search.trim().normalize("NFKC").toLowerCase();
  const matches = feed.channels.filter(({ platform, title, external_id }) =>
    [platform, title, external_id].some((text) =>
      text.normalize("NFKC").toLowerCase().includes(q),
    ),
  );
  const followed = feed.channels
    .filter((row) => row.following)
    .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
  return { counts, unread, followed, matches };
}
