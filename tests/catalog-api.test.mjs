import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { demoVideos, parseVideoUrl } from "../lib/demo-library.ts";
import {
  listWorkReviews,
  setWorkNote,
  setWorkReview,
} from "../lib/supabase/feedback.ts";
import {
  getCatalogProfile,
  loadCatalog,
  loadClassificationUpdates,
  publishWork,
  removeWork,
  setWorkTag,
} from "../lib/supabase/catalog.ts";

function mockRpc(handler) {
  return createClient("https://example.supabase.co", "sb_publishable_mock", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: async (url, request) =>
        handler(
          new URL(url).pathname.replace("/rest/v1/rpc/", ""),
          JSON.parse(request.body),
        ),
    },
  });
}

const row = {
  work_id: "youtube-a-b_1970ABC",
  title: "Title",
  creator: "作者",
  tags: ["雨声"],
  mine: true,
  uploader: "松林海獭·0090",
  image: "",
};
const work = {
  ...parseVideoUrl("https://youtu.be/a-b_1970ABC"),
  title: row.title,
  creator: row.creator,
  tags: row.tags,
  image: "",
  duration: "",
};

test("loads ordered pages of work, deduplicates page overlap and maps only returned demos", async () => {
  const offsets = [];
  const client = mockRpc((name, { p_offset, p_limit }) => {
    assert.equal(name, "read_catalog");
    offsets.push(p_offset);
    if (p_offset === 0)
      return Response.json([
        row,
        ...Array.from({ length: p_limit - 1 }, (_, index) => ({
          ...row,
          work_id: "youtube-" + String(index).padStart(11, "0"),
        })),
      ]);
    assert.equal(p_offset, 100);
    assert.equal(p_limit, 500);
    return Response.json([
      { ...row, title: "Duplicate" },
      { work_id: "demo-2", title: "", creator: "", tags: [], mine: false },
      { ...row, work_id: "bilibili-BV17x411w7KC", mine: false, uploader: null },
    ]);
  });
  const previews = [];
  const results = await loadCatalog(client, (items) => previews.push(items));
  assert.deepEqual(
    previews.map((items) => items.length),
    [100],
  );
  assert.equal(previews[0][0].video.title, row.title);
  assert.equal(offsets.length, 2);
  assert.equal(results.length, offsets[1] + 2);
  assert.deepEqual(results[0], {
    video: work,
    mine: true,
    uploader: row.uploader,
  });
  assert.deepEqual(results.at(-2), {
    video: demoVideos[1],
    mine: false,
    uploader: null,
  });
  assert.equal(
    results.at(-1).video.watchUrl,
    "https://www.bilibili.com/video/BV17x411w7KC",
  );
  assert.equal(results.at(-1).uploader, null);
});

test("loads all 1,361 works for management in four calls with a small initial preview", async () => {
  const pages = [];
  const client = mockRpc((_, { p_offset, p_limit }) => {
    pages.push([p_offset, p_limit]);
    return Response.json(
      Array.from({ length: Math.min(p_limit, 1361 - p_offset) }, (_, i) => ({
        ...row,
        work_id: "youtube-" + String(p_offset + i).padStart(11, "0"),
      })),
    );
  });
  const items = await loadCatalog(client);
  assert.equal(items.length, 1361);
  assert.deepEqual(pages, [
    [0, 100],
    [100, 500],
    [600, 500],
    [1100, 500],
  ]);
  assert.equal(items.at(-1).video.id, "youtube-00000001360");
});

test("catalogue maps only global notes, including for samples and older rows", async () => {
  const client = mockRpc(() =>
    Response.json([
      { ...row, note: "  重点在第二段  ", privateReview: "private" },
      { ...row, work_id: "demo-1", note: "demo" },
      { ...row, work_id: "demo-2", note: "  " },
    ]),
  );
  const [item, sample, blank] = await loadCatalog(client);
  assert.deepEqual(item.video, { ...work, note: "重点在第二段" });
  assert.equal(sample.video.note, "demo");
  assert.equal(blank.video.note, undefined);
});

test("AI categories never become publisher tags or inflate human counts", async () => {
  const human = { name: "雨声", count: 2, mine: false };
  const client = mockRpc((name, body) => {
    if (name === "read_catalog")
      return Response.json([
        {
          ...row,
          tag_details: [human],
          categories: ["ASMR", "催眠"],
          ai_tags: ["雨声", "轻语"],
          ai_pending: false,
        },
      ]);
    assert.equal(name, "publish_work");
    assert.deepEqual(body.p_tags, ["雨声"]);
    assert.ok(!("categories" in body) && !("ai_tags" in body));
    return Response.json(false);
  });
  const [item] = await loadCatalog(client);
  assert.deepEqual(item.tagDetails, [human]);
  assert.deepEqual(item.video.categories, ["ASMR", "催眠"]);
  assert.deepEqual(item.video.aiTags, ["雨声", "轻语"]);
  assert.equal(await publishWork(client, item.video), false);
});

