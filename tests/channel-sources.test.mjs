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
  bvid: "BV17x411w7KC",
  author: owner,
  mid: 42,
  title: "演示\n视频",
  pic: "http://i2.hdslb.com/bfs/archive/poster.jpg",
  created: 1700000000,
};
const biliPage = (pn, vlist, count = 3) => ({
  code: 0,
  data: { page: { pn, ps: 2, count }, list: { vlist } },
});
test("Bilibili accepts matching public uploads, sanitizes covers, and paginates by count", async () => {
  const api = mock(
    biliPage(1, [biliRow, { ...biliRow, mid: 41 }]),
    biliPage(2, [{ ...biliRow, pic: "https://example.org/poster.jpg" }]),
  );
  const first = await fetchChannelPage(bili, api);
  assert.equal(first.channelId, "42");
  assert.equal(first.total, 3);
  assert.equal(first.name, owner);
  assert.equal(first.skipped, 1);
  assert.deepEqual(first.items, [
    {
      id: biliRow.bvid,
      title: "演示 视频",
      creator: owner,
      image: "https://i2.hdslb.com/bfs/archive/poster.jpg",
      publishedAt: "2023-11-14T22:13:20.000Z",
    },
  ]);
  const second = await fetchChannelPage({ ...bili, cursor: first.next }, api);
  assert.equal(second.items[0].image, "");
  assert.equal(second.next, null);
  assert.equal(api.calls[1].url.searchParams.get("pn"), "2");
  assert.ok(
    api.calls.every(
      (c) =>
        c.url.origin === "https://api.bilibili.com" &&
        c.init.redirect === "error",
    ),
  );
});

test("handles upstream throttling, disabled API access, malformed data and timeouts without retrying requests", async () => {
  const google = (reason) =>
    Response.json({ error: { errors: [{ reason }] } }, { status: 403 });
  for (const [source, response, code] of [
    [bili, { code: -799 }, "rate_limited"],
    [bili, { code: -352 }, "rate_limited"],
    [bili, new Response(null, { status: 412 }), "rate_limited"],
    [bili, new Response(null, { status: 429 }), "rate_limited"],
    [bili, biliPage(1, []), "upstream_error"],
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
