import assert from "node:assert/strict";
import test from "node:test";
import {
  canConfirmRemoval,
  filterManagement,
  initialFilters,
  loadCatalogChannels,
  managementPage,
  removeCatalogWorks,
  selectedInResults,
  selectItems,
  uploaderKey,
} from "../lib/catalog-management.ts";

function example(i) {
  const id = String(i).padStart(11, "0");
  return {
    video: {
      id: "youtube-" + id,
      externalId: id,
      title: "海岛 " + i,
      creator: i % 2 ? "Alice" : "Bob",
      platform: "youtube",
      tags: i % 3 ? ["旅行"] : ["旅行", "音乐"],
    },
    uploader: i % 5 ? "小猫" : null,
  };
}
const items = Array.from({ length: 104 }, (_, i) => example(i + 1));
const channels = new Map(
  items
    .slice(0, 10)
    .map(({ video }) => [
      video.id,
      {
        work_id: video.id,
        channel_id: "youtube-UC1234567890123456789012",
        channel_name: "Alice 的频道",
      },
    ]),
);
const ids = (rows) => rows.map((item) => item.video.id);
const actor = "01234567-89ab-4def-8123-456789abcdef";

test("admin filters combine exact source and attribution with multiple tags and mixed search terms", () => {
  const scope = {
    ...initialFilters,
    query: " 海岛 ＡＬＩＣＥ  ",
    creator: "Alice",
    uploader: "name:小猫",
    channel: "youtube-UC1234567890123456789012",
    tags: ["旅行", "音乐"],
    platform: "youtube",
  };
  const { results, counts } = filterManagement(items, scope, channels);
  assert.deepEqual(ids(results), ids([example(3), example(9)]));
  assert.equal(counts.channel.get(scope.channel), 2);
  assert.equal(counts.uploader.get("name:小猫"), 2);
  assert.deepEqual(
    filterManagement(items, { ...scope, creator: "Bob" }, channels).results,
    [],
  );
  assert.deepEqual(
    ids(
      filterManagement(
        items,
        { ...initialFilters, query: "00000000003 小猫 音乐" },
        channels,
      ).results,
    ),
    ids([example(3)]),
  );
  assert.deepEqual(filterManagement(items, scope, new Map()).results, []);
});

test("display names, missing attribution and samples use disjoint keys", () => {
  const missing = example(5);
  const sample = { ...missing, video: { ...missing.video, id: "demo-1" } };
  const named = { ...example(1), uploader: "unknown" };
  const keys = [missing, sample, named].map(uploaderKey);
  assert.equal(new Set(keys).size, 3);
  for (const item of [missing, sample, named]) {
    const { results } = filterManagement(
      [missing, sample, named],
      { ...initialFilters, uploader: uploaderKey(item) },
      new Map(),
    );
    assert.deepEqual(results, [item]);
  }
});

test("selecting a page, deselecting a single row and selecting all matching works never includes later arrivals", () => {
  const filters = { ...initialFilters, creator: "Alice" };
  const { results } = filterManagement(items, filters, channels);
  const first = managementPage(results, 1);
  const last = managementPage(results, 12);
  assert.equal(first.pages, 2);
  assert.equal(first.rows.length, 50);
  assert.equal(last.current, 2);
  assert.equal(last.rows.length, 2);
  let selected = selectItems(new Set(), first.rows, true);
  selected = selectItems(selected, last.rows, true);
  selected = selectItems(selected, [first.rows[3]], false);
  assert.equal(selected.size, 51);
  assert.equal(selected.has(first.rows[3].video.id), false);
  selected = selectItems(selected, results, true);
  const fresh = filterManagement(
    [example(105), ...items],
    filters,
    channels,
  ).results;
  assert.deepEqual(ids(selectedInResults(fresh, selected)), ids(results));
  assert.equal(
    selectedInResults(
      items.filter((row) => row.video.creator === "Bob"),
      selected,
    ).length,
    0,
  );
  assert.deepEqual(managementPage([], 7), { pages: 1, current: 1, rows: [] });
});

test("confirmation binds to exact IDs as well as count and requires typed confirmation for a large selection", () => {
  const snapshot = ids(items);
  const current = new Set(snapshot);
  assert.equal(canConfirmRemoval(snapshot, current, ""), false);
  assert.equal(canConfirmRemoval(snapshot, current, "103"), false);
  assert.equal(canConfirmRemoval(snapshot, current, "104"), true);
  current.delete(snapshot[0]);
  current.add(example(105).video.id);
  assert.equal(canConfirmRemoval(snapshot, current, "104"), false);
  assert.equal(canConfirmRemoval([], new Set(), ""), false);
  assert.equal(canConfirmRemoval(["demo-1"], new Set(["demo-1"]), ""), true);
  const tooMany = Array.from({ length: 10001 }, (_, i) => example(i).video.id);
  assert.equal(canConfirmRemoval(tooMany, new Set(tooMany), "10001"), false);
});

function mockClient(run) {
  return {
    rpc(name, args) {
      return {
        abortSignal(signal) {
          return run(name, args, signal);
        },
      };
    },
  };
}

test("channel association uses full pagination, enforces unique work links and supports cancellation", async () => {
  const rows = Array.from({ length: 503 }, (_, i) => ({
    ...channels.values().next().value,
    work_id: example(i).video.id,
  }));
  const controller = new AbortController();
  const calls = [];
  const client = mockClient((name, { p_offset, p_limit }, signal) => {
    assert.equal(name, "list_catalog_channels");
    assert.equal(signal, controller.signal);
    calls.push(p_offset);
    return { data: rows.slice(p_offset, p_offset + p_limit) };
  });
  const result = await loadCatalogChannels(client, controller.signal);
  assert.equal(result.size, 503);
  assert.equal(result.get(rows[501].work_id).channel_name, "Alice 的频道");
  assert.deepEqual(calls, [0, 500]);
  await assert.rejects(
    loadCatalogChannels(
      mockClient(() => ({ data: [rows[0], rows[0]] })),
      controller.signal,
    ),
    /Repeated/,
  );
  controller.abort();
  await assert.rejects(loadCatalogChannels(client, controller.signal), {
    name: "AbortError",
  });
  assert.equal(calls.length, 2);
});

test("removal sends one frozen public-ID list and the expected actor, and never replays an uncertain write", async () => {
  const expected = ids(items);
  const calls = [];
  const client = mockClient((name, args, signal) => {
    assert.ok(signal instanceof AbortSignal);
    calls.push({ name, args });
    return { data: 100 };
  });
  assert.equal(await removeCatalogWorks(client, actor, expected), 100);
  assert.deepEqual(calls, [
    {
      name: "remove_works",
      args: { p_work_ids: expected, p_expected_user_id: actor },
    },
  ]);
  for (const invalid of [
    [],
    [expected[0], expected[0]],
    ["demo-7"],
    ["personal-x"],
    ["youtube-short"],
    Array(10001).fill("demo-1"),
  ])
    await assert.rejects(removeCatalogWorks(client, actor, invalid));
  await assert.rejects(removeCatalogWorks(client, "", expected));
  assert.equal(calls.length, 1);
  let attempts = 0;
  const uncertain = mockClient(() => {
    attempts++;
    throw new Error("network timeout");
  });
  await assert.rejects(
    removeCatalogWorks(uncertain, actor, expected),
    /timeout/,
  );
  assert.equal(attempts, 1);
  await assert.rejects(
    removeCatalogWorks(
      mockClient(() => ({ data: 2 })),
      actor,
      ["demo-3"],
    ),
  );
});
