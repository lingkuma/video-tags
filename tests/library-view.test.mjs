import { test } from "node:test";
import assert from "node:assert/strict";
import {
  libraryView,
  tagIndex,
  privateSnapshot,
  byUploader,
} from "../lib/library-view.ts";
import {
  demoVideos,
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
  assert.equal(withdrawn.legacy.length, 0);
  assert.equal(withdrawn.view.savedIds.length, 0);
});
test("private titles and tags survive a public collision without appearing in the catalog", () => {
  const old = {
    videos: [{ ...video, title: "Secret", tags: ["private"] }],
    savedIds: [],
  };
  const { view, publicVideos, legacy } = libraryView(old, [record, ...samples]);
  assert.equal(publicVideos[0].title, "Public");
  assert.equal(legacy[0].title, "Secret");
  assert.deepEqual(tagIndex(publicVideos).allTags.includes("private"), false);
  assert.deepEqual(tagIndex(legacy).allTags, ["private"]);
  assert.deepEqual(privateSnapshot(old, view).videos, old.videos);
  assert.equal(libraryView(old, samples).publicVideos.length, 6);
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
