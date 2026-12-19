import assert from "node:assert/strict";
import test from "node:test";
import { fetchChannelPage } from "../supabase/functions/channel-import/sources.ts";

const channelId = "UC_x5XG1OV2P6uZZ5FSM9Ttw";
const yt = { platform: "youtube", channel: "@Demo", cursor: null };
const bili = { platform: "bilibili", channel: "42", cursor: null };
const vid = (n) => String(n).padStart(11, "0");
const owner = "示例";
const publishedAt = "2026-12-01T10:10:00Z";

function mock(...pages) {
  const calls = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      const page = pages.shift();
      if (page instanceof Error) throw page;
      if (page instanceof Response) return page;
      return typeof page === "string"
        ? new Response(page)
        : Response.json(page);
    },
  };
}

test("Data API loads public videos only, in uploads order, with one videos request per page", async () => {
  const channel = {
    id: channelId,
    snippet: { title: owner },
    contentDetails: {
      relatedPlaylists: { uploads: "UU" + channelId.slice(2) },
    },
  };
  const makeEntry = (n) => ({ contentDetails: { videoId: vid(n) } });
  const video = (n, privacyStatus = "public") => ({
    id: vid(n),
    snippet: { title: "Demo " + n, channelId, publishedAt },
    status: { privacyStatus },
  });
  const pageInfo = { totalResults: 5 };
  const loader = mock(
    { items: [channel] },
    { items: [3, 2, 1, 0].map(makeEntry), nextPageToken: "more", pageInfo },
    {
      items: [
        video(1),
        video(2, "private"),
        video(3),
        video(4),
        video(0, "unlisted"),
      ],
    },
    { items: [makeEntry(4)], pageInfo },
    { items: [video(4)] },
  );
  const opts = { youtubeKey: "sandbox-key", fetch: loader.fetch };
  const first = await fetchChannelPage(yt, opts);
  assert.equal(first.total, 5);
  assert.equal(first.name, owner);
  assert.equal(first.channelId, channelId);
  assert.deepEqual(
    first.items.map((v) => v.id),
    [vid(3), vid(1)],
  );
  assert.equal(first.items[0].publishedAt, publishedAt);
  assert.equal(first.skipped, 2);
  assert.ok(first.next && !first.next.includes(opts.youtubeKey));
  const last = await fetchChannelPage({ ...yt, cursor: first.next }, opts);
  assert.equal(last.next, null);
  assert.deepEqual(
    last.items.map((v) => v.id),
    [vid(4)],
  );
  assert.deepEqual(
    loader.calls.map(({ url }) => url.pathname.split("/").at(-1)),
    ["channels", "playlistItems", "videos", "playlistItems", "videos"],
  );
  assert.equal(loader.calls[0].url.searchParams.get("forHandle"), "@Demo");
  assert.equal(
    loader.calls[2].url.searchParams.get("id"),
    [3, 2, 1, 0].map(vid).join(","),
  );
  assert.equal(loader.calls[3].url.searchParams.get("pageToken"), "more");
  for (const { url, init } of loader.calls) {
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(url.href.includes(opts.youtubeKey), false);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.ok(init.signal);
    assert.equal(init.headers["X-Goog-Api-Key"], opts.youtubeKey);
  }
});

const since = "2023-11-14T22:13:20.000000+00:00";
const poll = { ...yt, channel: channelId, kind: "poll", name: owner, since };
const datedPage = (...dates) => ({
  items: dates.map((videoPublishedAt, n) => ({
    contentDetails: { videoId: vid(n), videoPublishedAt },
  })),
  pageInfo: { totalResults: 6141 },
  nextPageToken: "more",
});
const detail = (n, date) => ({
  id: vid(n),
  snippet: { title: "Video " + n, channelId, publishedAt: date },
  status: { privacyStatus: "public" },
});
const key = { youtubeKey: "sandbox-key" };

test("watch resolves the channel without requesting its uploads", async () => {
  const api = mock({
    items: [
      {
        id: channelId,
        snippet: { title: owner },
        contentDetails: {
          relatedPlaylists: { uploads: "UU" + channelId.slice(2) },
        },
      },
    ],
  });
  const page = await fetchChannelPage(
    { ...yt, kind: "watch" },
    { ...key, ...api },
  );
  assert.deepEqual(page, {
    channelId,
    name: owner,
    total: null,
    items: [],
    next: null,
    skipped: 0,
  });
  assert.deepEqual(
    api.calls.map(({ url }) => url.pathname.split("/").at(-1)),
    ["channels"],
  );
});

