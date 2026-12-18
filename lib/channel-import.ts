import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

const uid = /^[1-9][0-9]{0,18}$/;
const channelId = /^UC[\w-]{22}$/;
const handle = /^@[\p{L}\p{M}\p{N}._\-·]{1,64}$/u;
export type ChannelSource = {
  platform: "youtube" | "bilibili";
  channel: string;
};

export function parseChannel(value: string): ChannelSource | null {
  const raw = value.trim();
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw)) return null;
  if (uid.test(raw)) return { platform: "bilibili", channel: raw };
  if (channelId.test(raw) || handle.test(raw))
    return { platform: "youtube", channel: raw };
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
    if (
      url.username ||
      url.password ||
      url.port ||
      !["https:", "http:"].includes(url.protocol)
    )
      return null;
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, "");
    if (url.hostname === "space.bilibili.com") {
      const mid =
        /^\/(\d+)(?:\/(?:video|upload(?:\/video)?|dynamic|lists))?$/.exec(
          path,
        )?.[1];
      return mid && uid.test(mid)
        ? { platform: "bilibili", channel: mid }
        : null;
    }
    if (
      !["youtube.com", "www.youtube.com", "m.youtube.com"].includes(
        url.hostname,
      )
    )
      return null;
    const root = path.replace(
      /\/(?:videos|featured|shorts|streams|playlists|about|community)$/,
      "",
    );
    const key = root.startsWith("/channel/") ? root.slice(9) : root.slice(1);
    if (root.startsWith("/channel/") ? channelId.test(key) : handle.test(key))
      return { platform: "youtube", channel: key };
  } catch {
    return null;
  }
  return null;
}

const count = z.number().int().nonnegative();
const jobSchema = z.object({
  id: z.uuid(),
  platform: z.enum(["youtube", "bilibili"]),
  channel: z.string().max(120),
  channel_id: z.uuid().nullish(),
  watch_only: z.boolean().optional(),
  retry_at: z.iso.datetime({ offset: true }).nullish(),
  name: z.string().nullable(),
  status: z.enum([
    "queued",
    "running",
    "retry",
    "failed",
    "completed",
    "cancelled",
  ]),
  total: count.nullable(),
  added: count,
  skipped: count,
  error: z.string().nullable(),
  updated_at: z.string(),
});
export type ChannelJob = z.infer<typeof jobSchema>;
export function isPending(job: ChannelJob) {
  return ["queued", "retry", "running"].includes(job.status);
}

export async function listImports(client: SupabaseClient) {
  const { data, error } = await client.rpc("list_channel_imports");
  if (error) throw error;
  return z.array(jobSchema).parse(data);
}

export async function startImport(
  client: SupabaseClient,
  input: string,
  watchOnly = false,
) {
  const source = parseChannel(input);
  if (!source) throw new Error("invalid channel");
  const { data, error } = await client.rpc("start_channel_import", {
    p_platform: source.platform,
    p_channel: source.channel,
    p_watch_only: watchOnly,
  });
  if (error) throw error;
  return z.uuid().parse(data);
}

export async function controlImport(
  client: SupabaseClient,
  id: string,
  action: "cancel" | "retry",
) {
  const { error } = await client.rpc("control_channel_import", {
    p_id: z.uuid().parse(id),
    p_action: z.enum(["cancel", "retry"]).parse(action),
  });
  if (error) throw error;
}
