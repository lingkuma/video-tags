export type Platform = "youtube" | "bilibili";

export type DemoVideo = {
  id: string;
  title: string;
  creator: string;
  platform: Platform;
  duration: string;
  tags: string[];
  image: string;
};

// Fictional entries and unrelated mood photography, never remote video metadata.
export const demoVideos: DemoVideo[] = [
  { id: "demo-1", title: "雨夜东京 · 在街角慢慢走一圈", creator: "Mori Walks", platform: "youtube", duration: "24:18", tags: ["氛围感", "城市漫步"], image: "https://images.unsplash.com/photo-1519608487953-e999c86e7455?auto=format&fit=crop&w=900&q=85" },
  { id: "demo-2", title: "给自己留一小时，什么也不做", creator: "慢慢生活研究所", platform: "bilibili", duration: "18:42", tags: ["放松", "生活"], image: "https://images.unsplash.com/photo-1445116572660-236099ec97a0?auto=format&fit=crop&w=900&q=85" },
  { id: "demo-3", title: "Soft morning jazz for a quiet start", creator: "Sunday Radio", platform: "youtube", duration: "1:02:31", tags: ["音乐", "待看"], image: "https://images.unsplash.com/photo-1516280440614-37939bbacd81?auto=format&fit=crop&w=900&q=85" },
  { id: "demo-4", title: "一份关于留白的设计笔记", creator: "林间设计事务所", platform: "bilibili", duration: "12:06", tags: ["灵感", "设计"], image: "https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=900&q=85" },
  { id: "demo-5", title: "海边的风声，和一段很长的日落", creator: "Coastline Archive", platform: "youtube", duration: "32:10", tags: ["氛围感", "放松"], image: "https://images.unsplash.com/photo-1500375592092-40eb2168fd21?auto=format&fit=crop&w=900&q=85" },
  { id: "demo-6", title: "把旧相机带去山里的一天", creator: "阿屿的周末", platform: "bilibili", duration: "21:53", tags: ["生活", "待看"], image: "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=900&q=85" },
];

export const demoTags = [...new Set(demoVideos.flatMap((video) => video.tags))];

export function filterDemoVideos(
  videos: DemoVideo[],
  query: string,
  tags: string[],
  platform: Platform | "all",
): DemoVideo[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return videos.filter((video) =>
    (platform === "all" || video.platform === platform) &&
    tags.every((tag) => video.tags.includes(tag)) &&
    [video.title, video.creator, ...video.tags].some((text) =>
      text.toLocaleLowerCase().includes(normalizedQuery),
    ),
  );
}
