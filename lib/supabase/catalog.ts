import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  demoVideos,
  noteSchema,
  storedVideoSchema,
  tagSchema,
  type DemoVideo,
} from "../demo-library.ts";

const publicTagSchema = tagSchema.regex(/^\P{Cc}+$/u);
const tagDetailSchema = z.object({
  name: publicTagSchema,
  count: z.number().int().positive(),
  mine: z.boolean(),
});

export type CatalogItem = {
  video: DemoVideo;
  mine: boolean;
  uploader: string | null;
  tagDetails?: z.infer<typeof tagDetailSchema>[];
};

// Keep the first preview small, then use the RPC's full page size so a
// thousand-work catalog doesn't need a dozen round trips to enable filters.
const PREVIEW_SIZE = 100;
const PAGE_SIZE = 500;
export const workIdSchema = z
  .string()
  .regex(
    /^(?:demo-[1-6]|youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$/,
  );
const taggableIdSchema = workIdSchema.refine((id) => !id.startsWith("demo-"));
const nicknameSchema = z.string().trim().nullable();
const publishableSchema = storedVideoSchema.refine((video) =>
  Boolean(video.watchUrl && video.externalId),
);

const classification = z.object({
  categories: z.array(publicTagSchema).max(2),
  ai_tags: z.array(publicTagSchema).max(6),
  ai_pending: z.boolean(),
  categories_manual: z.boolean().optional(),
});

function aiFields(row: Partial<z.infer<typeof classification>>) {
  return {
    ...(row.categories?.length && { categories: row.categories }),
    ...(row.ai_tags?.length && { aiTags: row.ai_tags }),
    ...(row.ai_pending && { aiPending: true }),
    ...(row.categories_manual && { categoriesManual: true }),
  };
}

const rowsSchema = z
  .array(
    z.object({
      ...classification.partial().shape,
      work_id: workIdSchema,
      title: z.string().max(120),
      creator: z.string().max(120),
      tags: z.array(tagSchema).max(20),
      tag_details: z.array(tagDetailSchema).max(20).optional(),
      mine: z.boolean(),
      uploader: nicknameSchema.optional(),
      note: noteSchema.nullish(),
      image: z.string().max(200).optional(),
    }),
  )
  .max(PAGE_SIZE);

function toCatalogItem(row: z.infer<typeof rowsSchema>[number]): CatalogItem {
  const id = row.work_id;
  const sample = demoVideos.find((video) => video.id === id);
  const feedback = row.note ? { note: row.note } : {};
  if (sample)
    return {
      video: storedVideoSchema.parse({ ...sample, ...feedback }),
      mine: false,
      uploader: null,
    };

  const platform = id.startsWith("youtube-") ? "youtube" : "bilibili";
  const externalId = id.slice(platform.length + 1);
  const watchUrl =
    platform === "youtube"
      ? `https://www.youtube.com/watch?v=${externalId}`
      : `https://www.bilibili.com/video/${externalId}`;
  const video = storedVideoSchema.parse({
    id,
    platform,
    externalId,
    watchUrl,
    title: row.title,
    ...feedback,
    creator: row.creator,
    tags: row.tags,
    duration: "",
    image: row.image ?? "",
  });
  return {
    video: { ...video, ...aiFields(row) },
    mine: row.mine,
    uploader: row.uploader || null,
    ...(row.tag_details && { tagDetails: row.tag_details }),
  };
}

const updateRows = z
  .array(classification.extend({ work_id: taggableIdSchema }))
  .max(PAGE_SIZE);

// Poll only the pending slice, never re-fetch every page of a large library.
export async function loadClassificationUpdates(
  client: SupabaseClient,
  pending: string[],
  signal: AbortSignal,
) {
  const ids =
    pending.length <= PAGE_SIZE
      ? pending
      : [...pending.slice(0, 50), ...pending.slice(50 - PAGE_SIZE)];
  const { data, error } = await client
    .rpc("read_video_classifications", { p_work_ids: ids })
    .abortSignal(signal);
  if (error) throw error;
  const updates = new Map<string, Partial<DemoVideo>>();
  for (const row of updateRows.parse(data)) {
    if (!row.ai_pending) updates.set(row.work_id, aiFields(row));
  }
  return updates;
}

export async function loadCatalog(
  client: SupabaseClient,
  onFirstPage?: (items: CatalogItem[]) => void,
  signal?: AbortSignal,
): Promise<CatalogItem[]> {
  const items = new Map<string, CatalogItem>();
  for (let offset = 0; ;) {
    const limit = offset === 0 ? PREVIEW_SIZE : PAGE_SIZE;
    const query = client.rpc("read_catalog", {
      p_offset: offset,
      p_limit: limit,
    });
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    const rows = rowsSchema.parse(data);
    const before = items.size;
    for (const row of rows) {
      if (!items.has(row.work_id)) items.set(row.work_id, toCatalogItem(row));
    }
    if (rows.length < limit) return [...items.values()];
    if (offset === 0) onFirstPage?.([...items.values()]);
    if (before === items.size)
      throw new Error("Catalogue pagination made no progress");
    offset += limit;
  }
}

export async function publishWork(
  client: SupabaseClient,
  video: DemoVideo,
): Promise<boolean> {
  const work = publishableSchema.parse(video);
  const { data, error } = await client.rpc("publish_work", {
    p_platform: work.platform,
    p_external_id: work.externalId,
    p_title: work.title,
    p_creator: work.creator.trim(),
    p_tags: work.tags,
    p_image: work.image,
  });
  if (error) throw error;
  return z.boolean().parse(data);
}

export async function setWorkCategories(
  client: SupabaseClient,
  workId: string,
  categories: string[],
) {
  const { error } = await client.rpc("set_work_categories", {
    p_work_id: taggableIdSchema.parse(workId),
    p_categories: z.array(publicTagSchema).max(2).parse(categories),
  });
  if (error) throw error;
}

export async function setWorkTag(
  client: SupabaseClient,
  workId: string,
  tag: string,
  enabled: boolean,
): Promise<void> {
  const { error } = await client.rpc("set_work_tag", {
    p_work_id: taggableIdSchema.parse(workId),
    p_tag: publicTagSchema.parse(tag),
    p_enabled: z.boolean().parse(enabled),
  });
  if (error) throw error;
}

export async function removeWork(
  client: SupabaseClient,
  workId: string,
): Promise<void> {
  const { error } = await client.rpc("remove_work", {
    p_work_id: workIdSchema.parse(workId),
  });
  if (error) throw error;
}

export async function getCatalogProfile(
  client: SupabaseClient,
): Promise<{ admin: boolean; nickname: string }> {
  const [admin, nickname] = await Promise.all([
    client.rpc("catalog_admin"),
    client.rpc("my_nickname"),
  ]);
  if (admin.error) throw admin.error;
  if (nickname.error) throw nickname.error;
  return {
    admin: z.boolean().parse(admin.data),
    nickname: nicknameSchema.parse(nickname.data) ?? "",
  };
}
