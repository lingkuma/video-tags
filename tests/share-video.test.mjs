import assert from "node:assert/strict";
import test from "node:test";
import {
  extractVideoLinks,
  fetchVideoMetadata,
  resolveVideoLink,
} from "../supabase/functions/_shared/share-video.ts";

const yt = { platform: "youtube", externalId: "ab-0123_789" };
const bv = { platform: "bilibili", externalId: "BV17x411w7KC" };
const ytLink = "https://youtu.be/" + yt.externalId;
const bvLink = "https://www.bilibili.com/video/" + bv.externalId;

test("recognizes YouTube shares, embeds, Bilibili BV and legacy AV links offline", async (t) => {
  const fetcher = t.mock.fn();
  const groups = [
    [
      yt,
      [
        ytLink + "?si=ABC-dEf_123&t=18",
        "youtu.be/ab-0123_789/",
        "http://www.youtube.com/watch?v=ab-0123_789",
        "https://m.youtube.com/watch?list=PL123&t=1m2s&v=ab-0123_789&index=2",
        "music.youtube.com/watch?si=abc&amp;v=ab-0123_789",
        "https://YouTube.com/shorts/ab-0123_789?feature=share",
        "https://www.youtube.com/live/ab-0123_789?si=abc",
        "https://youtube.com/embed/ab-0123_789",
        "https://www.youtube-nocookie.com/embed/ab-0123_789?start=6",
        "https://youtube.com/v/ab-0123_789",
        "https://www.youtube.com/attribution_link?a=abc&u=%2Fwatch%3Fv%3Dab-0123_789%26feature%3Dshare",
      ],
    ],
    [
      bv,
      [
        bvLink + "/?p=2&vd_source=xyz#reply",
        "https://m.bilibili.com/video/bv17x411w7KC?share_source=copy_web",
        "bilibili.com/s/video/BV17x411w7KC",
        "http://www.bilibili.com/video/av170001",
        "https://b23.tv/BV17x411w7KC",
        "https://player.bilibili.com/player.html?bvid=BV17x411w7KC&page=3",
        "https://player.bilibili.com/player.html?aid=170001",
      ],
    ],
    [
      { ...bv, externalId: "BV1Q541167Qg" },
      ["https://bilibili.com/video/AV455017605"],
    ],
    [
      { ...bv, externalId: "BV1mK4y1C7Bz" },
      ["https://bilibili.com/video/av882584971"],
    ],
    [
      { ...bv, externalId: "BV1dJAkb3xhU" },
      ["https://bilibili.com/video/av1000000000000000"],
    ],
  ];
  for (const [expected, links] of groups)
    for (const link of links) {
      assert.deepEqual(await resolveVideoLink(link, fetcher), expected, link);
      const extracted = extractVideoLinks("【标题】" + link + "，看这里！");
      assert.equal(extracted.length, 1, link);
      assert.deepEqual(
        await resolveVideoLink(extracted[0], fetcher),
        expected,
        link,
      );
    }
  assert.equal(fetcher.mock.callCount(), 0);
});

test("extracts multiple share links in order, collapsing duplicate formats and tracking parameters", () => {
  const short = "https://b23.tv/F0aBcDE?share_source=copy_web";
  const copy =
    "🎬" +
    ytLink +
    "。另一个（" +
    short +
    "）\n" +
    "https://youtube.com/watch?v=ab-0123_789&t=3 " +
    "https://b23.tv/F0aBcDE?spm=ignored [收藏](" +
    bvLink +
    ") " +
    "https://bilibili.com/video/av170001";
  assert.deepEqual(extractVideoLinks(copy), [ytLink, short, bvLink]);
  assert.deepEqual(extractVideoLinks("<" + ytLink + ">, " + bvLink + "."), [
    ytLink,
    bvLink,
  ]);
});

