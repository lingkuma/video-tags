import assert from "node:assert/strict";
import test from "node:test";
import { handleUpload } from "../supabase/functions/upload-video/handler.ts";
import {
  serviceRpc,
  UploadError,
} from "../supabase/functions/_shared/external-upload.ts";

const key = "vt_" + "1".repeat(64);
const url = "https://youtu.be/0123456789a?feature=shared";
const endpoint = "https://example.org/functions/v1/upload-video";
function post(data, auth = "Bearer " + key, type = "application/json") {
  return new Request(endpoint, {
    method: "POST",
    headers: { authorization: auth, "content-type": type },
    body: typeof data === "string" ? data : JSON.stringify(data),
  });
}

test("Rejects malformed or overlarge uploads before any database or provider call", async (t) => {
  const rpc = t.mock.fn();
  const provider = t.mock.fn();
  const cases = [
    [new Request(endpoint), 405],
    [new Request(endpoint, { method: "OPTIONS" }), 204],
    [post({ url }, ""), 401],
    [post({ url }, "Bearer " + key + "x"), 401],
    [post({ url }, key), 401],
    [post({ url }, undefined, "text/plain"), 415],
    [post("null"), 400],
    [post("{"), 400],
    [post(" ".repeat(16500) + JSON.stringify({ url })), 400],
    [post({ url, visibility: "friends" }), 400],
    [post({ url, user_id: "other-account" }), 400],
    [post({ url, tags: ["surprise"] }), 400],
    [post({ url: "https://space.bilibili.com/123/" }), 422],
    [post({ url: url + " https://youtu.be/0123456789b" }), 422],
  ];
  for (const [request, status] of cases) {
    const result = await handleUpload(request, rpc, provider);
    assert.equal(result.status, status);
    assert.equal(result.headers.get("cache-control"), "no-store");
  }
  assert.equal(rpc.mock.callCount(), 0);
  assert.equal(provider.mock.callCount(), 0);
});

test("Identity is verified and rate limited before any short-link or metadata request", async (t) => {
  const provider = t.mock.fn();
  for (const [code, status] of [
    ["invalid_api_key", 401],
    ["rate_limited", 429],
    ["unavailable", 503],
  ]) {
    const result = await handleUpload(
      post({ url: "https://b23.tv/abcdefg" }),
      async (name) => {
        assert.equal(name, "begin_external_upload");
        throw new UploadError(code);
      },
      provider,
    );
    assert.equal(result.status, status);
    if (status === 429) assert.equal(result.headers.get("retry-after"), "60");
    assert.deepEqual(await result.json(), { ok: false, error: code });
  }
  assert.equal(provider.mock.callCount(), 0);
});

test("Single-link submissions use the key, default public, private opt-in and a minimal duplicate receipt", async () => {
  for (const visibility of ["public", "private"]) {
    const created = visibility === "private";
    const workId = "youtube-0123456789a";
    const calls = [];
    const rpc = async (name, args) => {
      calls.push([name, args]);
      if (name === "begin_external_upload")
        return { ticket: "one-use", visibility };
      return { workId, visibility, created, privateFields: "do not copy" };
    };
    const result = await handleUpload(
      post(created ? { url, visibility } : { url: "分享 " + url }),
      rpc,
      async () => Response.json({ title: "A video", author_name: "A creator" }),
    );
    assert.equal(result.status, created ? 201 : 200);
    assert.deepEqual(await result.json(), {
      ok: true,
      created,
      workId,
      visibility,
    });
    assert.deepEqual(calls, [
      [
        "begin_external_upload",
        { p_api_key: key, p_telegram_id: null, p_visibility: visibility },
      ],
      [
        "finish_external_upload",
        {
          p_ticket: "one-use",
          p_video: {
            platform: "youtube",
            externalId: "0123456789a",
            title: "A video",
            channelTitle: "A creator",
          },
        },
      ],
    ]);
  }
});

test("Provider failures and unrecognized database diagnostics never expose credentials", async (t) => {
  const rpc = serviceRpc("https://example.org", "server-key");
  t.mock.method(globalThis, "fetch", async (target, options) => {
    assert.equal(
      target.href,
      "https://example.org/rest/v1/rpc/begin_external_upload",
    );
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer server-key");
    return Response.json({ message: "SQL error with " + key }, { status: 500 });
  });
  const r = await handleUpload(post({ url }), rpc);
  assert.deepEqual(await r.json(), { ok: false, error: "unavailable" });
  assert.equal(r.status, 503);
});

test("Removed works, full libraries and revoked in-flight writes are never reported as success", async () => {
  for (const [code, status] of [
    ["removed", 410],
    ["invalid_ticket", 409],
    ["library_full", 409],
  ]) {
    const response = await handleUpload(
      post({ url }),
      async (name) => {
        if (name === "begin_external_upload")
          return { ticket: "one", visibility: "public" };
        throw new UploadError(code);
      },
      async () => new Response(null, { status: 404 }),
    );
    assert.equal(response.status, status);
    assert.equal((await response.json()).error, code);
  }
});
