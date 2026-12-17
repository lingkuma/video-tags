import { z } from "zod";

export const bvid = z.string().regex(/^BV[0-9a-zA-Z]{10}$/);
export const bilibiliImage = z
  .string()
  .max(200)
  .regex(
    /^https:\/\/i[0-9]\.hdslb\.com\/bfs\/(?:[\w-]+\/)*[\w-]+\.(?:jpe?g|png|webp|avif)$/,
  );
const label = z.string().trim().min(1).max(120);
export const metadata = z.object({
  title: label,
  creator: label,
  image: bilibiliImage,
});
export type Metadata = z.infer<typeof metadata>;
