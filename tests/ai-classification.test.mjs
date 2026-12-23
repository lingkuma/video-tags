import test from "node:test";
import assert from "node:assert/strict";
import { runClassifier } from "../supabase/functions/classify-video/worker.ts";

const ticket = crypto.randomUUID();
function request(headers = { "x-ai-ticket": ticket }) {
  return new Request("https://example.test/", {
    method: "POST",
    headers,
    body: JSON.stringify({ title: "untrusted", video_id: "ignored" }),
  });
}
function job(title) {
  return { video_id: crypto.randomUUID(), lease: crypto.randomUUID(), title };
}
function completion(content) {
  return Response.json({
    choices: [{ message: { content }, finish_reason: "stop" }],
  });
}

test("only a database ticket and a configured worker can submit titles", async () => {
  const unexpected = () => assert.fail("unexpected request");
  assert.equal(
    (await runClassifier(request({}), unexpected, "test", unexpected)).status,
    401,
  );
  assert.equal(
    (await runClassifier(request(), unexpected, undefined, unexpected)).status,
    503,
  );
  assert.equal(
    (await runClassifier(request(), async () => null, "test", unexpected))
      .status,
    403,
  );
  const idle = await runClassifier(
    request(),
    async () => [],
    "test",
    unexpected,
  );
  assert.deepEqual(await idle.json(), { status: "idle" });
});

test("only the leased title is sent, with categories and normalized detail tags written separately", async () => {
  const work = job('ASMR 耳かき "Whisper" 自我催眠');
  const calls = [];
  const rpc = async (name, args) => {
    calls.push([name, args]);
    return name === "take_ai_ticket" ? [work] : true;
  };
  const response = await runClassifier(
    request(),
    rpc,
    "test",
    async (url, init) => {
      assert.equal(url, "https://c-z0-api-01.hash070.com/v1/chat/completions");
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, "Bearer test");
      const body = JSON.parse(init.body);
      assert.equal(body.model, "deepseek/deepseek-v4.1-flash-1214");
      assert.deepEqual(JSON.parse(body.messages[1].content), {
        title: work.title,
      });
      assert.ok(
        !init.body.includes(work.video_id) && !init.body.includes(work.lease),
      );
      return completion(
        '```json\n{"categories":["ＡＳＭＲ","催眠"],"ai_tags":["耳かき"," 采耳 ","Whisper","轻语","ASMR","Triggers"]}\n```',
      );
    },
  );
  assert.equal((await response.json()).processed, 1);
  assert.deepEqual(calls, [
    ["take_ai_ticket", { p_ticket: ticket }],
    [
      "finish_ai_classification",
      {
        p_video_id: work.video_id,
        p_lease: work.lease,
        p_categories: ["ASMR", "催眠"],
        p_ai_tags: ["采耳", "轻语", "触发音"],
        p_error: null,
      },
    ],
  ]);
});

test("invalid responses and throttling affect only their leases and never persist raw errors", async () => {
  const rows = [
    job("malformed"),
    job("unexpected category"),
    job("too many"),
    job("rate limited"),
    job("stale"),
    job("write failed"),
    job("unknown"),
  ];
  const writes = new Map();
  const rpc = async (name, args) => {
    if (name === "take_ai_ticket") return rows;
    writes.set(args.p_video_id, args);
    if (args.p_video_id === rows[5].video_id) throw Error("uncertain");
    return args.p_video_id !== rows[4].video_id;
  };
  const response = await runClassifier(
    request(),
    rpc,
    "test",
    async (_, init) => {
      switch (JSON.parse(JSON.parse(init.body).messages[1].content).title) {
        case "malformed":
          return completion("not json");
        case "unexpected category":
          return completion('{"categories":["采耳"],"ai_tags":[]}');
        case "too many":
          return completion(
            '{"categories":["科普","教育","科技"],"ai_tags":[]}',
          );
        case "rate limited":
          return new Response("sensitive", { status: 429 });
        default:
          return completion('{"categories":["其他"],"ai_tags":[]}');
      }
    },
  );
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {
    processed: 1,
    failed: 4,
    stale: 1,
    write_error: 1,
  });
  assert.equal(writes.size, rows.length);
  for (const row of rows.slice(0, 4)) {
    const args = writes.get(row.video_id);
    assert.equal(args.p_lease, row.lease);
    assert.equal(
      args.p_error,
      row.title === "rate limited" ? "provider_429" : "invalid_response",
    );
    assert.deepEqual(args.p_categories, []);
    assert.deepEqual(args.p_ai_tags, []);
  }
  assert.deepEqual(writes.get(rows[6].video_id).p_categories, ["其他"]);
});
