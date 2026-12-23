import type { DemoVideo } from "./demo-library";

export function downloadUploads(videos: readonly DemoVideo[]) {
  if (!videos.length) return;
  const exportedAt = new Date().toISOString();
  const data = {
    version: 1,
    exportedAt,
    count: videos.length,
    videos: videos.map((video) => ({
      id: video.id,
      platform: video.platform,
      externalId: video.externalId,
      watchUrl: video.watchUrl,
      title: video.title,
      creator: video.creator,
      categories: video.categories ?? [],
      aiTags: video.aiTags ?? [],
      tags: video.tags,
      note: video.note ?? "",
      image: video.image,
    })),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `my-uploads-${exportedAt.slice(0, 19).replaceAll(":", "-")}.json`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
}
