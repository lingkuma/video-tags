import { z } from "zod";
import {
  encodeCursor,
  fail,
  json,
  label,
  parseCursor,
  youtubeChannel,
  youtubeId,
  type ChannelPage,
  type ReadSource,
  type Video,
} from "./source-utils.ts";

// Public uploads playlists include regular videos, Shorts and archived streams.
// Parse only the list itself, never recommendations, tracking data or page JS.
const token = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[a-zA-Z0-9_%+./=-]+$/);
const version = z.string().regex(/^[\d.]{3,48}$/);
const continuation = z.object({
  channel: z.string(),
  id: youtubeChannel,
  name: label,
  version,
  page: token.nullable(),
  offset: z.number().int().min(0).max(199),
  total: z.number().int().nonnegative().nullable(),
});

function at(raw: unknown, ...keys: (string | number)[]): unknown {
  let val = raw;
  for (const key of keys) {
    if (typeof val !== "object" || val === null) return;
    val = (val as Record<string, unknown>)[key];
  }
  return val;
}

function text(raw: unknown) {
  return (
    at(raw, "content") ?? at(raw, "simpleText") ?? at(raw, "runs", 0, "text")
  );
}

function initialData(html: string) {
  const raw = html.match(
    /var ytInitialData\s*=\s*([\s\S]+?);\s*<\/script>/,
  )?.[1];
  if (!raw) fail("invalid_response");
  return json(raw);
}

async function resolveHandle(read: ReadSource, channel: string) {
  if (youtubeChannel.safeParse(channel).success) return channel;
  const init = initialData(
    await read(
      new URL(
        "https://www.youtube.com/@" +
          encodeURIComponent(channel.slice(1)) +
          "/videos",
      ),
    ),
  );
  const metadata = at(init, "metadata", "channelMetadataRenderer");
  if (!metadata && at(init, "alerts", 0)) fail("not_found");
  return youtubeChannel.parse(at(metadata, "externalId"));
}

function fromVideo(
  row: unknown,
  channelId: string,
  name: string,
): Video | null {
  const lockup = at(row, "lockupViewModel");
  const legacy = at(row, "playlistVideoRenderer");
  const meta = at(lockup, "metadata", "lockupMetadataViewModel");
  const owner =
    at(
      meta,
      "image",
      "decoratedAvatarViewModel",
      "rendererContext",
      "commandContext",
      "onTap",
      "innertubeCommand",
      "browseEndpoint",
      "browseId",
    ) ??
    at(
      legacy,
      "shortBylineText",
      "runs",
      0,
      "navigationEndpoint",
      "browseEndpoint",
      "browseId",
    );
  if ((owner && owner !== channelId) || at(legacy, "isPlayable") === false)
    return null;
  if (lockup && at(lockup, "contentType") !== "LOCKUP_CONTENT_TYPE_VIDEO")
    return null;
  const id = youtubeId.safeParse(
    at(lockup, "contentId") ?? at(legacy, "videoId"),
  );
  const title = label.safeParse(text(at(meta, "title") ?? at(legacy, "title")));
  if (!id.success || !title.success) return null;
  return {
    id: id.data,
    title: title.data,
    creator: name,
    image: "",
    publishedAt: null,
  };
}

function readTotal(data: unknown) {
  const raw = text(
    at(
      data,
      "sidebar",
      "playlistSidebarRenderer",
      "items",
      0,
      "playlistSidebarPrimaryInfoRenderer",
      "stats",
      0,
    ),
  );
  if (typeof raw !== "string" || !/^[0-9,.\s]+$/.test(raw)) return null;
  const number = Number(raw.replace(/[,\s.]/g, ""));
  return Number.isSafeInteger(number) ? number : null;
}

