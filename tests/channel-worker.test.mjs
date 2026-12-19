import test from "node:test";
import assert from "node:assert/strict";
import { runWorker } from "../supabase/functions/channel-import/worker.ts";

const id = crypto.randomUUID(),
  lease = crypto.randomUUID();
const claim = {
  platform: "bilibili",
  channel: "42",
  cursor: "next",
  id,
  lease,
};
function request(headers = { "x-channel-ticket": crypto.randomUUID() }) {
  return new Request("https://example.test/", { method: "POST", headers });
}
test("worker rejects missing or spent tickets before calling a provider", async () => {
  let calls = 0;
  const rpc = async () => {
    calls++;
    return null;
  };
  assert.equal((await runWorker(request({}), rpc)).status, 401);
  assert.equal(calls, 0);
  assert.equal((await runWorker(request(), rpc)).status, 403);
  assert.equal(calls, 1);
});
test("worker reads and commits exactly one page using its claim", async () => {
  const calls = [];
  const rpc = async (method, args) => {
    calls.push([method, args]);
    return method === "take_channel_ticket" ? claim : true;
  };
  const page = {
    name: "artist",
    items: [],
    channelId: "42",
    total: null,
    skipped: 0,
    next: null,
  };
  const result = await runWorker(request(), rpc, undefined, async (source) => {
    assert.deepEqual(source, {
      platform: "bilibili",
      channel: "42",
      cursor: "next",
    });
    return page;
  });
  assert.equal((await result.json()).status, "processed");
  assert.deepEqual(calls[1], [
    "finish_channel_page",
    { p_id: id, p_lease: lease, p_page: page },
  ]);
  assert.equal(calls.length, 2);
});
test("channel permission claims retain the precise follow mode and only use the database cutoff", async () => {
  const since = "2026-12-18T12:14:00.345231+00:00";
  for (const mode of ["watch", "poll", "import"]) {
    const result = await runWorker(
      request(),
      async (method) =>
        method === "take_channel_ticket"
          ? {
              ...claim,
              kind: "channel",
              cursor: null,
              mode,
              since,
              name: "artist",
            }
          : true,
      undefined,
      async (source) => {
        assert.deepEqual(source, {
          kind: mode,
          platform: "bilibili",
          channel: "42",
          cursor: null,
          ...(mode === "poll" ? { name: "artist", since } : {}),
        });
        return { items: [], next: null };
      },
    );
    assert.deepEqual(await result.json(), { status: "processed" });
  }
});

test("playlist claims keep their source kind and use the same lease for result submission", async () => {
  const source = {
    platform: "youtube",
    channel: "PLabc123456789",
    kind: "playlist",
    cursor: null,
  };
  const page = {
    name: "合集",
    playlistId: source.channel,
    total: 0,
    items: [],
    skipped: 0,
    next: null,
  };
  const calls = [];
  const result = await runWorker(
    request(),
    async (method, args) => {
      if (method === "take_channel_ticket") return { ...source, id, lease };
      calls.push([method, args]);
      return true;
    },
    "sandbox-key",
    async (input, options) => {
      assert.deepEqual(input, source);
      assert.equal(options.youtubeKey, "sandbox-key");
      return page;
    },
  );
  assert.deepEqual(await result.json(), { status: "processed" });
  assert.deepEqual(calls, [
    ["finish_channel_page", { p_id: id, p_lease: lease, p_page: page }],
  ]);
});
test("operator source checks cannot publish, consume other jobs or expose video data", async () => {
  const calls = [];
  const result = await runWorker(
    request(),
    async (name) => {
      calls.push(name);
      return { probe: { platform: "bilibili", channel: "42" } };
    },
    undefined,
    async (source) => {
      assert.equal(source.cursor, null);
      return {
        items: [
          {
            image: "https://i0.hdslb.com/bfs/archive/test.jpg",
            title: "sample",
          },
        ],
        total: 2,
        next: "next",
      };
    },
  );
  assert.deepEqual(await result.json(), {
    status: "available",
    items: 1,
    withCover: 1,
    total: 2,
    more: true,
  });
  assert.deepEqual(calls, ["take_channel_ticket"]);
});
test("worker handles throttling, permanent errors and uncertain commits without publishing twice", async () => {
  for (const [reason, transient] of [
    ["not_found", false],
    ["rate_limited", true],
    ["page_commit", true],
  ]) {
    const calls = [];
    const rpc = async (method, args) => {
      calls.push([method, args]);
      if (method === "finish_channel_page") throw Error("ambiguous response");
      return claim;
    };
    await runWorker(request(), rpc, undefined, async () => {
      if (reason === "page_commit") return {};
      throw Object.assign(Error("provider error"), { code: reason });
    });
    assert.deepEqual(calls.at(-1), [
      "fail_channel_import",
      { p_id: id, p_lease: lease, p_error: reason, p_retryable: transient },
    ]);
    assert.equal(
      calls.filter((c) => c[0] === "finish_channel_page").length,
      reason === "page_commit" ? 1 : 0,
    );
  }
});