test("invalid hosts, ambiguous IDs, channel links and ordinary chat have no network cost", async (t) => {
  const fetcher = t.mock.fn();
  for (const item of [
    null,
    "",
    "hello",
    yt.externalId,
    bv.externalId,
    "av170001",
    "https://youtube.com/@handle",
    "https://www.youtube.com/channel/UCxxxx",
    "https://youtube.com/playlist?list=abc",
    "https://www.youtube.com/watch?list=abc",
    "https://www.youtube.com/watch?v=ab-0123_789&v=12345678901",
    "https://space.bilibili.com/12345",
    "https://live.bilibili.com/12345",
    "https://www.bilibili.com/video/AV0",
    "https://bilibili.com/video/av2251799813685248",
    "https://bilibili.com/video/BVshort",
    bvLink + "A",
    ytLink + "/extra",
    "https://youtu.be/short",
    ytLink + "x",
    "https://b23.tv/abc/more",
    "ftp://youtu.be/ab-0123_789",
    "https://someone:pass@b23.tv/abc123",
    "https://b23.tv:8443/abc123",
    "https://b23.tv.example.org/abc123",
    "https://b23.tv@example.org/abc123",
    "https://youtube.com.example.org/watch?v=ab-0123_789",
    "https://example.org/watch?u=" + ytLink,
    "https://example.org/" + bvLink,
    "https://模仿youtube.com/watch?v=ab-0123_789",
    "https://坏人b23.tv/abc123",
    "https://别人.example.com/片名" + ytLink,
    "https://www.bilibili.com.仿冒域名/video/BV17x411w7KC",
    "https://youtube.com/attribution_link?u=https://example.org/watch?v=ab-0123_789",
    "https://youtube.com/attribution_link?u=https://[",
    "https://b23.tv/%2Fabc123",
    "https://b23.tv/ab\\c123",
    "x".repeat(17000) + " " + ytLink,
  ]) {
    assert.deepEqual(extractVideoLinks(item), [], item);
    assert.equal(await resolveVideoLink(item, fetcher), null, item);
  }
  assert.equal(fetcher.mock.callCount(), 0);
});

test("long mobile shares keep the ID and Chinese text does not turn a lookalike host into a link", async () => {
  const long =
    "https://m.youtube.com/watch?si=" +
    "x".repeat(3500) +
    "&title=视频&v=" +
    yt.externalId;
  assert.deepEqual(extractVideoLinks("看看这个" + long + "。"), [long]);
  assert.deepEqual(await resolveVideoLink(long), yt);
  assert.deepEqual(
    extractVideoLinks(
      "别点https://冒牌youtu.be/ab-0123_789，正确链接是" + bvLink,
    ),
    [bvLink],
  );
  assert.deepEqual(extractVideoLinks(ytLink + "?si=" + "x".repeat(9000)), []);
});

const redirect = (location, status = 302) =>
  new Response(null, { status, headers: { location } });
test("short links only fetch the canonical b23.tv code and parse the final redirect locally", async (t) => {
  const fetcher = t.mock.fn(() =>
    redirect("//m.bilibili.com/video/av170001?spm=abc", 307),
  );
  fetcher.mock.mockImplementationOnce(() => redirect("/i6YghHN/?x=3", 301));
  assert.deepEqual(
    await resolveVideoLink(
      "http://b23.tv/k19Gxh5?share_source=copy_web#abc",
      fetcher,
    ),
    bv,
  );
  assert.deepEqual(
    fetcher.mock.calls.map(({ arguments: [url] }) => String(url)),
    ["https://b23.tv/k19Gxh5", "https://b23.tv/i6YghHN"],
  );
  for (const {
    arguments: [, init],
  } of fetcher.mock.calls) {
    assert.equal(init.redirect, "manual");
    assert.equal(init.credentials, "omit");
    assert.equal(init.signal, fetcher.mock.calls[0].arguments[1].signal);
    assert.ok(init.signal instanceof AbortSignal);
  }
});

test("never follows a redirect off the short-link host, to another platform, or in a loop", async (t) => {
  const link = "https://b23.tv/Dlf6f7A";
  for (const target of [
    "https://example.com/video/BV17x411w7KC",
    "https://user@b23.tv/abcde",
    "https://b23.tv:8080/abcde",
    "https://space.bilibili.com/123",
    "file:///tmp/test",
    "https://b23.tv.example.com/abcde",
    "https://b23.tv/abc/def",
    ytLink,
    link,
  ]) {
    const fetcher = t.mock.fn(() => redirect(target));
    assert.equal(await resolveVideoLink(link, fetcher), null, target);
    assert.equal(fetcher.mock.callCount(), 1, target);
  }
  let hops = 0;
  assert.equal(
    await resolveVideoLink(link, () => redirect("/next" + ++hops)),
    null,
  );
  assert.equal(hops, 3);
  assert.equal(await resolveVideoLink(link, () => redirect(bvLink, 200)), null);
  assert.equal(
    await resolveVideoLink(link, () => new Response(null, { status: 302 })),
    null,
  );
  assert.equal(
    await resolveVideoLink(link, () => {
      throw new Error("timeout");
    }),
    null,
  );
});

