import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyFeed,
  hasNewUpdates,
  loadChannelFeed,
  readChannelUpdates,
  setChannelFollow,
  summarizeFeed,
  updateVideo,
} from "../lib/channel-feed.ts";

const first = {
  id: "40e1dce6-bd0f-4c0e-829a-a5c0b174cceb",
  platform: "youtube",
  title: "Crystal",
  external_id: "UC_x5XG1OV2P6uZZ5FSM9Ttw",
  following: true,
  checked_at: "2026-12-18T01:02:03.123456+00:00",
  error: null,
};
const second = {
  id: "4eea5608-ea43-42e1-b194-c795a5d2ca6b",
  platform: "bilibili",
  title: "拾影",
  external_id: "123456",
  following: true,
  checked_at: null,
  error: "unavailable",
};
const update = {
  work_id: "bilibili-BV17x411w7KC",
  channel_id: second.id,
  title: "新作品",
  creator: second.title,
  image: "https://i0.hdslb.com/bfs/archive/test.jpg",
  published_at: "2026-12-18T01:00:00Z",
  unread: true,
  created_at: "2026-12-18T01:02:03Z",
};
const read = {
  work_id: "youtube-a-b_1970ABC",
  channel_id: first.id,
  title: "New upload",
  creator: first.title,
  image: "",
  published_at: "2026-12-18T00:40:00Z",
  unread: false,
  created_at: "2026-12-18T01:02:03Z",
};
const feed = { channels: [first, second], updates: [update, read] };

test("channel updates are scoped by server identity, preserving RPC errors", async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      return { data: name === "channel_feed" ? feed : null };
    },
  };
  assert.deepEqual(await loadChannelFeed(client), feed);
  await setChannelFollow(client, second.id, true);
  await setChannelFollow(client, second.id, false);
  await readChannelUpdates(client, update.work_id);
  await readChannelUpdates(client, null);
  assert.deepEqual(calls, [
    ["channel_feed", undefined],
    ["follow_channel", { p_id: second.id, p_enabled: true }],
    ["follow_channel", { p_id: second.id, p_enabled: false }],
    ["read_channel_updates", { p_work_id: update.work_id }],
    ["read_channel_updates", { p_work_id: null }],
  ]);
  await assert.rejects(
    loadChannelFeed({ rpc: () => ({ error: { code: "42501" } }) }),
    { code: "42501" },
  );
});

test("invalid identifiers and malformed feed responses fail validation", async () => {
  let calls = 0;
  const client = {
    rpc: () => {
      calls++;
      return { data: null };
    },
  };
  await assert.rejects(setChannelFollow(client, "x", true));
  await assert.rejects(setChannelFollow(client, first.id, "true"));
  await assert.rejects(readChannelUpdates(client, undefined));
  await assert.rejects(readChannelUpdates(client, "youtube-unknown"));
  assert.equal(calls, 0);
  for (const malformed of [
    { channels: [{ ...first, checked_at: "invalid" }], updates: [] },
    { channels: [], updates: [{ ...update, unread: "false" }] },
    { channels: [], updates: [{ ...update, work_id: "demo-1" }] },
    { channels: [], updates: [{ ...update, published_at: null }] },
    { channels: [], updates: [{ ...update, image: "https://evil.test/x" }] },
  ]) {
    await assert.rejects(
      loadChannelFeed({ rpc: () => ({ data: malformed }) }),
      { name: "ZodError" },
    );
  }
});

test("reminders use their own playable metadata without reading or writing any library", async () => {
  const calls = [];
  const client = {
    rpc: async (name) => {
      calls.push(name);
      return { data: feed };
    },
  };
  const { updates } = await loadChannelFeed(client);
  const [bilibili, youtube] = updates.map(updateVideo);
  assert.equal(
    bilibili.watchUrl,
    "https://www.bilibili.com/video/BV17x411w7KC",
  );
  assert.equal(bilibili.image, update.image);
  assert.equal(bilibili.title, update.title);
  assert.equal(youtube.creator, first.title);
  assert.equal(youtube.externalId, "a-b_1970ABC");
  assert.equal(youtube.watchUrl, "https://www.youtube.com/watch?v=a-b_1970ABC");
  assert.deepEqual(youtube.tags, []);
  await readChannelUpdates(client, bilibili.id);
  assert.deepEqual(calls, ["channel_feed", "read_channel_updates"]);
});

test("only newly observed unread work IDs trigger a notification, even with an unchanged count", () => {
  assert.equal(hasNewUpdates(emptyFeed, feed), true);
  assert.equal(hasNewUpdates(feed, feed), false);
  assert.equal(hasNewUpdates(feed, { ...feed, updates: [read] }), false);
  assert.equal(hasNewUpdates(emptyFeed, { ...feed, updates: [read] }), false);
  assert.equal(
    hasNewUpdates(feed, {
      ...feed,
      updates: [
        { ...read, work_id: "youtube-0123456789a", unread: true },
        read,
      ],
    }),
    true,
  );
});

test("unread channels are listed first and search does not change the unread total", () => {
  const result = summarizeFeed(feed, "ｃＲＹｓ");
  assert.deepEqual(result.followed, [second, first]);
  assert.deepEqual(result.matches, [first]);
  assert.equal(result.counts.get(second.id), 1);
  assert.equal(result.counts.has(first.id), false);
  assert.equal(result.unread, 1);
  assert.deepEqual(summarizeFeed(feed, "123456").matches, [second]);
  assert.deepEqual(summarizeFeed(feed, "拾").matches, [second]);
  assert.deepEqual(summarizeFeed(emptyFeed, "").followed, []);
  assert.deepEqual(feed.channels, [first, second]);
});
