import { z } from "zod";
import { bilibiliImage } from "./bilibili.ts";

export type Platform = "youtube" | "bilibili";

export type DemoVideo = {
  id: string;
  externalId?: string;
  title: string;
  creator: string;
  platform: Platform;
  duration: string;
  tags: string[];
  // Catalogue-only metadata. Never persist it in an account snapshot or
  // submit it as the publisher's own tags.
  categories?: string[];
  categoriesManual?: boolean;
  aiTags?: string[];
  aiPending?: boolean;
  image: string;
  watchUrl?: string;
  note?: string;
  privateReview?: string;
};

const cover = (number: number) => `/covers/${number}.webp`;
export const demoVideos: DemoVideo[] = [
  {
    id: "demo-1",
    title: "雨夜东京 · 在街角慢慢走一圈",
    creator: "Mori Walks",
    platform: "youtube",
    duration: "24:18",
    tags: ["氛围感", "城市漫步"],
    image: cover(1),
  },
  {
    id: "demo-2",
    title: "给自己留一小时，什么也不做",
    creator: "慢慢生活研究所",
    platform: "bilibili",
    duration: "18:42",
    tags: ["放松", "生活"],
    image: cover(2),
  },
  {
    id: "demo-3",
    title: "Soft morning jazz for a quiet start",
    creator: "Sunday Radio",
    platform: "youtube",
    duration: "1:02:31",
    tags: ["音乐", "待看"],
    image: cover(3),
  },
  {
    id: "demo-4",
    title: "一份关于留白的设计笔记",
    creator: "林间设计事务所",
    platform: "bilibili",
    duration: "12:06",
    tags: ["灵感", "设计"],
    image: cover(4),
  },
  {
    id: "demo-5",
    title: "海边的风声，和一段很长的日落",
    creator: "Coastline Archive",
    platform: "youtube",
    duration: "32:10",
    tags: ["氛围感", "放松"],
    image: cover(5),
  },
  {
    id: "demo-6",
    title: "把旧相机带去山里的一天",
    creator: "阿屿的周末",
    platform: "bilibili",
    duration: "21:53",
    tags: ["生活", "待看"],
    image: cover(6),
  },
];

export function detailTags(video: DemoVideo): string[] {
  const seen = new Set<string>();
  return [...video.tags, ...(video.aiTags ?? [])].filter((label) => {
    const key = label.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function filterDemoVideos(
  videos: DemoVideo[],
  query: string,
  tags: string[],
  platform: Platform | "all",
  categories: string[] = [],
): DemoVideo[] {
  const normalizedQuery = query.trim().toLowerCase();
  const required = tags.map((tag) => tag.toLowerCase());
  return videos.filter((video) => {
    if (platform !== "all" && video.platform !== platform) return false;
    if (
      categories.length &&
      !video.categories?.some((name) => categories.includes(name))
    )
      return false;
    if (!required.length && !normalizedQuery) return true;
    const labels = detailTags(video).map((label) => label.toLowerCase());
    if (!required.every((tag) => labels.includes(tag))) return false;
    return (
      !normalizedQuery ||
      [
        video.id,
        video.externalId,
        video.title,
        video.creator,
        ...(video.categories ?? []),
        ...labels,
      ].some((text) => text?.toLowerCase().includes(normalizedQuery))
    );
  });
}

const validYoutubeId = (id: string | null) =>
  id !== null && /^[A-Za-z0-9_-]{11}$/.test(id);

export function parseVideoUrl(
  input: string,
): Pick<DemoVideo, "id" | "externalId" | "platform" | "watchUrl"> | null {
  if (!z.string().trim().min(1).max(2048).safeParse(input).success) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.port
  )
    return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  if (
    ["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(
      host,
    )
  ) {
    let id = "";
    if (host === "youtu.be")
      id = url.pathname.match(/^\/([^/]+)\/?$/)?.[1] ?? "";
    else if (url.pathname === "/watch") id = url.searchParams.get("v") ?? "";
    else
      id =
        url.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)\/?$/)?.[1] ?? "";
    if (validYoutubeId(id))
      return {
        id: `youtube-${id}`,
        externalId: id,
        platform: "youtube",
        watchUrl: `https://www.youtube.com/watch?v=${id}`,
      };
  }

  if (["bilibili.com", "m.bilibili.com"].includes(host)) {
    const id = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/i)?.[1];
    if (id) {
      const canonicalId = `BV${id.slice(2)}`;
      return {
        id: `bilibili-${canonicalId}`,
        externalId: canonicalId,
        platform: "bilibili",
        watchUrl: `https://www.bilibili.com/video/${canonicalId}`,
      };
    }
  }
  return null;
}

