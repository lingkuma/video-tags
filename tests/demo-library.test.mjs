import assert from "node:assert/strict";
import test from "node:test";
import {
  addTag,
  demoVideos,
  filterDemoVideos,
  librarySchema,
  parseVideoUrl,
  tagSchema,
} from "../lib/demo-library.ts";

test("parses YouTube watch, shortened, shorts and embed links", () => {
  const id = "dQw4w9WgXcQ";
  for (const url of [
    `https://www.youtube.com/watch?v=${id}&list=PL123`,
    `http://youtu.be/${id}?si=abc`,
    `https://m.youtube.com/shorts/${id}`,
    `https://music.youtube.com/embed/${id}/`,
  ]) {
    assert.equal(parseVideoUrl(url)?.externalId, id);
  }
});

test("rejects unsupported hosts, credentials, non-HTTP and malformed identifiers", () => {
  for (const url of [
    "javascript:alert(1)",
    "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    "https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com:8443/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/too-short",
    "",
    "x".repeat(2049),
  ])
    assert.equal(parseVideoUrl(url), null, url.slice(0, 80));
});

test("parses exact Bilibili BV paths and canonicalizes prefix casing", () => {
  assert.equal(
    parseVideoUrl("https://www.bilibili.com/video/BV17x411w7KC/")?.externalId,
    "BV17x411w7KC",
  );
  assert.equal(
    parseVideoUrl("https://m.bilibili.com/video/bv17x411w7KC")?.watchUrl,
    "https://www.bilibili.com/video/BV17x411w7KC",
  );
  assert.equal(
    parseVideoUrl("https://evilbilibili.com/video/BV17x411w7KC"),
    null,
  );
  assert.equal(
    parseVideoUrl("https://bilibili.com/video/BV17x411w7KC/extra"),
    null,
  );
});

test("tag normalization is bounded and duplicate insertion is idempotent", () => {
  assert.equal(tagSchema.parse("  Ａmbient  "), "Ambient");
  assert.deepEqual(addTag(["待看"], "  待看 ", []), ["待看"]);
  assert.deepEqual(addTag([], " relax ", ["Relax"]), ["Relax"]);
  assert.equal(addTag([], "x".repeat(25), []), null);
  assert.equal(
    addTag(
      Array.from({ length: 20 }, (_, n) => `t${n}`),
      "new",
      [],
    ),
    null,
  );
});

test("multi-tag filters use AND, normalize search whitespace, and honor platform", () => {
  const result = filterDemoVideos(
    demoVideos,
    "   SUNDAY  ",
    ["音乐"],
    "youtube",
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].id, "demo-3");
  assert.equal(
    filterDemoVideos(demoVideos, "", ["氛围感", "生活"], "all").length,
    0,
  );
  assert.equal(filterDemoVideos(demoVideos, "", [], "bilibili").length, 3);
});

test("storage validator rejects cross-site watch URLs and altered sample images", () => {
  const original = { videos: demoVideos, savedIds: ["demo-2"] };
  assert.equal(librarySchema.safeParse(original).success, true);
  assert.equal(
    librarySchema.safeParse({ ...original, savedIds: ["missing"] }).success,
    false,
  );
  assert.equal(
    librarySchema.safeParse({
      videos: [
        {
          id: "youtube-dQw4w9WgXcQ",
          platform: "youtube",
          title: "Demo",
          tags: [],
          creator: "",
          duration: "",
          image: "",
          externalId: "dQw4w9WgXcQ",
          watchUrl: "https://evil.example/watch",
        },
      ],
      savedIds: [],
    }).success,
    false,
  );
  assert.equal(
    librarySchema.safeParse({
      ...original,
      videos: [{ ...demoVideos[0], image: "https://evil.example/fake.jpg" }],
    }).success,
    false,
  );
});
