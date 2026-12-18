import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { CatalogItem } from "./supabase/catalog.ts";

export const pageSize = 50;
export const removalLimit = 10000;
export const initialFilters = {
  query: "",
  platform: "",
  creator: "",
  uploader: "",
  channel: "",
  tags: [] as string[],
};
export type ManagementFilters = typeof initialFilters;

const workId = z
  .string()
  .regex(
    /^(?:demo-[1-6]|youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$/,
  );
const channelRow = z.object({
  work_id: workId,
  channel_id: z
    .string()
    .regex(/^(?:youtube-UC[\w-]{22}|bilibili-[1-9]\d{0,18})$/),
  channel_name: z.string().max(120),
});
export type ChannelsByWork = Map<string, z.infer<typeof channelRow>>;

export async function loadCatalogChannels(
  client: SupabaseClient,
  signal: AbortSignal,
) {
  const byWork: ChannelsByWork = new Map();
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    signal.throwIfAborted();
    const { data, error } = await client
      .rpc("list_catalog_channels", {
        p_offset: offset,
        p_limit: limit,
      })
      .abortSignal(signal);
    if (error) throw error;
    const rows = z.array(channelRow).max(limit).parse(data);
    for (const row of rows) {
      if (byWork.has(row.work_id))
        throw new Error("Repeated channel association");
      byWork.set(row.work_id, row);
    }
    if (rows.length < limit) return byWork;
  }
}

// Keep missing attribution and system samples distinct even when a display
// name happens to match one of the labels shown by the interface.
export function uploaderKey(item: CatalogItem) {
  return item.uploader
    ? "name:" + item.uploader
    : item.video.id.startsWith("demo-")
      ? "sample"
      : "unknown";
}

const dimensions = ["platform", "creator", "uploader", "channel"] as const;
export type Dimension = (typeof dimensions)[number];
function increment(map: Map<string, number>, value: string) {
  if (value) map.set(value, (map.get(value) ?? 0) + 1);
}

export function filterManagement(
  items: CatalogItem[],
  filters: ManagementFilters,
  channels: ChannelsByWork,
) {
  const results: CatalogItem[] = [];
  const counts = {
    platform: new Map<string, number>(),
    creator: new Map<string, number>(),
    uploader: new Map<string, number>(),
    channel: new Map<string, number>(),
    tags: new Map<string, number>(),
  };
  const terms = filters.query
    .normalize("NFKC")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  for (const item of items) {
    const { video, uploader } = item;
    if (!filters.tags.every((tag) => video.tags.includes(tag))) continue;
    if (terms.length) {
      const text = [
        video.id,
        video.title,
        video.creator,
        uploader,
        ...video.tags,
      ]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
    }
    const values = {
      platform: video.platform,
      creator: video.creator,
      uploader: uploaderKey(item),
      channel: channels.get(video.id)?.channel_id ?? "",
    };
    // Each menu shows the number that choosing that option would produce
    // with the other fields still applied. Additional tags narrow the result.
    const excluded = dimensions.filter(
      (key) => filters[key] && filters[key] !== values[key],
    );
    if (excluded.length > 1) continue;
    if (excluded.length === 1) {
      const key = excluded[0];
      increment(counts[key], values[key]);
      continue;
    }
    results.push(item);
    for (const key of dimensions) increment(counts[key], values[key]);
    for (const tag of new Set(video.tags))
      if (!filters.tags.includes(tag)) increment(counts.tags, tag);
  }
  return { results, counts };
}

export function selectedInResults(
  results: CatalogItem[],
  selected: Set<string>,
) {
  return results.filter(({ video }) => selected.has(video.id));
}

export function selectItems(
  current: Set<string>,
  items: CatalogItem[],
  enabled: boolean,
) {
  const next = new Set(current);
  for (const { video } of items) {
    if (enabled) next.add(video.id);
    else next.delete(video.id);
  }
  return next;
}

export function managementPage(items: CatalogItem[], page: number) {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.max(1, Math.min(pages, page));
  return {
    pages,
    current,
    rows: items.slice((current - 1) * pageSize, current * pageSize),
  };
}

export function canConfirmRemoval(
  ids: string[],
  selected: Set<string>,
  typed: string,
) {
  return (
    ids.length > 0 &&
    ids.length <= removalLimit &&
    ids.length === selected.size &&
    ids.every((id) => selected.has(id)) &&
    (ids.length < 10 || typed.trim() === String(ids.length))
  );
}

export async function removeCatalogWorks(
  client: SupabaseClient,
  userId: string,
  ids: string[],
) {
  const input = z
    .array(workId)
    .min(1)
    .max(removalLimit)
    .refine((values) => values.length === new Set(values).size)
    .parse(ids);
  // Submit the frozen ID list once. No per-item requests and no automatic
  // replay on an uncertain network response.
  const { data, error } = await client
    .rpc("remove_works", {
      p_work_ids: input,
      p_expected_user_id: z.uuid().parse(userId),
    })
    .abortSignal(AbortSignal.timeout(30000));
  if (error) throw error;
  return z.number().int().min(0).max(input.length).parse(data);
}
