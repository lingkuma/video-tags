import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { importKind } from "./import-access.ts";
import { updatePlaylist } from "./playlists.ts";
import { privateSnapshot } from "./library-view.ts";
import { librarySchema, type Library } from "./demo-library.ts";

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

const playlistId = /^[A-Za-z0-9_-]{10,100}$/;
export function parsePlaylist(value: string): string | null {
  const raw = value.trim();
  if (!raw || raw.length > 2048 || /[\s\\]/.test(raw)) return null;
  if (playlistId.test(raw))
    return raw.length === 11 || channelId.test(raw) || uid.test(raw)
      ? null
      : raw;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
    if (
      url.username ||
      url.password ||
      url.port ||
      !["https:", "http:"].includes(url.protocol)
    )
      return null;
    const path = url.pathname.replace(/\/+$/, "");
    const valid =
      url.hostname === "youtu.be"
        ? /^\/[\w-]{11}$/.test(path)
        : [
            "youtube.com",
            "www.youtube.com",
            "m.youtube.com",
            "music.youtube.com",
          ].includes(url.hostname) &&
          (["/playlist", "/watch"].includes(path) ||
            /^\/shorts\/[\w-]{11}$/.test(path));
    const ids = url.searchParams.getAll("list");
    return valid && ids.length === 1 && playlistId.test(ids[0]) ? ids[0] : null;
  } catch {
    return null;
  }
}

const count = z.number().int().nonnegative();
const jobSchema = z.object({
  id: z.uuid(),
  kind: importKind.optional(),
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
  watchOnly = true,
) {
  const source = parseChannel(input);
  if (!source) throw new Error("invalid channel");
  const { data, error } = await client.rpc("start_channel_import", {
    p_platform: source.platform,
    p_channel: source.channel,
    p_watch_only: z.boolean().parse(watchOnly),
  });
  if (error) throw error;
  return z.uuid().parse(data);
}

export async function startPlaylistImport(
  client: SupabaseClient,
  input: string,
) {
  const id = parsePlaylist(input);
  if (!id) throw new Error("invalid playlist");
  const { data, error } = await client.rpc("start_playlist_import", {
    p_playlist_id: id,
  });
  if (error) throw error;
  return z.uuid().parse(data);
}

export async function listPlaylistItems(client: SupabaseClient, id: string) {
  const { data, error } = await client.rpc("list_playlist_import_items", {
    p_id: z.uuid().parse(id),
  });
  if (error) throw error;
  return [
    ...new Set(z.array(z.string().regex(/^youtube-[\w-]{11}$/)).parse(data)),
  ];
}

export function importedSnapshot(
  personal: Library,
  view: Library,
  id: string,
  name: string,
  videoIds: string[],
) {
  if (!videoIds.length) return { error: "emptyImport" } as const;
  if (videoIds.length > 500) return { error: "snapshotLimit" } as const;
  const result = updatePlaylist(view, { type: "create", id, name });
  if (result.error) return result;
  const next = privateSnapshot(personal, {
    ...result.library,
    playlists: result.library.playlists?.map((p) =>
      p.id === id.toLowerCase() ? { ...p, videoIds } : p,
    ),
  });
  if (next.videos.length > 500) return { error: "snapshotLimit" } as const;
  const parsed = librarySchema.safeParse(next);
  if (!parsed.success) return { error: "missing" } as const;
  return { library: parsed.data };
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
