import {
  detailTags,
  librarySchema,
  storedVideoSchema,
  type DemoVideo,
  type Library,
} from "./demo-library.ts";
import type { CatalogItem } from "./supabase/catalog.ts";

function labelIndex(
  videos: DemoVideo[],
  labels: (video: DemoVideo) => string[],
) {
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  for (const video of videos) {
    for (const label of labels(video)) {
      const key = label.toLowerCase();
      const tag = names.get(key) ?? label;
      names.set(key, tag);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  const allTags = [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)!,
  );
  return { counts, allTags };
}

export function tagIndex(videos: DemoVideo[]) {
  return labelIndex(videos, detailTags);
}

export function categoryIndex(videos: DemoVideo[]) {
  const { counts, allTags } = labelIndex(videos, (v) => [
    ...new Set(v.categories),
  ]);
  return { counts, allCategories: allTags };
}

// Earlier snapshots stored personal links without a visibility field.
function privateLinks(personal: Library) {
  const refs = new Set(personal.catalogRefs);
  return personal.videos.filter((v) => v.watchUrl && !refs.has(v.id));
}

export function libraryView(personal: Library, items: CatalogItem[]) {
  const records = new Map(items.map((item) => [item.video.id, item]));
  const privateVideos = privateLinks(personal);
  const privateById = new Map(privateVideos.map((v) => [v.id, v]));
  const publicVideos = items.map((item) => item.video);
  const videos = [
    ...publicVideos,
    ...privateVideos.filter((v) => !records.has(v.id)),
  ];
  // Favorites and playlists refer to IDs, so prefer the owner's version
  // there while the public catalog always keeps its original metadata.
  const personalVideos = videos.map((v) => privateById.get(v.id) ?? v);
  const visible = new Set(videos.map((v) => v.id));
  const view: Library = {
    ...personal,
    videos,
    savedIds: personal.savedIds.filter((id) => visible.has(id)),
    playlists: personal.playlists?.map((list) => ({
      ...list,
      videoIds: list.videoIds.filter((id) => visible.has(id)),
    })),
  };
  return { view, records, publicVideos, privateVideos, personalVideos };
}

// Do not persist a copy of the global library on each account. Private
// playlists and bookmarks keep references only to works they actually use.
export function privateSnapshot(personal: Library, next: Library): Library {
  const keep = new Map(privateLinks(personal).map((v) => [v.id, v]));
  const needed = new Set([
    ...next.savedIds,
    ...(next.playlists ?? []).flatMap((p) => p.videoIds),
  ]);
  const catalogRefs: string[] = [];
  for (const video of next.videos) {
    if (!needed.has(video.id) || keep.has(video.id)) continue;
    // Bookmarks resolve their public note from the live catalogue.
    const reference = { ...video };
    delete reference.note;
    delete reference.privateReview;
    delete reference.categories;
    delete reference.categoriesManual;
    delete reference.aiTags;
    delete reference.aiPending;
    keep.set(video.id, reference);
    catalogRefs.push(video.id);
  }
  return { ...next, videos: [...keep.values()], catalogRefs };
}

export function savePrivateVideo(
  personal: Library,
  video: DemoVideo,
  mode: "add" | "edit",
): Library | null {
  const parsed = storedVideoSchema.safeParse(video);
  if (!parsed.success || !parsed.data.watchUrl) return null;
  const work = parsed.data;
  const exists = privateLinks(personal).some((v) => v.id === work.id);
  if (mode !== (exists ? "edit" : "add")) return null;

  // Compact unused placeholders before applying the snapshot limit. An
  // existing public bookmark becomes a private copy in the same slot.
  const snapshot = privateSnapshot(personal, personal);
  // The metadata editor omits feedback. A supplied empty field clears it.
  const previous = exists && snapshot.videos.find((v) => v.id === work.id);
  const saved = previous ? { ...previous, ...work } : work;
  if (!saved.note) delete saved.note;
  if (!saved.privateReview) delete saved.privateReview;
  const videos = exists
    ? snapshot.videos.map((v) => (v.id === work.id ? saved : v))
    : [saved, ...snapshot.videos.filter((v) => v.id !== work.id)];
  const result = librarySchema.safeParse({
    ...snapshot,
    videos,
    catalogRefs: snapshot.catalogRefs?.filter((id) => id !== work.id),
  });
  return result.success ? result.data : null;
}

export function byUploader(
  videos: DemoVideo[],
  records: Map<string, CatalogItem>,
  selected: string[],
) {
  if (!selected.length) return videos;
  const matches = new Set(selected);
  return videos.filter((v) => matches.has(records.get(v.id)?.uploader ?? ""));
}