test("only settled classifications replace pending labels", async () => {
  const other = "youtube-___________";
  const client = mockRpc((name, body) => {
    assert.equal(name, "read_video_classifications");
    assert.deepEqual(body.p_work_ids, [work.id, other]);
    return Response.json([
      {
        work_id: work.id,
        categories: ["科普"],
        ai_tags: ["黑洞"],
        ai_pending: false,
      },
      { work_id: other, categories: [], ai_tags: [], ai_pending: true },
    ]);
  });
  const result = await loadClassificationUpdates(
    client,
    [work.id, other],
    new AbortController().signal,
  );
  assert.deepEqual(
    [...result],
    [[work.id, { categories: ["科普"], aiTags: ["黑洞"] }]],
  );
});

test("reviews accept only public entries and the viewer's own private text", async () => {
  const other = {
    body: "Good",
    visibility: "public",
    author: "Star",
    mine: false,
    updatedAt: "2026-12-19T02:36:28.123456+00:00",
  };
  const mine = { ...other, mine: true, author: "Sky", visibility: "private" };
  const read = (rows) =>
    listWorkReviews(
      work.id,
      mockRpc((name, params) => {
        assert.equal(name, "list_work_reviews");
        assert.deepEqual(params, { p_work_id: work.id });
        return Response.json(rows);
      }),
    );
  assert.deepEqual(await read([{ ...other, user_id: "hidden" }, mine]), [
    other,
    mine,
  ]);
  await assert.rejects(read([{ ...mine, mine: false }]), { name: "ZodError" });
});

test("feedback edits and deletions target independent scopes and never send user IDs", async () => {
  const calls = [];
  const client = mockRpc((name, args) => {
    calls.push([name, args]);
    return new Response(null, { status: 204 });
  });
  await setWorkNote(work.id, "  New  ", client);
  await setWorkReview(work.id, "private", "Mine", client);
  await setWorkReview(work.id, "public", " ", client);
  await assert.rejects(setWorkReview(work.id, "all", "Mine", client));
  await assert.rejects(
    setWorkReview(work.id, "public", "a".repeat(2001), client),
  );
  await assert.rejects(setWorkNote(work.id, "a".repeat(501), client));
  await assert.rejects(setWorkNote(work.id, "🌙".repeat(251), client));
  assert.deepEqual(calls, [
    ["set_work_note", { p_work_id: work.id, p_note: "New" }],
    [
      "set_work_review",
      { p_work_id: work.id, p_visibility: "private", p_body: "Mine" },
    ],
    [
      "set_work_review",
      { p_work_id: work.id, p_visibility: "public", p_body: "" },
    ],
  ]);
});

test("keeps public tag counts and viewer attribution out of stored videos", async () => {
  const detail = { name: "雨声", count: 3, mine: true };
  const tagged = { ...row, tag_details: [{ ...detail, user_id: "ignored" }] };
  const [item] = await loadCatalog(mockRpc(() => Response.json([tagged])));
  assert.deepEqual(item.tagDetails, [detail]);
  assert.deepEqual(item.video, work);

  for (const invalid of [
    { count: 0 },
    { count: 2.5 },
    { mine: "true" },
    { name: " " },
  ]) {
    const badRow = { ...row, tag_details: [{ ...detail, ...invalid }] };
    await assert.rejects(loadCatalog(mockRpc(() => Response.json([badRow]))), {
      name: "ZodError",
    });
  }
});

test("adds and withdraws public tags by normalized name without a user ID", async () => {
  const calls = [];
  const client = mockRpc((name, body) => {
    assert.equal(name, "set_work_tag");
    calls.push(body);
    return new Response(null, { status: 204 });
  });
  await setWorkTag(client, work.id, "  ＡＳＭＲ  ", true);
  await setWorkTag(client, work.id, "ASMR", false);
  assert.deepEqual(calls, [
    { p_work_id: work.id, p_tag: "ASMR", p_enabled: true },
    { p_work_id: work.id, p_tag: "ASMR", p_enabled: false },
  ]);
});