test("a quiet poll only reads one uploads index and never requests details or history", async () => {
  const api = mock(datedPage(since, "2020-01-01T00:00:00Z"));
  const page = await fetchChannelPage(poll, { ...key, ...api });
  assert.equal(page.next, null);
  assert.deepEqual(page.items, []);
  assert.equal(api.calls.length, 1);
  const { url } = api.calls[0];
  assert.ok(url.pathname.endsWith("/playlistItems"));
  assert.equal(url.searchParams.get("playlistId"), "UU" + channelId.slice(2));
  assert.equal(url.searchParams.get("part"), "contentDetails");
});

test("poll checks just candidate IDs, including after a reordered old row, and requires confirmed dates", async () => {
  const date = "2023-11-14T22:13:21Z";
  const api = mock(datedPage(since, date, undefined, date, date, date), {
    items: [
      detail(1, date),
      detail(2, undefined),
      detail(3, "2099-12-01T00:00:00Z"),
      detail(4, "2023-11-14T22:13:20Z"),
      { ...detail(5, date), status: { privacyStatus: "private" } },
    ],
  });
  const page = await fetchChannelPage(poll, { ...key, ...api });
  assert.equal(page.next, null);
  assert.deepEqual(
    page.items.map((v) => v.id),
    [vid(1)],
  );
  assert.equal(api.calls.length, 2);
  assert.equal(
    api.calls[1].url.searchParams.get("id"),
    [1, 2, 3, 4, 5].map(vid).join(","),
  );
});

test("a burst of new uploads can continue, but an undated page cannot trigger an archive scan", async () => {
  const date = "2023-11-14T22:13:21Z";
  const api = mock(
    datedPage(date),
    { items: [detail(0, date)] },
    { ...datedPage(undefined), nextPageToken: "older" },
    { items: [detail(0, undefined)] },
  );
  const options = { ...key, ...api };
  const first = await fetchChannelPage(poll, options);
  assert.ok(first.next);
  const second = await fetchChannelPage(
    { ...poll, cursor: first.next },
    options,
  );
  assert.equal(api.calls[2].url.searchParams.get("pageToken"), "more");
  assert.equal(second.next, null);
  assert.deepEqual(second.items, []);
});

test("poll cannot fall back to an import without a time boundary or the dated YouTube API", async () => {
  const api = mock();
  await assert.rejects(
    fetchChannelPage({ ...poll, since: undefined }, { ...api, ...key }),
    { code: "invalid_channel" },
  );
  await assert.rejects(fetchChannelPage(poll, api), { code: "youtube_key" });
  assert.equal(api.calls.length, 0);
});

const playlistId = "PL12-3456789_abcd";
const listSource = {
  platform: "youtube",
  kind: "playlist",
  channel: playlistId,
  cursor: null,
};
const listInfo = (privacyStatus = "public") => ({
  items: [
    {
      id: playlistId,
      snippet: { title: "音乐精选" },
      status: { privacyStatus },
    },
  ],
});
const listPage = (ids, totalResults = ids.length, nextPageToken) => ({
  items: ids.map((n) => ({ contentDetails: { videoId: vid(n) } })),
  pageInfo: { totalResults },
  nextPageToken,
});

