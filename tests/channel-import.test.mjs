import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseChannel,
  listImports,
  startImport,
  controlImport,
} from "../lib/channel-import.ts";

test("pasted profile, videos tab and bare IDs are normalized without forwarding URL options", () => {
  const id = "UC_x5XG1OV2P6uZZ5FSM9Ttw";
  for (const input of [
    id,
    "https://youtube.com/channel/" + id + "/videos?si=test",
  ])
    assert.deepEqual(parseChannel(input), { platform: "youtube", channel: id });
  for (const input of [
    "@拾影",
    "https://www.youtube.com/@%E6%8B%BE%E5%BD%B1/videos",
    "m.youtube.com/@拾影/",
  ])
    assert.deepEqual(parseChannel(input), {
      platform: "youtube",
      channel: "@拾影",
    });
  for (const input of [
    "42",
    "https://space.bilibili.com/42/upload/video?tid=0",
    "space.bilibili.com/42/",
  ])
    assert.deepEqual(parseChannel(input), {
      platform: "bilibili",
      channel: "42",
    });
});
test("rejects posts, misleading domains, malformed URLs and credentials before RPC", async () => {
  let calls = 0;
  for (const input of [
    "",
    "0",
    "@",
    "@a/b",
    "https://www.youtube.com/watch?v=abcdefghijk",
    "youtube.com/@a%2Fb",
    "youtube.com/%zz",
    "https://www.youtube.com.evil.example/@hi",
    "https://a@space.bilibili.com/42",
    "https://127.0.0.1/42",
    "https://www.bilibili.com/video/BV17x411w7KC",
    "https://youtube.com/playlist?list=UUabc",
  ]) {
    assert.equal(parseChannel(input), null, input);
    await assert.rejects(startImport({ rpc: () => calls++ }, input));
  }
  assert.equal(calls, 0);
});
test("channel jobs default to follow only, with public import requiring explicit opt-in", async () => {
  const id = "a0a53dc7-e9d0-4713-bb90-4d4d05a0051d";
  const calls = [];
  const job = {
    id,
    platform: "bilibili",
    channel: "42",
    name: null,
    status: "queued",
    total: null,
    added: 0,
    skipped: 0,
    error: null,
    updated_at: "2026-12-18T01:02:03Z",
  };
  const client = {
    rpc: async (name, params) => {
      calls.push([name, params]);
      return { data: name === "list_channel_imports" ? [job] : id };
    },
  };
  assert.equal(
    await startImport(client, "https://space.bilibili.com/42?from=home"),
    id,
  );
  assert.equal(await startImport(client, "42", false), id);
  await assert.rejects(startImport(client, "42", "false"));
  assert.deepEqual(await listImports(client), [job]);
  await controlImport(client, id, "cancel");
  assert.deepEqual(calls, [
    [
      "start_channel_import",
      { p_platform: "bilibili", p_channel: "42", p_watch_only: true },
    ],
    [
      "start_channel_import",
      { p_platform: "bilibili", p_channel: "42", p_watch_only: false },
    ],
    ["list_channel_imports", undefined],
    ["control_channel_import", { p_id: id, p_action: "cancel" }],
  ]);
  await assert.rejects(
    listImports({ rpc: () => ({ data: [{ ...job, status: "unexpected" }] }) }),
  );
});
