import type { DemoVideo, Library } from "./demo-library.ts";
import type { CatalogItem } from "./supabase/catalog.ts";

export function tagIndex(videos: DemoVideo[]) {
  const counts = new Map<string, number>();
  for (const video of videos) {
    for (const tag of new Set(video.tags))
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const allTags = [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)!,
  );
  return { counts, allTags };
}

// Only the catalogue decides which public records exist. Old user-created
// links stay private, even when a matching public post appears later.
export function libraryView(personal: Library, items: CatalogItem[]) {
  const records = new Map(items.map((item) => [item.video.id, item]));
  const refs = new Set(personal.catalogRefs);
  const legacy = personal.videos.filter((v) => v.watchUrl && !refs.has(v.id));
  const publicVideos = items.map((item) => item.video);
  const videos = [...publicVideos, ...legacy.filter((v) => !records.has(v.id))];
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
  return { view, records, publicVideos, legacy };
}

// Do not persist a copy of the global library on each account. Private
// playlists and bookmarks keep references only to works they actually use.
export function privateSnapshot(personal: Library, next: Library): Library {
  const refs = new Set(personal.catalogRefs);
  const keep = new Map(
    personal.videos
      .filter((v) => v.watchUrl && !refs.has(v.id))
      .map((v) => [v.id, v]),
  );
  const needed = new Set([
    ...next.savedIds,
    ...(next.playlists ?? []).flatMap((p) => p.videoIds),
  ]);
  const catalogRefs: string[] = [];
  for (const video of next.videos) {
    if (!needed.has(video.id) || keep.has(video.id)) continue;
    keep.set(video.id, video);
    catalogRefs.push(video.id);
  }
  return { ...next, videos: [...keep.values()], catalogRefs };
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