export async function fetchPublicUploads(
  read: ReadSource,
  channel: string,
  cursor: string | null,
): Promise<ChannelPage> {
  const resume =
    cursor === null ? null : parseCursor(cursor.slice(4), continuation);
  if (resume && resume.channel !== channel && resume.id !== channel)
    fail("invalid_cursor");
  const id = resume?.id ?? (await resolveHandle(read, channel));
  let raw: unknown;
  let clientVersion: string | undefined = resume?.version;
  let total = resume?.total ?? null;
  let name = resume?.name;
  if (resume?.page) {
    const response = json(
      await read(
        new URL("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false"),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            context: { client: { clientName: "WEB", clientVersion } },
            continuation: resume.page,
          }),
        },
      ),
    );
    const actions = z
      .array(z.unknown())
      .parse(
        at(response, "onResponseReceivedActions") ??
          at(response, "onResponseReceivedEndpoints"),
      );
    raw = actions
      .map((action) =>
        at(action, "appendContinuationItemsAction", "continuationItems"),
      )
      .find(Array.isArray);
  } else {
    const url = new URL("https://www.youtube.com/playlist");
    url.searchParams.set("list", "UU" + id.slice(2));
    const html = await read(url);
    const init = initialData(html);
    const title = at(
      init,
      "sidebar",
      "playlistSidebarRenderer",
      "items",
      1,
      "playlistSidebarSecondaryInfoRenderer",
      "videoOwner",
      "videoOwnerRenderer",
      "title",
    );
    const owner = at(
      title,
      "runs",
      0,
      "navigationEndpoint",
      "browseEndpoint",
      "browseId",
    );
    if (owner && owner !== id) fail("invalid_response");
    if (!title && at(init, "alerts", 0)) fail("not_found");
    name = label.parse(text(title));
    total = readTotal(init);
    clientVersion = html.match(
      /"INNERTUBE_CLIENT_VERSION"\s*:\s*"([\d.]+)"/,
    )?.[1];
    const sections = at(
      init,
      "contents",
      "twoColumnBrowseResultsRenderer",
      "tabs",
      0,
      "tabRenderer",
      "content",
      "sectionListRenderer",
      "contents",
      0,
      "itemSectionRenderer",
      "contents",
    );
    raw = at(sections, 0, "playlistVideoListRenderer", "contents") ?? sections;
  }
  if (!name) fail("invalid_response");
  const rows = z.array(z.unknown()).max(201).parse(raw);
  const tail = rows.at(-1);
  const more =
    at(tail, "continuationItemViewModel") ??
    at(tail, "continuationItemRenderer");
  const nextPage = more
    ? token.parse(
        at(
          more,
          "continuationCommand",
          "innertubeCommand",
          "continuationCommand",
          "token",
        ) ?? at(more, "continuationEndpoint", "continuationCommand", "token"),
      )
    : null;
  if (more) rows.pop();
  if ((!rows.length && total !== 0) || (nextPage && nextPage === resume?.page))
    fail("invalid_response");
  if (!nextPage && !resume?.page) {
    if (total !== null && rows.length < total) fail("incomplete");
    total ??= rows.length;
  }
  const offset = resume?.offset ?? 0;
  if (offset > rows.length) fail("incomplete");
  const batch = rows.slice(offset, offset + 50);
  const items: Video[] = [];
  for (const row of batch) {
    const video = fromVideo(row, id, name);
    if (video) items.push(video);
  }
  if (
    batch.length &&
    batch.every(
      (row) => !at(row, "lockupViewModel") && !at(row, "playlistVideoRenderer"),
    )
  )
    fail("invalid_response");

  // Web pages can contain 100 rows. Persist only an opaque page token and
  // position, never unverified video data; re-read the page on the next tick.
  const samePage = offset + batch.length < rows.length;
  let next: string | null = null;
  if (samePage || nextPage) {
    const state = continuation.parse({
      channel,
      id,
      name,
      total,
      version: clientVersion,
      page: samePage ? (resume?.page ?? null) : nextPage,
      offset: samePage ? offset + batch.length : 0,
    });
    next = "web:" + encodeCursor(state);
    if (next.length >= 8192 || next === cursor) fail("invalid_response");
  }
  return {
    channelId: id,
    name,
    total,
    items,
    skipped: batch.length - items.length,
    next,
  };
}