test("bounded YouTube metadata uses the official endpoint and a one-day success cache", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10000 });
  const fetcher = t.mock.fn(() =>
    Response.json({
      title: "山".repeat(119) + "🌊",
      author_name: " 海\n浪 ",
      html: "<iframe>",
      thumbnail_url: "https://example.com/untrusted",
    }),
  );
  const expected = { title: "山".repeat(119), channelTitle: "海 浪" };
  const data = await fetchVideoMetadata(yt, fetcher);
  assert.deepEqual(data, expected);
  const [url, init] = fetcher.mock.calls[0].arguments;
  assert.equal(url.origin + url.pathname, "https://www.youtube.com/oembed");
  assert.equal(
    url.searchParams.get("url"),
    "https://www.youtube.com/watch?v=" + yt.externalId,
  );
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.ok(init.signal instanceof AbortSignal);
  data.title = "modified";
  t.mock.timers.tick(86400000 - 1);
  assert.deepEqual(await fetchVideoMetadata(yt, fetcher), expected);
  assert.equal(fetcher.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await fetchVideoMetadata(yt, fetcher);
  assert.equal(fetcher.mock.callCount(), 2);
});

test("Bilibili view metadata checks the BV, retries once and filters image hosts", async (t) => {
  const video = {
    bvid: bv.externalId,
    title: " 标题 ",
    owner: { name: " 作者 " },
    pic: "http://i0.hdslb.com/bfs/archive/ABC.jpg",
    duration: 123,
    pubdate: 1609459200,
  };
  const fetcher = t.mock.fn(() => Response.json({ code: 0, data: video }));
  fetcher.mock.mockImplementationOnce(
    () => new Response(null, { status: 503 }),
  );
  const expected = {
    title: "标题",
    channelTitle: "作者",
    thumbnailUrl: "https://i0.hdslb.com/bfs/archive/ABC.jpg",
    durationSec: 123,
    publishedAt: "2021-01-01T00:00:00.000Z",
  };
  assert.deepEqual(await fetchVideoMetadata(bv, fetcher), expected);
  assert.deepEqual(await fetchVideoMetadata(bv, fetcher), expected);
  assert.equal(fetcher.mock.callCount(), 2);
  assert.equal(
    String(fetcher.mock.calls[0].arguments[0]),
    "https://api.bilibili.com/x/web-interface/view?bvid=" + bv.externalId,
  );
  const other = { ...bv, externalId: "BV1xx411c7mD" };
  assert.deepEqual(await fetchVideoMetadata(other, fetcher), {
    title: "哔哩哔哩 " + other.externalId,
  });
  assert.equal(fetcher.mock.callCount(), 4);
  video.bvid = other.externalId;
  video.pic = "https://i0.hdslb.com.example.org/bfs/archive/ABC.jpg";
  const withoutCover = { ...expected };
  delete withoutCover.thumbnailUrl;
  assert.deepEqual(await fetchVideoMetadata(other, fetcher), withoutCover);
});

test("malformed references never reach providers and temporary failures do not poison the cache", async (t) => {
  const fetcher = t.mock.fn(() =>
    Response.json({ title: "视频", author_name: "作者" }),
  );
  for (const bad of [
    { ...bv, externalId: "BVshort" },
    { ...yt, externalId: "a&b=1" },
    { platform: "other" },
  ])
    await assert.rejects(fetchVideoMetadata(bad, fetcher));
  assert.equal(fetcher.mock.callCount(), 0);
  const video = { ...yt, externalId: "dQw4w9WgXcQ" };
  fetcher.mock.mockImplementationOnce(
    () => new Response(null, { status: 403 }),
  );
  assert.deepEqual(await fetchVideoMetadata(video, fetcher), {
    title: "YouTube " + video.externalId,
  });
  assert.deepEqual(await fetchVideoMetadata(video, fetcher), {
    title: "视频",
    channelTitle: "作者",
  });
  assert.equal(fetcher.mock.callCount(), 2);
});
