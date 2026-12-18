import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { initialLibrary } from "../lib/demo-library.ts";
import {
  LibraryConflictError,
  loadLibrary,
  saveLibrary,
} from "../lib/supabase/library.ts";

const account = "823cd5c8-0363-4d8a-969e-6725637b9ec6";

function withFetch(fetch) {
  return createClient("https://example.supabase.co", "sb_publishable_mock", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { fetch },
  });
}

test("loads a validated cloud snapshot scoped to the intended account", async () => {
  const client = withFetch(async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, "/rest/v1/account_libraries");
    assert.equal(url.searchParams.get("user_id"), `eq.${account}`);
    return Response.json([{ snapshot: initialLibrary, revision: 3 }]);
  });
  assert.deepEqual(await loadLibrary(client, account), {
    library: initialLibrary,
    revision: 3,
  });
});

test("returning to the site checks only a newer revision of the same account", async () => {
  const revisions = [];
  const client = withFetch(async (input) => {
    const url = new URL(input);
    assert.equal(url.searchParams.get("user_id"), `eq.${account}`);
    revisions.push(url.searchParams.get("revision"));
    return Response.json([]);
  });
  for (const revision of [0, 9]) {
    assert.equal(await loadLibrary(client, account, revision), null);
  }
  await assert.rejects(loadLibrary(client, account, -1), { name: "ZodError" });
  assert.deepEqual(revisions, ["gt.0", "gt.9"]);
});

test("distinguishes a missing cloud snapshot from invalid data or a request failure", async () => {
  assert.equal(
    await loadLibrary(
      withFetch(async () => Response.json([])),
      account,
    ),
    null,
  );
  for (const row of [
    { snapshot: { videos: [], savedIds: ["missing"] }, revision: 1 },
    { snapshot: initialLibrary, revision: 0 },
  ]) {
    await assert.rejects(
      loadLibrary(
        withFetch(async () => Response.json([row])),
        account,
      ),
      { name: "ZodError" },
    );
  }
  await assert.rejects(
    loadLibrary(
      withFetch(async () =>
        Response.json({ code: "42501", message: "Denied" }, { status: 403 }),
      ),
      account,
    ),
    { code: "42501" },
  );
});

test("sends account and expected revision to the atomic save RPC", async () => {
  for (const expected of [0, 3]) {
    const client = withFetch(async (input, request) => {
      assert.equal(
        new URL(input).pathname,
        "/rest/v1/rpc/save_account_library",
      );
      assert.equal(request.method, "POST");
      assert.deepEqual(JSON.parse(request.body), {
        p_user_id: account,
        p_snapshot: initialLibrary,
        p_expected_revision: expected,
      });
      return Response.json(expected + 1);
    });
    assert.equal(
      await saveLibrary(client, account, initialLibrary, expected),
      expected + 1,
    );
  }
});

test("refuses an invalid save before sending the request", async () => {
  let requests = 0;
  const client = withFetch(async () => {
    requests++;
    return Response.json(1);
  });
  await assert.rejects(
    saveLibrary(client, account, { videos: [], savedIds: ["missing"] }, 0),
    { name: "ZodError" },
  );
  await assert.rejects(saveLibrary(client, account, initialLibrary, -1), {
    name: "ZodError",
  });
  assert.equal(requests, 0);
});

test("maps stale revisions to a conflict and preserves other server errors", async () => {
  const client = (code, status) =>
    withFetch(async () =>
      Response.json({ code, message: "Failed" }, { status }),
    );
  await assert.rejects(
    saveLibrary(client("PT409", 409), account, initialLibrary, 0),
    LibraryConflictError,
  );
  await assert.rejects(
    saveLibrary(client("42501", 403), account, initialLibrary, 1),
    { code: "42501" },
  );
});
