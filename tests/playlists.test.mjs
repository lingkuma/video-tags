import assert from "node:assert/strict";
import test from "node:test";
import { initialLibrary, librarySchema } from "../lib/demo-library.ts";
import { updatePlaylist } from "../lib/playlists.ts";

const first = crypto.randomUUID();
const second = crypto.randomUUID();
const create = {
  type: "create",
  id: first,
  name: "  Music  ",
  videoId: "demo-2",
};

function apply(lib, action) {
  const { library, error } = updatePlaylist(lib, action);
  assert.equal(error, undefined);
  librarySchema.parse(library);
  return library;
}

test("new lists accept an initial video and old libraries remain unchanged", () => {
  const lib = apply(initialLibrary, create);
  assert.deepEqual(lib.playlists, [
    { id: first, name: "Music", videoIds: ["demo-2"] },
  ]);
  assert.equal(initialLibrary.playlists?.length ?? 0, 0);
  const next = apply(lib, { type: "create", id: second, name: "旅行" });
  assert.deepEqual(next.playlists[0], {
    id: second,
    name: "旅行",
    videoIds: [],
  });
  assert.equal(lib.playlists.length, 1);
});

test("membership is independent, ordered and idempotent for each list", () => {
  let lib = apply(initialLibrary, create);
  lib = apply(lib, { ...create, id: second, name: "旅行" });
  const add = {
    type: "membership",
    id: first,
    videoId: "demo-1",
    checked: true,
  };
  lib = apply(lib, add);
  assert.deepEqual(lib.playlists[1].videoIds, ["demo-2", "demo-1"]);
  assert.equal(apply(lib, add), lib);
  lib = apply(lib, { ...add, videoId: "demo-2", checked: false });
  assert.deepEqual(
    lib.playlists.map((item) => item.videoIds),
    [["demo-2"], ["demo-1"]],
  );
});

test("naming rejects blanks, excess length and case-insensitive duplicates except self", () => {
  const lib = apply(initialLibrary, create);
  const rename = { type: "rename", id: first, name: "music" };
  assert.equal(apply(lib, rename).playlists[0].name, "music");
  for (const name of ["  ", "a".repeat(41)]) {
    assert.equal(updatePlaylist(lib, { ...rename, name }).error, "invalidName");
  }
  assert.equal(
    updatePlaylist(lib, { ...create, id: second, name: " MUSIC " }).error,
    "duplicate",
  );
  const next = apply(lib, { ...create, id: second, name: "a".repeat(40) });
  assert.equal(
    updatePlaylist(next, { ...rename, id: second }).error,
    "duplicate",
  );
});

test("deletion leaves the library's videos, favorites and other playlists intact", () => {
  const lib = apply(apply(initialLibrary, create), {
    ...create,
    id: second,
    name: "旅行",
  });
  const next = apply(lib, { type: "delete", id: first });
  assert.equal(next.savedIds, lib.savedIds);
  assert.equal(next.videos, lib.videos);
  assert.deepEqual(next.playlists, [lib.playlists[0]]);
});

test("rejects stale references, reused ids and creations above the limit", () => {
  const lib = apply(initialLibrary, create);
  for (const action of [
    create,
    { ...create, id: second, videoId: "missing" },
    { type: "membership", id: first, videoId: "gone", checked: true },
    { type: "rename", id: second, name: "旅行" },
    { type: "delete", id: second },
  ])
    assert.equal(updatePlaylist(lib, action).error, "missing");
  const playlists = Array.from({ length: 100 }, (_, i) => ({
    id: crypto.randomUUID(),
    name: String(i),
    videoIds: [],
  }));
  assert.equal(
    updatePlaylist({ ...initialLibrary, playlists }, create).error,
    "limit",
  );
});
