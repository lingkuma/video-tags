import { test } from "node:test";
import assert from "node:assert/strict";
import {
  libraryView,
  categoryIndex,
  tagIndex,
  privateSnapshot,
  savePrivateVideo,
  byUploader,
} from "../lib/library-view.ts";
import {
  demoVideos,
  detailTags,
  filterDemoVideos,
  initialLibrary,
  librarySchema,
  parseVideoUrl,
} from "../lib/demo-library.ts";

const video = {
  ...parseVideoUrl("https://youtu.be/jNQXAC9IVRw"),
  title: "Public",
  creator: "jawed",
  tags: ["test"],
  duration: "",
  image: "",
};
const record = { video, uploader: "Star", mine: true };

test("top categories match any selection, detail tags match all and stay out of snapshots", () => {
  const classified = {
    ...video,
    categories: ["ASMR", "催眠"],
    aiTags: ["轻语", "TEST", "采耳"],
  };
  const works = [classified, { ...video, categories: ["科普"] }];
  assert.deepEqual(detailTags(classified), ["test", "轻语", "采耳"]);
  assert.equal(tagIndex(works).counts.get("test"), 2);
  assert.deepEqual(categoryIndex(works).allCategories, [
    "ASMR",
    "催眠",
    "科普",
  ]);
  assert.deepEqual(
    filterDemoVideos(works, "asmr", ["轻语", "TEST"], "all", ["科普", "催眠"]),
    [classified],
  );
  assert.deepEqual(filterDemoVideos(works, "采耳", [], "all", ["科普"]), []);
  assert.deepEqual(filterDemoVideos(works, "", ["ASMR"], "all"), []);
  assert.deepEqual(filterDemoVideos(works, "", ["轻语", "敲击"], "all"), []);
  const saved = privateSnapshot(initialLibrary, {
    videos: [classified],
    savedIds: [video.id],
  });
  assert.deepEqual(saved.videos, [video]);
});
const samples = demoVideos.map((video) => ({
  video,
  uploader: null,
  mine: false,
}));

test("catalogue overrides missing samples and hides withdrawn samples even from favorites", () => {
  const result = libraryView({ videos: [], savedIds: [] }, samples);
  assert.equal(result.view.videos.length, 6);
  const after = libraryView(
    initialLibrary,
    samples.filter((x) => x.video.id !== "demo-2"),
  );
  assert.ok(!after.view.savedIds.includes("demo-2"));
  assert.ok(!after.view.videos.some((v) => v.id === "demo-2"));
});
test("favorites do not turn withdrawn works into private imports", () => {
  const { view } = libraryView(initialLibrary, [record, ...samples]);
  const saved = librarySchema.parse(
    privateSnapshot(initialLibrary, { ...view, savedIds: [video.id] }),
  );
  assert.deepEqual(saved.catalogRefs, [video.id]);
  assert.equal(saved.videos.length, 1);
  const withdrawn = libraryView(saved, samples);
  assert.equal(withdrawn.privateVideos.length, 0);
  assert.equal(withdrawn.view.savedIds.length, 0);
});
test("private titles and tags survive a public collision without appearing in the catalog", () => {
  const old = {
    videos: [{ ...video, title: "Secret", tags: ["private"] }],
    savedIds: [],
  };
  const { view, publicVideos, privateVideos, personalVideos } = libraryView(
    old,
    [record, ...samples],
  );
  assert.equal(publicVideos[0].title, "Public");
  assert.equal(privateVideos[0].title, "Secret");
  assert.equal(personalVideos[0].title, "Secret");
  assert.equal(personalVideos.length, 7);
  assert.deepEqual(tagIndex(publicVideos).allTags.includes("private"), false);
  assert.deepEqual(tagIndex(privateVideos).allTags, ["private"]);
  assert.deepEqual(privateSnapshot(old, view).videos, old.videos);
  assert.equal(libraryView(old, samples).publicVideos.length, 6);
});
test("private feedback survives metadata edits and reloads without replacing a public note", () => {
  const copy = { ...video, note: "  My note  ", privateReview: "Read later" };
  const added = savePrivateVideo(initialLibrary, copy, "add");
  const edited = savePrivateVideo(added, { ...video, title: "Edited" }, "edit");
  const stored = librarySchema.parse(JSON.parse(JSON.stringify(edited)));
  const published = { ...record, video: { ...video, note: "Everyone" } };
  const { publicVideos, privateVideos, view } = libraryView(stored, [
    published,
  ]);
  assert.equal(publicVideos[0].note, "Everyone");
  assert.equal(publicVideos[0].privateReview, undefined);
  assert.equal(privateVideos[0].note, "My note");
  assert.equal(privateVideos[0].privateReview, "Read later");
  const snapshot = privateSnapshot(stored, view);
  const cleared = savePrivateVideo(
    snapshot,
    { ...privateVideos[0], privateReview: "" },
    "edit",
  );
  assert.equal(cleared.videos[0].privateReview, undefined);
  assert.equal(cleared.videos[0].note, "My note");
  const saved = privateSnapshot(initialLibrary, {
    ...view,
    savedIds: [video.id],
  });
  assert.equal(saved.videos[0].note, undefined);
  assert.equal(published.video.note, "Everyone");
});

