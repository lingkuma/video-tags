import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  loadUploadSettings,
  previewTelegramBinding,
  changeUploadSettings,
} from "../lib/supabase/external-uploads.ts";
import {
  takeTelegramLink,
  rememberTelegramRedirect,
} from "../app/telegram-route.ts";

const token = "a".repeat(64);
const owner = "823cd5c8-0363-4d8a-969e-6725637b9ec6";
const actor = { p_expected_user_id: owner };
const at = "2026-12-18T08:03:21.123456+00:00";
const identity = { id: "4503599627370495", name: "用户 🏔️" };
const settings = {
  telegram: { ...identity, visibility: "private", linkedAt: at },
  apiKey: { prefix: "vt_01234567", createdAt: at, lastUsedAt: null },
};

function mockRpc(handler) {
  return createClient("https://example.supabase.co", "sb_publishable_mock", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: async (url, request) => {
        assert.equal(request.method, "POST");
        assert.ok(!url.includes(token));
        return handler(
          new URL(url).pathname.split("/").pop(),
          JSON.parse(request.body),
        );
      },
    },
  });
}

function tab(hash) {
  const location = new URL("https://example.org/?lang=zh" + hash);
  const storage = new Map();
  return {
    location,
    storage,
    sessionStorage: {
      getItem: (name) => storage.get(name),
      setItem: (name, value) => storage.set(name, value),
      removeItem: (name) => storage.delete(name),
    },
    history: {
      state: { app: "video-tags" },
      replaceState(state, _, value) {
        assert.deepEqual(state, this.state);
        location.href = value;
      },
    },
  };
}

test("consumes a binding link once, strips the fragment, and keeps ordinary login out of storage", () => {
  const browser = tab("#/telegram/" + token);
  assert.equal(takeTelegramLink(browser), token);
  assert.equal(browser.location.href, "https://example.org/?lang=zh");
  assert.equal(browser.storage.size, 0);
  assert.equal(takeTelegramLink(browser), null);
  Object.defineProperty(browser, "sessionStorage", {
    get() {
      throw new Error("Storage is disabled");
    },
  });
  browser.location.hash = "#/telegram/" + token;
  assert.equal(takeTelegramLink(browser), token);
  assert.equal(browser.location.hash, "");
});

test("rejects malformed credentials without treating auth callbacks or catalog links as binding requests", () => {
  for (const hash of [
    "#/telegram",
    "#/telegram/",
    "#/telegram/bad",
    "#/telegram/" + token + "/more",
    "#/telegram/" + token.toUpperCase(),
  ]) {
    const browser = tab(hash);
    assert.equal(takeTelegramLink(browser), "");
    assert.equal(browser.location.hash, "");
  }
  for (const hash of [
    "#access_token=fake",
    "#/private/1",
    "#/telegramx/" + token,
    "#/library",
  ]) {
    const browser = tab(hash);
    assert.equal(takeTelegramLink(browser), null);
    assert.equal(browser.location.hash, hash);
  }
});

test("restores exactly one pending OAuth binding, expiring old requests and preferring a new direct link", () => {
  const browser = tab("#access_token=fake");
  rememberTelegramRedirect(token, browser);
  assert.equal(takeTelegramLink(browser), token);
  assert.equal(browser.location.hash, "#access_token=fake");
  assert.equal(takeTelegramLink(browser), null);
  rememberTelegramRedirect(token, browser);
  const [name] = browser.storage.keys();
  browser.storage.set(name, JSON.stringify({ token, expires: Date.now() - 1 }));
  assert.equal(takeTelegramLink(browser), "");
  assert.equal(browser.storage.size, 0);
  rememberTelegramRedirect(token, browser);
  browser.location.hash = "#/telegram/" + "b".repeat(64);
  assert.equal(takeTelegramLink(browser), "b".repeat(64));
  assert.equal(browser.storage.size, 0);
  rememberTelegramRedirect(token, browser);
  rememberTelegramRedirect(null, browser);
  assert.equal(takeTelegramLink(browser), null);
});

test("loads authenticated settings without requesting an identity or exposing stored key material", async () => {
  for (const expected of [settings, { telegram: null, apiKey: null }]) {
    const client = mockRpc((name, body) => {
      assert.equal(name, "external_upload_settings");
      assert.deepEqual(body, {});
      return Response.json({
        ...expected,
        apiKey: expected.apiKey && { ...expected.apiKey, key: "sensitive" },
        internal: "sensitive",
      });
    });
    assert.deepEqual(await loadUploadSettings(client), expected);
  }
  for (const invalid of [
    { telegram: { ...settings.telegram, id: 123 } },
    { telegram: { ...settings.telegram, visibility: "friends" } },
    { apiKey: { ...settings.apiKey, prefix: "vt_" + "0".repeat(64) } },
    { apiKey: { ...settings.apiKey, lastUsedAt: "invalid" } },
  ]) {
    const client = mockRpc(() => Response.json({ ...settings, ...invalid }));
    await assert.rejects(loadUploadSettings(client), { name: "ZodError" });
  }
});

test("preview is read-only and sanitizes directional control characters in the display name", async () => {
  const calls = [];
  const client = mockRpc((name, body) => {
    calls.push([name, body]);
    return Response.json({
      ...identity,
      name: "\u202E" + identity.name,
      expiresAt: at,
    });
  });
  assert.deepEqual(await previewTelegramBinding(client, token), {
    ...identity,
    expiresAt: at,
  });
  assert.deepEqual(calls, [["preview_telegram_binding", { p_token: token }]]);
});

test("all writes include the displayed account, leaving final authorization to the server", async () => {
  const issuedKey = { key: "vt_" + "0".repeat(64) };
  const calls = [];
  const client = mockRpc((name, args) => {
    calls.push([name, args]);
    return Response.json(name === "rotate_upload_key" ? issuedKey : true);
  });
  for (const action of [
    { action: "bind", token },
    { action: "visibility", visibility: "public" },
    { action: "visibility", visibility: "private" },
    { action: "unlink" },
    { action: "rotate" },
    { action: "revoke" },
  ]) {
    assert.deepEqual(
      await changeUploadSettings(client, owner, action),
      action.action === "rotate" ? issuedKey : true,
    );
  }
  assert.deepEqual(calls, [
    ["confirm_telegram_binding", { ...actor, p_token: token }],
    ["set_telegram_visibility", { ...actor, p_visibility: "public" }],
    ["set_telegram_visibility", { ...actor, p_visibility: "private" }],
    ["unlink_telegram", actor],
    ["rotate_upload_key", actor],
    ["revoke_upload_key", actor],
  ]);
});

test("invalid input never makes an RPC and a failed key rotation is never retried", async () => {
  let calls = 0;
  const client = mockRpc(() => {
    calls++;
    return Response.json(
      { code: "PT503", message: "unavailable" },
      { status: 503 },
    );
  });
  for (const operation of [
    previewTelegramBinding(client, "x"),
    changeUploadSettings(client, owner, { action: "bind", token: "short" }),
    changeUploadSettings(client, owner, {
      action: "visibility",
      visibility: "all",
    }),
    changeUploadSettings(client, "guest", { action: "rotate" }),
  ]) {
    await assert.rejects(operation, { name: "ZodError" });
  }
  assert.equal(calls, 0);
  await assert.rejects(
    changeUploadSettings(client, owner, { action: "rotate" }),
    { code: "PT503" },
  );
  assert.equal(calls, 1);
});