test("rejects invalid public tagging requests before sending them", async () => {
  let calls = 0;
  const client = mockRpc(() => {
    calls++;
    return new Response(null, { status: 204 });
  });
  for (const [id, tag, enabled] of [
    ["demo-2", "雨声", true],
    ["youtube-bad", "雨声", false],
    [work.id, "  ", true],
    [work.id, "a\nb", true],
    [work.id, "a".repeat(25), false],
    [work.id, "雨声", "false"],
  ]) {
    await assert.rejects(setWorkTag(client, id, tag, enabled), {
      name: "ZodError",
    });
  }
  assert.equal(calls, 0);
});

test("keeps validated Bilibili covers on read and publish", async () => {
  const image = "https://i2.hdslb.com/bfs/archive/cover_1-x.webp";
  const client = mockRpc((name, body) => {
    if (name === "read_catalog") {
      return Response.json([
        { ...row, work_id: "bilibili-BV17x411w7KC", image },
      ]);
    }
    assert.equal(name, "publish_work");
    assert.equal(body.p_image, image);
    assert.equal(body.p_platform, "bilibili");
    return Response.json(true);
  });
  const [{ video }] = await loadCatalog(client);
  assert.equal(video.image, image);
  assert.equal(await publishWork(client, video), true);
});

test("rejects malformed rows and foreign images instead of accepting unsafe links", async () => {
  for (const item of [
    { ...row, work_id: "demo-9" },
    { ...row, work_id: "youtube-bad" },
    { ...row, mine: "false" },
    { ...row, title: " " },
    { ...row, tags: ["!"].concat(Array(20).fill("a")) },
    {
      ...row,
      work_id: "bilibili-BV17x411w7KC",
      image: "https://example.org/cover.jpg",
    },
  ]) {
    await assert.rejects(loadCatalog(mockRpc(() => Response.json([item]))), {
      name: "ZodError",
    });
  }
});

test("publishes only validated metadata, preserving the duplicate response", async () => {
  for (const inserted of [true, false]) {
    const client = mockRpc((name, body) => {
      assert.equal(name, "publish_work");
      assert.deepEqual(body, {
        p_platform: "youtube",
        p_external_id: work.externalId,
        p_title: work.title,
        p_creator: work.creator,
        p_tags: work.tags,
        p_image: "",
      });
      return Response.json(inserted);
    });
    assert.equal(
      await publishWork(client, {
        ...work,
        admin: true,
        uploader: "ignored",
        note: "personal",
        privateReview: "never publish",
      }),
      inserted,
    );
  }
});

test("refuses samples for publication, invalid ID removals and mismatched watch URLs", async () => {
  let calls = 0;
  const client = mockRpc(() => {
    calls++;
    return Response.json(true);
  });
  await assert.rejects(publishWork(client, demoVideos[0]), {
    name: "ZodError",
  });
  await assert.rejects(
    publishWork(client, { ...work, watchUrl: "https://example.org" }),
    { name: "ZodError" },
  );
  await assert.rejects(removeWork(client, "demo-0"), { name: "ZodError" });
  assert.equal(calls, 0);
});

test("loads administrator and nickname separately and only sends the removal ID", async () => {
  for (const nickname of [null, row.uploader]) {
    const client = mockRpc((name, body) => {
      if (name === "catalog_admin") return Response.json(true);
      if (name === "my_nickname") return Response.json(nickname);
      assert.equal(name, "remove_work");
      assert.deepEqual(body, { p_work_id: "demo-6" });
      return new Response(null, { status: 204 });
    });
    assert.deepEqual(await getCatalogProfile(client), {
      admin: true,
      nickname: nickname ?? "",
    });
    await removeWork(client, "demo-6");
  }
});

test("preserves Supabase error codes for UI recovery", async () => {
  for (const [operation, code, status] of [
    [loadCatalog, "PGRST202", 404],
    [getCatalogProfile, "42501", 403],
    [(client) => publishWork(client, work), "PT410", 410],
    [(client) => publishWork(client, work), "PT429", 429],
    [(client) => removeWork(client, work.id), "42501", 403],
    [(client) => setWorkTag(client, work.id, "雨声", true), "PT410", 410],
    [(client) => setWorkNote(work.id, "denied", client), "42501", 403],
    [(client) => setWorkReview(work.id, "private", "", client), "PT410", 410],
    [(client) => listWorkReviews(work.id, client), "PT410", 410],
  ]) {
    const client = mockRpc(() =>
      Response.json({ message: "Rejected", code }, { status }),
    );
    await assert.rejects(operation(client), { code });
  }
});