test("adding to a fresh library keeps the link private and drops unused demos", () => {
  const saved = savePrivateVideo(initialLibrary, video, "add");
  assert.deepEqual(saved.savedIds, initialLibrary.savedIds);
  assert.equal(saved.videos.length, 1 + initialLibrary.savedIds.length);
  assert.deepEqual(saved.catalogRefs, initialLibrary.savedIds);
  const reloaded = libraryView(JSON.parse(JSON.stringify(saved)), []);
  assert.deepEqual(reloaded.privateVideos, [video]);
  assert.deepEqual(reloaded.publicVideos, []);
  assert.equal(initialLibrary.videos.length, 6);
});

test("a private copy replaces a bookmarked reference without changing the published work", () => {
  const library = {
    videos: [video, demoVideos[0]],
    savedIds: [video.id],
    catalogRefs: [video.id, demoVideos[0].id],
    playlists: [
      {
        id: "aa510000-0000-4000-8000-000000000001",
        name: "Favorites",
        videoIds: [demoVideos[0].id, video.id],
      },
    ],
    authorNotes: [{ creator: video.creator, description: "A note" }],
  };
  const copy = { ...video, title: "My copy", tags: ["private"] };
  assert.equal(savePrivateVideo(library, copy, "edit"), null);
  const saved = savePrivateVideo(library, copy, "add");
  assert.deepEqual(saved.catalogRefs, [demoVideos[0].id]);
  assert.deepEqual(saved.playlists, library.playlists);
  assert.deepEqual(saved.savedIds, library.savedIds);
  assert.deepEqual(saved.authorNotes, library.authorNotes);
  const edited = savePrivateVideo(saved, { ...copy, title: "Edited" }, "edit");
  const { publicVideos, personalVideos, view } = libraryView(edited, [
    record,
    ...samples,
  ]);
  assert.deepEqual(publicVideos[0], video);
  assert.equal(personalVideos[0].title, "Edited");
  assert.deepEqual(privateSnapshot(edited, view).videos, edited.videos);
  const afterRemoval = libraryView(edited, samples);
  assert.deepEqual(afterRemoval.view.savedIds, [video.id]);
  assert.deepEqual(afterRemoval.view.playlists, library.playlists);
  assert.deepEqual(library.videos[0], video);
});

test("invalid private submissions and duplicates cannot overwrite an existing link", () => {
  const existing = { videos: [video], savedIds: [] };
  assert.equal(
    savePrivateVideo(existing, { ...video, title: "Replace" }, "add"),
    null,
  );
  assert.equal(savePrivateVideo(initialLibrary, video, "edit"), null);
  for (const invalid of [
    demoVideos[0],
    { ...video, title: " " },
    { ...video, watchUrl: "https://example.org" },
    { ...video, externalId: "00000000000" },
    { ...video, tags: Array(21).fill("a") },
  ]) {
    assert.equal(savePrivateVideo(initialLibrary, invalid, "add"), null);
    assert.equal(savePrivateVideo(existing, invalid, "edit"), null);
  }
});

test("full private snapshots allow edits and conversion in place, and reject a 501st entry", () => {
  const videos = Array.from({ length: 499 }, (_, i) => ({
    ...video,
    ...parseVideoUrl("https://youtu.be/" + String(i).padStart(11, "0")),
  }));
  const full = {
    videos: [...videos, video],
    savedIds: [video.id],
    catalogRefs: [video.id],
  };
  const copy = savePrivateVideo(full, video, "add");
  assert.equal(copy.videos.length, 500);
  assert.equal(savePrivateVideo(copy, video, "edit").videos.length, 500);
  const extra = { ...video, ...parseVideoUrl("https://youtu.be/zzzzzzzzzzz") };
  assert.equal(savePrivateVideo(copy, extra, "add"), null);
  const nearLimit = { videos: [...videos, demoVideos[0]], savedIds: [] };
  assert.equal(savePrivateVideo(nearLimit, extra, "add").videos.length, 500);
});
test("uploader multi-select matches any selected uploader, not the video creator", () => {
  const { view, records } = libraryView(initialLibrary, [
    record,
    ...samples.slice(1),
    { ...samples[0], uploader: "Sea" },
  ]);
  assert.deepEqual(
    byUploader(view.videos, records, ["Star", "Sea"]).map((v) => v.id),
    [video.id, "demo-1"],
  );
  assert.deepEqual(byUploader(view.videos, records, ["jawed"]), []);
});