test("public playlists keep each video's channel, title and list order across pages", async () => {
  const video = (n, privacyStatus = "public") => ({
    id: vid(n),
    snippet: {
      title: "歌曲 " + n,
      channelTitle: "歌手 " + n,
      channelId: "UC" + String(n).padStart(22, "0"),
      publishedAt,
    },
    status: { privacyStatus },
  });
  const api = mock(
    listInfo(),
    listPage([3, 2, 3, 4, 5, 6], 7, "next"),
    {
      items: [
        video(2),
        video(6, "unlisted"),
        video(4, "private"),
        video(3),
        video(7),
      ],
    },
    listInfo(),
    listPage([1], 7),
    { items: [video(1)] },
  );
  const options = { ...api, youtubeKey: "sandbox-key" };
  const first = await fetchChannelPage(listSource, options);
  assert.equal(first.name, "音乐精选");
  assert.equal(first.playlistId, playlistId);
  assert.equal(first.total, 7);
  assert.equal(first.skipped, 4);
  assert.deepEqual(
    first.items,
    [3, 2].map((n) => ({
      id: vid(n),
      title: "歌曲 " + n,
      creator: "歌手 " + n,
      channelId: video(n).snippet.channelId,
      image: "",
      publishedAt,
    })),
  );
  assert.ok(first.next && !first.next.includes(options.youtubeKey));
  const last = await fetchChannelPage(
    { ...listSource, cursor: first.next },
    options,
  );
  assert.equal(last.next, null);
  assert.equal(last.items[0].id, vid(1));
  assert.equal(api.calls[0].url.searchParams.get("id"), playlistId);
  assert.equal(api.calls[1].url.searchParams.get("playlistId"), playlistId);
  assert.equal(
    api.calls[2].url.searchParams.get("id"),
    [3, 2, 4, 5, 6].map(vid).join(","),
  );
  assert.equal(api.calls[4].url.searchParams.get("pageToken"), "next");
  assert.ok(
    api.calls.every(
      ({ url, init }) =>
        url.origin === "https://www.googleapis.com" &&
        !url.href.includes(options.youtubeKey) &&
        init.headers["X-Goog-Api-Key"] === options.youtubeKey,
    ),
  );
});

test("playlists reject wrong sources, missing keys and cursors for another list without network calls", async () => {
  const api = mock();
  await assert.rejects(fetchChannelPage(listSource, api), {
    code: "youtube_key",
  });
  const options = { ...api, youtubeKey: "sandbox-key" };
  for (const input of [
    { ...listSource, platform: "bilibili", channel: "12345" },
    {
      ...listSource,
      channel: "https://youtube.com/playlist?list=" + playlistId,
    },
    { ...listSource, channel: "A".repeat(101) },
    {
      ...listSource,
      cursor: JSON.stringify({ playlistId: "PLother", page: "next", seen: 1 }),
    },
  ])
    await assert.rejects(fetchChannelPage(input, options));
  assert.equal(api.calls.length, 0);
});

test("playlists recheck visibility on resume and distinguish an empty list from a partial response", async () => {
  const cursor = JSON.stringify({ playlistId, page: "next", seen: 1 });
  for (const response of [
    listInfo("private"),
    listInfo("unlisted"),
    { items: [] },
    Response.json(
      { error: { errors: [{ reason: "playlistItemsNotAccessible" }] } },
      { status: 403 },
    ),
  ]) {
    const api = mock(response);
    await assert.rejects(
      fetchChannelPage(
        { ...listSource, cursor },
        { ...api, youtubeKey: "sandbox-key" },
      ),
      { code: "not_found" },
    );
    assert.equal(api.calls.length, 1);
  }
  const api = mock(listInfo(), listPage([]), listInfo(), listPage([], 10));
  const options = { ...api, youtubeKey: "sandbox-key" };
  const empty = await fetchChannelPage(listSource, options);
  assert.equal(empty.next, null);
  assert.deepEqual(empty.items, []);
  await assert.rejects(fetchChannelPage(listSource, options), {
    code: "incomplete",
  });
});