export const tagSchema = z
  .string()
  .trim()
  .normalize("NFKC")
  .trim()
  .min(1)
  .max(24);
export function addTag(current: string[], text: string, existing: string[]) {
  const tag = tagSchema.safeParse(text);
  if (!tag.success) return null;
  const name =
    [...current, ...existing].find(
      (item) => item.toLowerCase() === tag.data.toLowerCase(),
    ) ?? tag.data;
  if (current.includes(name)) return current;
  if (current.length >= 20) return null;
  return [...new Set([...current, name])];
}

// Match the database's utf16_length and the textarea's maxLength.
const feedbackText = (limit: number) =>
  z
    .string()
    .trim()
    .refine((text) => text.length <= limit);
export const noteSchema = feedbackText(500);
export const reviewSchema = feedbackText(2000);

export const storedVideoSchema = z
  .object({
    id: z.string().min(1).max(120),
    platform: z.enum(["youtube", "bilibili"]),
    title: z.string().trim().min(1).max(120),
    tags: z.array(tagSchema).max(20),
    creator: z.string().max(120),
    duration: z.string().max(20),
    image: z.string().max(200),
    watchUrl: z.string().optional(),
    externalId: z.string().max(30).optional(),
    note: noteSchema.optional(),
    privateReview: reviewSchema.optional(),
  })
  .refine((item) => {
    const sample = demoVideos.find((video) => video.id === item.id);
    if (sample)
      return (
        item.platform === sample.platform &&
        item.image === sample.image &&
        item.watchUrl === undefined
      );
    const parsed = parseVideoUrl(item.watchUrl ?? "");
    return (
      parsed?.id === item.id &&
      parsed.platform === item.platform &&
      parsed.externalId === item.externalId &&
      parsed.watchUrl === item.watchUrl &&
      (item.image === "" ||
        (item.platform === "bilibili" &&
          bilibiliImage.safeParse(item.image).success))
    );
  });

export const MAX_PLAYLISTS = 100;
export const playlistIdSchema = z.uuidv4().toLowerCase();
export const playlistNameSchema = z.string().trim().min(1).max(40);
const playlistSchema = z.object({
  id: playlistIdSchema,
  name: playlistNameSchema,
  videoIds: z.array(z.string().max(120)).max(500).refine(unique),
});
export type Playlist = z.infer<typeof playlistSchema>;

export function authorKey(creator: string): string {
  return creator.trim().toLowerCase();
}

const authorNoteSchema = z.object({
  creator: z.string().trim().min(1).max(120),
  description: z.string().max(1000),
});
export type AuthorNote = z.infer<typeof authorNoteSchema>;

function unique(values: string[]) {
  return new Set(values).size === values.length;
}

export const librarySchema = z
  .object({
    videos: z.array(storedVideoSchema).max(500),
    catalogRefs: z.array(z.string().max(120)).max(500).optional(),
    savedIds: z.array(z.string().max(120)).max(500),
    playlists: z
      .array(playlistSchema)
      .max(MAX_PLAYLISTS)
      .refine((lists) => unique(lists.map((list) => list.id)))
      .refine((lists) => unique(lists.map((list) => list.name.toLowerCase())))
      .optional(),
    authorNotes: z
      .array(authorNoteSchema)
      .max(500)
      .refine((notes) => unique(notes.map((note) => authorKey(note.creator))))
      .optional(),
  })
  .refine(({ videos, savedIds, playlists = [] }) => {
    const ids = new Set(videos.map((video) => video.id));
    return (
      ids.size === videos.length &&
      savedIds.every((id) => ids.has(id)) &&
      playlists.every((list) => list.videoIds.every((id) => ids.has(id)))
    );
  });
// A rendered library can contain live catalogue metadata. The storage
// schema deliberately strips those fields when saving a private snapshot.
export type Library = Omit<z.infer<typeof librarySchema>, "videos"> & {
  videos: DemoVideo[];
};

export function removeVideo(library: Library, id: string): Library {
  const result: Library = {
    ...library,
    videos: library.videos.filter((video) => video.id !== id),
    savedIds: library.savedIds.filter((savedId) => savedId !== id),
  };
  if (library.playlists) {
    result.playlists = library.playlists.map((list) => ({
      ...list,
      videoIds: list.videoIds.filter((videoId) => videoId !== id),
    }));
  }
  return result;
}

export const initialLibrary: Library = {
  videos: demoVideos,
  savedIds: ["demo-2", "demo-5"],
};
