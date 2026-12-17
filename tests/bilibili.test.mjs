import assert from "node:assert/strict";
import test from "node:test";
import { bilibiliImage, fetchBilibiliMetadata } from "../lib/bilibili.ts";
import { handleRequest } from "../supabase/functions/bilibili/handler.ts";

const project = "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_URL = project;
const endpoint = project + "/functions/v1/bilibili?bvid=";
const id = "BV17x411w7KC";
const image = "https://i2.hdslb.com/bfs/archive/abcd.jpg";
const result = { title: "视频", creator: "作者", image };
const upstream = {
  code: 0,
  data: {
    bvid: id,
    title: " 视频 ",
    owner: { name: " 作者 " },
    pic: image.replace("https:", "http:"),
  },
};

test("restricts the browser and edge requests to a single, valid BV identifier", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Response.json(upstream),
  );
  for (const invalid of [
    "",
    "BVshort",
    "BV123456789?",
    id + "&url=foo",
    id + "&bvid=" + id,
  ]) {
    await assert.rejects(fetchBilibiliMetadata(invalid));
    assert.equal(
      (await handleRequest(new Request(endpoint + invalid))).status,
      400,
    );
  }
  assert.equal(
    (await handleRequest(new Request(endpoint + id, { method: "POST" })))
      .status,
    405,
  );
  assert.equal(fetch.mock.callCount(), 0);
});

test("edge function uses the official view API, upgrades HTTP artwork, and returns public fields only", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 10000 });
  const fetch = t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(
      String(url),
      "https://api.bilibili.com/x/web-interface/view?bvid=" + id,
    );
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    return Response.json(upstream);
  });
  const request = new Request(endpoint + id, {
    headers: { Origin: "https://video-tags.fugue.pro" },
  });
  const response = await handleRequest(request);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await response.json(), result);
  assert.equal(
    (await handleRequest(new Request(endpoint + "BV1xx411c7mD"))).status,
    429,
  );
  t.mock.timers.tick(86400000 - 1);
  assert.deepEqual(await (await handleRequest(request)).json(), result);
  assert.equal(fetch.mock.callCount(), 1);
  t.mock.timers.tick(1);
  await handleRequest(request);
  assert.equal(fetch.mock.callCount(), 2);
});

test("edge retries one upstream failure and truncates long labels without splitting emoji", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100000000 });
  const otherId = "BV1xx411c7mD";
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Response.json({
      code: 0,
      data: {
        ...upstream.data,
        bvid: otherId,
        title: "山".repeat(119) + "🌊",
        owner: { name: "云".repeat(121) },
      },
    }),
  );
  fetch.mock.mockImplementationOnce(() => new Response("", { status: 503 }));
  const response = await handleRequest(new Request(endpoint + otherId));
  assert.deepEqual(await response.json(), {
    title: "山".repeat(119),
    creator: "云".repeat(120),
    image,
  });
  assert.equal(fetch.mock.callCount(), 2);
});

test("edge rejects mismatched video IDs and upstream errors after the single retry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 200000000 });
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Response.json({ code: -412 }),
  );
  fetch.mock.mockImplementationOnce(() => Response.json(upstream));
  const response = await handleRequest(new Request(endpoint + "BV1ab411a7ab"));
  assert.equal(response.status, 502);
  assert.equal(fetch.mock.callCount(), 2);
});

test("rejects untrusted artwork and validates responses again before caching in the browser", async (t) => {
  for (const invalid of [
    image.replace("https", "http"),
    image.replace("hdslb.com", "hdslb.com.example.org"),
    image.replace("archive", ".."),
    image + "?url=foo",
    image.replace("abcd", "x".repeat(201)),
  ])
    assert.equal(bilibiliImage.safeParse(invalid).success, false);
  const fetch = t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(String(url), endpoint + id);
    assert.equal(options.credentials, "omit");
    return Response.json(result);
  });
  fetch.mock.mockImplementationOnce(() =>
    Response.json({ ...result, image: "https://evil.example/img.jpg" }),
  );
  await assert.rejects(fetchBilibiliMetadata(id), { name: "ZodError" });
  assert.deepEqual(await fetchBilibiliMetadata(id), result);
  assert.deepEqual(await fetchBilibiliMetadata(id), result);
  assert.equal(fetch.mock.callCount(), 2);
});

test("client supports cancellation and aborts after nine seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(
    globalThis,
    "fetch",
    (_, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const otherId = "BV1zw411e7Za";
  const controller = new AbortController();
  const request = fetchBilibiliMetadata(otherId, controller.signal);
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  const stalled = fetchBilibiliMetadata(otherId);
  t.mock.timers.tick(9000);
  await assert.rejects(stalled, { name: "TimeoutError" });
});
