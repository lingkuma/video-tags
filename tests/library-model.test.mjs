import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  authorKey,
  filterDemoVideos,
  initialLibrary,
  librarySchema,
  parseVideoUrl,
  removeVideo,
} from "../lib/demo-library.ts";

const playlist = {
  id: randomUUID(),
  name: "Watch Later",
  videoIds: ["demo-3", "demo-2", "demo-1"],
};
const note = { creator: "慢慢生活研究所", description: "雨声与音乐" };

test("legacy libraries retain their shape and accept empty YouTube covers only", () => {
  const added = {
    ...parseVideoUrl("https://youtu.be/dQw4w9WgXcQ"),
    title: "My video",
    tags: [],
    creator: "",
    duration: "",
    image: "",
  };
  const legacy = { videos: [added], savedIds: [added.id] };
  assert.deepEqual(librarySchema.parse(legacy), legacy);
  assert.deepEqual(removeVideo(legacy, added.id), { videos: [], savedIds: [] });
  assert.equal(
    librarySchema.safeParse({
      ...legacy,
      videos: [{ ...added, image: "https://example.com/cover.jpg" }],
    }).success,
    false,
  );
});

test("playlists enforce unique names, UUIDs, valid membership and capacity", () => {
  const valid = (playlists) =>
    librarySchema.safeParse({ ...initialLibrary, playlists }).success;
  const other = { id: randomUUID(), name: "音乐", videoIds: [] };
  for (const invalid of [
    { ...other, id: "123" },
    { ...other, id: playlist.id.toUpperCase() },
    { ...other, name: "  WATCH later " },
    { ...other, name: "  " },
    { ...other, name: "乐".repeat(41) },
    { ...other, videoIds: ["unknown"] },
    { ...other, videoIds: ["demo-1", "demo-1"] },
  ]) {
    assert.equal(valid([playlist, invalid]), false);
  }
  const lists = Array.from({ length: 100 }, (_, i) => ({
    ...playlist,
    id: randomUUID(),
    name: String(i).padStart(40, "-"),
  }));
  assert.equal(valid(lists), true);
  assert.equal(valid([...lists, other]), false);
});

test("author notes use trimmed case-insensitive creator names and bounded text", () => {
  const valid = (authorNotes) =>
    librarySchema.safeParse({ ...initialLibrary, authorNotes }).success;
  assert.equal(authorKey("  晚安 Radio   "), "晚安 radio");
  assert.equal(
    valid([{ creator: "A".repeat(120), description: "声".repeat(1000) }]),
    true,
  );
  assert.equal(valid([{ ...note, creator: "  " }]), false);
  assert.equal(valid([{ ...note, creator: "A".repeat(121) }]), false);
  assert.equal(valid([{ ...note, description: "声".repeat(1001) }]), false);
  assert.equal(
    valid([
      { ...note, creator: "  Radio" },
      { ...note, creator: "RADIO " },
    ]),
    false,
  );
});

test("removing a video cleans up all references while preserving order and author notes", () => {
  const emptyAfterRemoval = {
    id: randomUUID(),
    name: "安静",
    videoIds: ["demo-2"],
  };
  const before = {
    ...initialLibrary,
    playlists: [playlist, emptyAfterRemoval],
    authorNotes: [note],
  };
  const copy = structuredClone(before);
  const after = removeVideo(before, "demo-2");
  assert.deepEqual(before, copy);
  assert.deepEqual(librarySchema.parse(after), {
    videos: before.videos.filter((v) => v.id !== "demo-2"),
    savedIds: ["demo-5"],
    playlists: [
      { ...playlist, videoIds: ["demo-3", "demo-1"] },
      { ...emptyAfterRemoval, videoIds: [] },
    ],
    authorNotes: [note],
  });
});

test("internal and platform video IDs are searchable with active filters", () => {
  const video = { ...initialLibrary.videos[0], externalId: "dQw4w9WgXcQ" };
  for (const query of [" DEMO-1 ", " dqW4W9 "]) {
    assert.deepEqual(
      filterDemoVideos([video], query, ["城市漫步"], "youtube"),
      [video],
    );
    assert.deepEqual(filterDemoVideos([video], query, ["音乐"], "all"), []);
    assert.deepEqual(filterDemoVideos([video], query, [], "bilibili"), []);
  }
});
