import assert from "node:assert/strict";
import test from "node:test";
import { handleTelegram } from "../supabase/functions/telegram-webhook/handler.ts";
import { UploadError } from "../supabase/functions/_shared/external-upload.ts";

const group = { type: "supergroup", id: -1003290697625 };
const from = {
  id: 9827123456,
  first_name: "Test",
  username: "Someone",
  is_bot: false,
};
const personal = { type: "private", id: from.id };
const secret = "s".repeat(64);
const text = "【分享】https://youtu.be/dQw4w9WgXcQ?si=x";
function post(changes, token = secret, field = "message") {
  return new Request("https://example.org/telegram-webhook", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": token },
    body: JSON.stringify({
      update_id: 887,
      [field]: { message_id: 12, from, chat: group, text, ...changes },
    }),
  });
}

test("Only Telegram with the configured webhook secret can invoke the bot", async (t) => {
  const rpc = t.mock.fn();
  for (const [received, expected] of [
    ["", secret],
    ["t".repeat(64), secret],
    [secret, undefined],
    ["short", "short"],
  ]) {
    const reply = await handleTelegram(post({}, received), rpc, expected);
    assert.equal(reply.status, 403);
  }
  assert.equal(rpc.mock.callCount(), 0);
});

test("No lookups, metadata calls or replies in other chats or for non-video events", async (t) => {
  const rpc = t.mock.fn();
  const provider = t.mock.fn();
  const updates = [
    post({ chat: { type: "group", id: -885 }, text: "https://b23.tv/abcDef" }),
    post({ chat: { type: "supergroup", id: group.id - 1 }, text: "/start" }),
    post({ chat: { type: "private", id: from.id - 1 } }),
    post({ chat: { type: "channel", id: group.id } }),
    post({ text: "/private@video_tags_bot" }),
    post({ text: "看看 https://youtube.com/channel/UC123" }),
    post({ text: "BV17x411w7KC" }),
    post({ text: "普通文字" }),
    post({ text: "https://www.example.org/?url=https://youtu.be/dQw4w9WgXcQ" }),
    post({ from: { ...from, is_bot: true } }),
    post({ sender_chat: group }),
    post({}, secret, "edited_message"),
    post({}, secret, "channel_post"),
  ];
  for (const update of updates) {
    const reply = await handleTelegram(update, rpc, secret, provider);
    assert.equal(reply.status, 200);
    assert.equal(await reply.text(), "");
  }
  assert.equal(rpc.mock.callCount(), 0);
  assert.equal(provider.mock.callCount(), 0);
});

test("A one-time website link is only issued in the sender's direct chat", async () => {
  const calls = [];
  const token = "a".repeat(64);
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (name === "claim_telegram_update") return true;
    if (name === "telegram_account")
      return { bound: false, visibility: null, displayName: null };
    if (name === "issue_telegram_binding") return { token };
    throw new UploadError("not_bound");
  };
  const groupReply = await (await handleTelegram(post({}), rpc, secret)).json();
  assert.equal(
    groupReply.reply_markup.inline_keyboard[0][0].url,
    "https://t.me/video_tags_bot?start=bind",
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1].p_telegram_id, from.id);
  assert.ok(!JSON.stringify(groupReply).includes(token));
  for (const message of ["/start bind", "/bind", text]) {
    const result = await (
      await handleTelegram(post({ text: message, chat: personal }), rpc, secret)
    ).json();
    assert.equal(result.protect_content, true);
    assert.equal(result.chat_id, from.id);
    assert.equal(
      result.reply_markup.inline_keyboard[0][0].url,
      "https://video-tags.fugue.pro/#/telegram/" + token,
    );
    assert.deepEqual(calls.at(-1), [
      "issue_telegram_binding",
      { p_telegram_id: from.id, p_name: "Test @Someone" },
    ]);
  }
});

test("Non-video Bilibili short links have no group response, even for unbound users", async () => {
  for (const bound of [true, false]) {
    const rpc = async (name) => {
      if (name === "claim_telegram_update") return true;
      if (!bound) throw new UploadError("not_bound");
      return { ticket: "ticket", visibility: "private" };
    };
    const reply = await handleTelegram(
      post({ text: "https://b23.tv/Test01" }),
      rpc,
      secret,
      async () => Response.redirect("https://space.bilibili.com/1234", 302),
    );
    assert.equal(await reply.text(), "");
  }
});