function html(data) {
  return (
    "<script>var ytInitialData = " +
    JSON.stringify(data) +
    ';</script><script>{"INNERTUBE_CLIENT_VERSION":"2.20261201.00.00"}</script>'
  );
}
function publicList(rows, total) {
  const group = { itemSectionRenderer: { contents: rows } };
  const content = { sectionListRenderer: { contents: [group] } };
  const title = {
    runs: [
      {
        text: owner,
        navigationEndpoint: { browseEndpoint: { browseId: channelId } },
      },
    ],
  };
  const stats = [{ runs: [{ text: String(total) }] }];
  return html({
    contents: {
      twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content } }] },
    },
    sidebar: {
      playlistSidebarRenderer: {
        items: [
          { playlistSidebarPrimaryInfoRenderer: { stats } },
          {
            playlistSidebarSecondaryInfoRenderer: {
              videoOwner: { videoOwnerRenderer: { title } },
            },
          },
        ],
      },
    },
  });
}
const card = (n) => ({
  lockupViewModel: {
    contentId: vid(n),
    contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
    metadata: { lockupMetadataViewModel: { title: { content: "视频 " + n } } },
  },
});
const token = {
  continuationItemViewModel: {
    continuationCommand: {
      innertubeCommand: { continuationCommand: { token: "page%3D" } },
    },
  },
};
function webMore(continuationItems) {
  return {
    onResponseReceivedActions: [
      { appendContinuationItemsAction: { continuationItems } },
    ],
  };
}
test("public uploads list resolves a handle, splits hundred-row pages, and resumes after a worker restart", async () => {
  const first = publicList(
    [...Array.from({ length: 100 }, (_, i) => card(i)), token],
    102,
  );
  const api = mock(
    html({ metadata: { channelMetadataRenderer: { externalId: channelId } } }),
    first,
    first,
    webMore([card(100), card(101)]),
  );
  const a = await fetchChannelPage(yt, api);
  const b = await fetchChannelPage({ ...yt, cursor: a.next }, api);
  const c = await fetchChannelPage({ ...yt, cursor: b.next }, api);
  assert.deepEqual(
    [a.items.length, b.items.length, c.items.length],
    [50, 50, 2],
  );
  assert.equal(a.name, owner);
  assert.equal(c.total, 102);
  assert.equal(c.next, null);
  assert.equal(a.items[0].publishedAt, null);
  assert.deepEqual(
    [...a.items, ...b.items, ...c.items].map((v) => v.id),
    Array.from({ length: 102 }, (_, i) => vid(i)),
  );
  assert.equal(api.calls[0].url.pathname, "/@Demo/videos");
  assert.equal(
    api.calls[1].url.searchParams.get("list"),
    "UU" + channelId.slice(2),
  );
  assert.equal(JSON.parse(api.calls.at(-1).init.body).continuation, "page%3D");
  assert.ok(api.calls.every((c) => c.url.origin === "https://www.youtube.com"));
  await assert.rejects(
    fetchChannelPage({ ...yt, channel: "@Other", cursor: b.next }, api),
    { code: "invalid_cursor" },
  );
});

test("one-page channels have a known size even without a numeric sidebar count", async () => {
  const result = await fetchChannelPage(
    { ...yt, channel: channelId },
    mock(publicList([card(1)], "1 video")),
  );
  assert.equal(result.total, 1);
  assert.equal(result.next, null);
});

test("truncated or unknown uploads results never masquerade as a complete channel", async () => {
  const source = { ...yt, channel: channelId };
  await assert.rejects(
    fetchChannelPage(source, mock(publicList([card(1)], 120))),
    { code: "incomplete" },
  );
  await assert.rejects(
    fetchChannelPage(source, mock(publicList([{ unhandledRenderer: {} }], 1))),
    { code: "invalid_response" },
  );
  await assert.rejects(
    fetchChannelPage(source, mock("<html>Verification required</html>")),
    { code: "invalid_response" },
  );
  const api = mock(
    publicList([card(0), token], 120),
    webMore([card(1), token]),
  );
  const first = await fetchChannelPage(source, api);
  await assert.rejects(
    fetchChannelPage({ ...source, cursor: first.next }, api),
    { code: "invalid_response" },
  );
});

