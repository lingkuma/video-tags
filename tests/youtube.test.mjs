import assert from "node:assert/strict";
import test from "node:test";
import { fetchYoutubeMetadata, youtubeCover } from "../lib/youtube.ts";

const response = {
  title: "  雨夜  ",
  author_name: "  雨声  ",
  html: "<iframe>",
};
const expected = { title: "雨夜", creator: "雨声" };

test("constructs only official thumbnail URLs and rejects malformed IDs before fetch", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Response.json(response),
  );
  assert.equal(
    youtubeCover("ab-0123_789"),
    "https://i.ytimg.com/vi/ab-0123_789/hqdefault.jpg",
  );
  for (const input of [
    "",
    "short",
    "../abc12345",
    "?0123456789",
    "abcdefghijkl",
    "a".repeat(10) + "\n",
  ]) {
    assert.throws(() => youtubeCover(input));
    await assert.rejects(fetchYoutubeMetadata(input));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("requests public YouTube oEmbed JSON and caches only metadata for 24 hours", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const fetch = t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(
      String(url),
      "https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&format=json",
    );
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    return Response.json(response);
  });
  const id = "dQw4w9WgXcQ";
  const result = await fetchYoutubeMetadata(id);
  assert.deepEqual(result, expected);
  result.title = "edited";
  t.mock.timers.tick(86400000 - 1);
  assert.deepEqual(await fetchYoutubeMetadata(id), expected);
  assert.equal(fetch.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await fetchYoutubeMetadata(id);
  assert.equal(fetch.mock.callCount(), 2);
});

test("limits each field to 120 UTF-16 units without splitting emoji", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    Response.json({
      title: "云".repeat(119) + "🌊",
      author_name: "山".repeat(121),
    }),
  );
  assert.deepEqual(await fetchYoutubeMetadata("abcde123456"), {
    title: "云".repeat(119),
    creator: "山".repeat(120),
  });
});

test("rejects HTTP or schema failures without caching them", async (t) => {
  const attempts = [
    new Response("", { status: 403 }),
    Response.json({ title: " ", author_name: "someone" }),
    Response.json({ title: "title", author_name: 123 }),
    Response.json(response),
  ];
  t.mock.method(globalThis, "fetch", () => attempts.shift());
  const id = "missing0001";
  await assert.rejects(fetchYoutubeMetadata(id), /HTTP 403/);
  await assert.rejects(fetchYoutubeMetadata(id), { name: "ZodError" });
  await assert.rejects(fetchYoutubeMetadata(id), { name: "ZodError" });
  assert.deepEqual(await fetchYoutubeMetadata(id), expected);
});

test("supports cancellation before or during the request and times out a stalled fetch", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    (_, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const id = "abort123456";
  await assert.rejects(fetchYoutubeMetadata(id, AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.equal(fetch.mock.callCount(), 0);
  const controller = new AbortController();
  const request = fetchYoutubeMetadata(id, controller.signal);
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  const stalled = fetchYoutubeMetadata(id);
  t.mock.timers.tick(6000);
  await assert.rejects(stalled, { name: "TimeoutError" });
});
