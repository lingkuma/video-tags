import { test } from "node:test";
import assert from "node:assert/strict";
import {
  listImportAccess,
  requestImportAccess,
  reviewImportAccess,
  ownRequest,
} from "../lib/import-access.ts";
import {
  parsePlaylist,
  startPlaylistImport,
  listPlaylistItems,
  importedSnapshot,
} from "../lib/channel-import.ts";
import { parseVideoUrl } from "../lib/demo-library.ts";

const owner = "a0a53dc7-e9d0-4713-bb90-4d4d05a0051d";
const id = "8bd23413-c384-4ea1-8166-2c618315e57f";
const playlist = "PLtrM6QZsS9ZXpZi-XoUz_ID";
test("normalizes playlist links and sends only the selected playlist ID", async () => {
  for (const input of [
    playlist,
    "www.youtube.com/playlist?list=" + playlist,
    "https://m.youtube.com/watch?v=abcdefghijk&list=" + playlist + "&index=10",
    "https://youtu.be/abcdefghijk?list=" + playlist,
    "https://music.youtube.com/playlist?list=" + playlist,
  ]) {
    assert.equal(parsePlaylist(input), playlist);
    await startPlaylistImport(
      {
        rpc: async (name, args) => {
          assert.equal(name, "start_playlist_import");
          assert.deepEqual(args, { p_playlist_id: playlist });
          return { data: id };
        },
      },
      input,
    );
  }
  let calls = 0;
  for (const input of [
    "abcdefghijk",
    "UC_x5XG1OV2P6uZZ5FSM9Ttw",
    "12345678909",
    "youtube.com/@someone?list=" + playlist,
    "https://youtube.com.evil/playlist?list=" + playlist,
    "https://user@youtube.com/watch?list=" + playlist,
    "youtube.com/playlist?list=" + playlist + "&list=" + playlist,
    "youtube.com/watch?v=abcdefghijk",
    "youtube.com/playlist?list=PL123%2F4567890",
  ]) {
    assert.equal(parsePlaylist(input), null);
    await assert.rejects(startPlaylistImport({ rpc: () => calls++ }, input));
  }
  assert.equal(calls, 0);
});

test("permissions are isolated by account and source and stale reviews carry the exact request timestamp", async () => {
  const row = {
    user_id: owner,
    display_name: null,
    kind: "playlist",
    status: "pending",
    requested_at: "2026-12-19T10:24:12.987654+00:00",
  };
  const calls = [];
  const client = {
    rpc: async (name, params) => {
      calls.push([name, params]);
      return {
        data: [
          { ...row, kind: "channel", status: "approved" },
          { ...row, user_id: id, status: "approved" },
          row,
        ],
      };
    },
  };
  const rows = await listImportAccess(client);
  assert.deepEqual(ownRequest(rows, owner, "playlist"), row);
  assert.equal(ownRequest(rows, id, "channel"), undefined);
  await requestImportAccess(client, "playlist");
  await reviewImportAccess(client, row, "approved");
  await assert.rejects(reviewImportAccess(client, row, "revoked"));
  assert.deepEqual(calls.slice(1), [
    ["request_import_access", { p_kind: "playlist" }],
    [
      "review_import_access",
      {
        p_user_id: owner,
        p_kind: "playlist",
        p_status: "approved",
        p_requested_at: row.requested_at,
      },
    ],
  ]);
  await assert.rejects(
    listImportAccess({
      rpc: async () => ({ data: [{ ...row, status: "unknown" }] }),
    }),
  );
});

test("personal playlist keeps source order without duplicating videos and respects existing personal limits", async () => {
  const videos = Array.from({ length: 501 }, (_, index) => ({
    ...parseVideoUrl("https://youtu.be/" + String(index).padStart(11, "0")),
    title: "Test",
    creator: "Author",
    duration: "",
    image: "",
    tags: [],
  }));
  const personal = {
    videos: [videos[0]],
    savedIds: [videos[0].id],
    catalogRefs: [videos[0].id],
  };
  const view = { ...personal, videos };
  const ordered = [videos[2].id, videos[0].id, videos[1].id];
  const items = await listPlaylistItems(
    { rpc: async () => ({ data: [...ordered, ordered[0]] }) },
    id,
  );
  const save = (ids) => importedSnapshot(personal, view, id, "My list", ids);
  const saved = save(items).library;
  assert.deepEqual(saved.playlists[0].videoIds, ordered);
  assert.deepEqual(saved.savedIds, personal.savedIds);
  assert.equal(saved.videos.length, 3);
  assert.equal(save([]).error, "emptyImport");
  assert.equal(save(videos.slice(1).map((v) => v.id)).error, "snapshotLimit");
  assert.equal(save(["youtube-nocatalogid"]).error, "missing");
  assert.equal(personal.playlists, undefined);
});