const biliRow = {
  id: 117755219090033,
  bv_id: "BV17x411w7KC",
  type: 2,
  upper: { name: owner, mid: 42 },
  title: "演示\n视频",
  cover: "http://i2.hdslb.com/bfs/archive/poster.jpg",
  pubtime: 1700000000,
  rights: { pay: 0, ugc_pay: 0 },
};
const biliPage = (media_list, has_more = false, total_count = 4) => ({
  code: 0,
  data: { media_list, has_more, total_count },
});
test("Bilibili watch only resolves the creator and polling stops at the publication boundary", async () => {
  const recent = {
    ...biliRow,
    id: 9,
    bv_id: "BV17x411w7KD",
    pubtime: 1700000001,
  };
  const api = mock(
    biliPage([biliRow], true),
    biliPage([recent, { ...biliRow, pubtime: undefined }, biliRow], true),
  );
  const watch = await fetchChannelPage({ ...bili, kind: "watch" }, api);
  assert.equal(api.calls[0].url.searchParams.get("ps"), "1");
  assert.equal(watch.name, owner);
  assert.equal(watch.next, null);
  assert.deepEqual(watch.items, []);
  const result = await fetchChannelPage({ ...bili, kind: "poll", since }, api);
  assert.equal(api.calls[1].url.searchParams.get("ps"), "20");
  assert.deepEqual(
    result.items.map((v) => v.id),
    [recent.bv_id],
  );
  assert.equal(result.next, null);
});
test("Bilibili paginates by last media ID and excludes other authors, paid items and untrusted covers", async () => {
  const other = { ...biliRow, id: 123, upper: { name: "Other", mid: 7 } };
  const paid = { ...biliRow, id: 456, rights: { ugc_pay: 1 } };
  const last = {
    ...biliRow,
    id: 789,
    bv_id: "BV17x411w7KD",
    cover: "https://example.org/poster.jpg",
  };
  const api = mock(biliPage([biliRow, other, paid], true), biliPage([last]));
  const first = await fetchChannelPage(bili, api);
  assert.equal(first.total, 4);
  assert.equal(first.name, owner);
  assert.equal(first.skipped, 2);
  assert.deepEqual(first.items, [
    {
      id: biliRow.bv_id,
      title: "演示 视频",
      creator: owner,
      image: "https://i2.hdslb.com/bfs/archive/poster.jpg",
      publishedAt: "2023-11-14T22:13:20.000Z",
    },
  ]);
  const second = await fetchChannelPage({ ...bili, cursor: first.next }, api);
  assert.equal(second.items[0].image, "");
  assert.equal(second.next, null);
  assert.equal(api.calls[1].url.searchParams.get("oid"), "456");
  assert.equal(api.calls[1].url.searchParams.get("biz_id"), "42");
  assert.ok(
    api.calls.every(
      (c) =>
        c.url.origin === "https://api.bilibili.com" &&
        c.init.redirect === "error",
    ),
  );
});
test("Bilibili catches unexpectedly truncated lists and stuck anchors", async () => {
  await assert.rejects(fetchChannelPage(bili, mock(biliPage([biliRow]))), {
    code: "incomplete",
  });
  const api = mock(biliPage([biliRow], true), biliPage([biliRow], true));
  const first = await fetchChannelPage(bili, api);
  await assert.rejects(fetchChannelPage({ ...bili, cursor: first.next }, api), {
    code: "invalid_response",
  });
});

test("handles upstream throttling, disabled API access, malformed data and timeouts without retrying requests", async () => {
  const google = (reason) =>
    Response.json({ error: { errors: [{ reason }] } }, { status: 403 });
  for (const [source, response, code] of [
    [bili, { code: -799 }, "rate_limited"],
    [bili, { code: -352 }, "rate_limited"],
    [bili, new Response(null, { status: 412 }), "rate_limited"],
    [bili, new Response(null, { status: 429 }), "rate_limited"],
    [bili, biliPage([], true), "invalid_response"],
    [bili, new DOMException("request", "TimeoutError"), "timeout"],
    [yt, google("quotaExceeded"), "quota_exceeded"],
    [yt, google("keyInvalid"), "youtube_key"],
    [yt, { items: [] }, "not_found"],
    [yt, new Error("network details should not leak"), "upstream_error"],
  ]) {
    const api = mock(response);
    await assert.rejects(
      fetchChannelPage(source, { ...api, youtubeKey: "sandbox-key" }),
      { code, message: code },
    );
    assert.equal(api.calls.length, 1);
  }
});

test("rejects URLs, cross-channel cursors and unbounded data before any request", async () => {
  const api = mock();
  for (const input of [
    { ...yt, channel: "https://youtube.com/@Demo" },
    { ...yt, channel: "@a/b" },
    { ...bili, channel: "00" },
    { ...bili, cursor: JSON.stringify({ mid: "9", pn: 2 }) },
    { ...bili, cursor: "a".repeat(8192) },
  ])
    await assert.rejects(fetchChannelPage(input, api));
  assert.equal(api.calls.length, 0);
});
