import assert from "node:assert/strict";
import test from "node:test";
import {
  canManageCatalog,
  catalogLink,
  parseCatalogRoute,
} from "../app/catalog-route.ts";

const account = {
  ready: true,
  configured: true,
  recovery: false,
  user: { id: "owner" },
};
const catalog = { loaded: true, admin: true, error: false };
const manage = catalogLink("manage");
const library = { section: "library", id: "" };

test("settings and its child pages are addressable without an ID or admin access", () => {
  for (const section of [
    "settings",
    "authors",
    "index",
    "channelImport",
    "playlistImport",
    "add",
  ]) {
    const hash = catalogLink(section);
    assert.deepEqual(parseCatalogRoute(hash, false), { section, id: "" });
    assert.deepEqual(parseCatalogRoute(hash + "/extra", true), library);
  }
});

test("playlist overview and detail links stay distinct on return navigation", () => {
  const id = "歌单/a #2";
  const overview = catalogLink("playlists");
  const detail = catalogLink("playlist", id);
  assert.deepEqual(
    [overview, detail, overview].map((hash) => parseCatalogRoute(hash, false)),
    [
      { section: "playlists", id: "" },
      { section: "playlist", id },
      { section: "playlists", id: "" },
    ],
  );
  assert.deepEqual(parseCatalogRoute("#/playlists/extra", true), library);
});

test("management waits for an authenticated admin and the complete catalog, removing access on errors", () => {
  assert.deepEqual(
    parseCatalogRoute(manage, canManageCatalog(account, catalog)),
    {
      section: "manage",
      id: "",
    },
  );
  for (const [session, profile] of [
    [{ ready: false }, {}],
    [{ user: null }, {}],
    [{ recovery: true }, {}],
    [{ configured: false }, {}],
    [{}, { loaded: false }],
    [{}, { admin: false }],
    [{}, { admin: "true" }],
    [{}, { error: true }],
  ]) {
    const allowed = canManageCatalog(
      { ...account, ...session },
      { ...catalog, ...profile },
    );
    assert.equal(allowed, false);
    assert.deepEqual(parseCatalogRoute(manage, allowed), library);
  }
});

test("admin deep links cannot take arbitrary targets and ordinary browsing stays available to everyone", () => {
  for (const admin of [false, true]) {
    assert.deepEqual(parseCatalogRoute("#/manage/any", admin), library);
    assert.deepEqual(parseCatalogRoute("#/manage?admin=1", admin), library);
    assert.deepEqual(parseCatalogRoute("#/legacy", admin), {
      section: "personal",
      id: "",
    });
    assert.deepEqual(parseCatalogRoute("#/updates", admin), {
      section: "updates",
      id: "",
    });
    assert.deepEqual(
      parseCatalogRoute(catalogLink("author", "名字/a"), admin),
      { section: "author", id: "名字/a" },
    );
    assert.deepEqual(parseCatalogRoute("#/work/%zz", admin), library);
  }
});

test("video actions require an encoded video id", () => {
  for (const section of ["membership", "edit", "workTags", "share"]) {
    const id = "a/b #1";
    assert.deepEqual(parseCatalogRoute(catalogLink(section, id), false), {
      section,
      id,
    });
    assert.deepEqual(parseCatalogRoute(catalogLink(section), false), library);
    assert.deepEqual(
      parseCatalogRoute(catalogLink(section) + "/%zz", false),
      library,
    );
  }
});