test("Private commands change only the sender's visibility", async () => {
  for (const preference of ["public", "private"]) {
    const calls = [];
    const result = await handleTelegram(
      post({ chat: personal, text: "/" + preference }),
      async (name, args) => {
        calls.push([name, args]);
        return name === "claim_telegram_update"
          ? true
          : { bound: true, visibility: preference, displayName: "Test" };
      },
      secret,
    );
    assert.deepEqual(calls[1], [
      "telegram_account",
      { p_telegram_id: from.id, p_visibility: preference },
    ]);
    assert.match(
      (await result.json()).text,
      preference === "private" ? /默认添加到私人库/ : /默认添加到公开库/,
    );
  }
});

test("A group upload uses the actual sender and conceals private account and duplicate state", async () => {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (name === "claim_telegram_update") return true;
    if (name === "begin_external_upload")
      return { visibility: "private", ticket: "private-ticket" };
    return {
      created: false,
      visibility: "private",
      workId: "youtube-dQw4w9WgXcQ",
    };
  };
  const provider = async () =>
    Response.json({ title: "Example", author_name: "Someone else" });
  const result = await handleTelegram(
    post({
      text: undefined,
      caption: "看这里",
      caption_entities: [
        { type: "text_link", url: "https://youtu.be/dQw4w9WgXcQ" },
      ],
      forward_origin: { sender_user: { id: 99 } },
      is_topic_message: true,
      message_thread_id: 47,
    }),
    rpc,
    secret,
    provider,
  );
  const sent = await result.json();
  assert.deepEqual(calls[0], ["claim_telegram_update", { p_update_id: 887 }]);
  assert.deepEqual(calls[1], [
    "begin_external_upload",
    { p_telegram_id: from.id, p_api_key: null, p_visibility: null },
  ]);
  assert.equal(calls[2][1].p_video.externalId, "dQw4w9WgXcQ");
  assert.equal(sent.method, "sendMessage");
  assert.equal(sent.message_thread_id, 47);
  assert.equal(sent.reply_parameters.message_id, 12);
  assert.equal(sent.text, "添加成功。");
  assert.equal(sent.chat_id, group.id);
  assert.ok(!JSON.stringify(sent).includes("private"));
});

test("Telegram URL entities honor UTF-16 boundaries and use the actual link instead of its display label", async () => {
  const prefix = "🎵好听";
  const first = "https://youtu.be/04Xw3d8_-a0";
  const label = "https://youtu.be/0123456789a";
  const middle = "再看";
  const destination = "https://www.bilibili.com/video/BV17x411w7KC";
  const inputs = [];
  const response = await handleTelegram(
    post({
      text: prefix + first + middle + label,
      entities: [
        { type: "url", offset: prefix.length, length: first.length },
        {
          type: "text_link",
          url: destination,
          offset: (prefix + first + middle).length,
          length: label.length,
        },
      ],
    }),
    async (name, args) => {
      if (name === "claim_telegram_update") return true;
      if (name === "begin_external_upload")
        return { visibility: "private", ticket: "t" };
      inputs.push(args.p_video.externalId);
      return {
        workId: args.p_video.externalId,
        visibility: "private",
        created: true,
      };
    },
    secret,
    async () => new Response(null, { status: 404 }),
  );
  assert.deepEqual(inputs.sort(), ["04Xw3d8_-a0", "BV17x411w7KC"]);
  assert.match((await response.json()).text, /2 个视频/);
});

test("Updates are deduplicated before fetching, retries before claim return 503 and failed writes never say success", async (t) => {
  const provider = t.mock.fn();
  const duplicate = t.mock.fn(async () => false);
  const repeat = await handleTelegram(post({}), duplicate, secret, provider);
  assert.equal(await repeat.text(), "");
  assert.equal(duplicate.mock.callCount(), 1);
  const failed = await handleTelegram(
    post({}),
    async () => {
      throw Error("db down");
    },
    secret,
    provider,
  );
  assert.equal(failed.status, 503);
  assert.equal(provider.mock.callCount(), 0);
  const denied = await handleTelegram(
    post({}),
    async (name) => {
      if (name === "claim_telegram_update") return true;
      if (name === "begin_external_upload")
        return { ticket: "t", visibility: "public" };
      throw new UploadError("removed");
    },
    secret,
    async () => new Response(null, { status: 404 }),
  );
  assert.match((await denied.json()).text, /下架/);
});
