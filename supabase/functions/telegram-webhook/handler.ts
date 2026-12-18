import { z } from "zod";
import {
  readJson,
  type Rpc,
  UploadError,
  uploadVideo,
  visibility,
} from "../_shared/external-upload.ts";
import { extractVideoLinks, resolveVideoLink } from "../_shared/share-video.ts";

const allowedGroup = -1003290697625;
const site = "https://video-tags.fugue.pro/";
const privateChat = "https://t.me/video_tags_bot?start=bind";
const maxLinks = 3;
const id = z
  .int()
  .positive()
  .max(2 ** 52 - 1);
const entities = z
  .array(
    z.object({
      type: z.string(),
      url: z.string().max(8192).optional(),
      offset: z.int().nonnegative().optional(),
      length: z.int().positive().optional(),
    }),
  )
  .max(150)
  .optional();
const update = z.object({
  update_id: z.int().nonnegative(),
  message: z.object({
    message_id: id,
    message_thread_id: id.optional(),
    is_topic_message: z.boolean().optional(),
    chat: z.object({
      type: z.enum(["private", "supergroup", "group"]),
      id: z.int(),
    }),
    // Anonymous admins and channel posts have no accountable personal sender.
    sender_chat: z.never().optional(),
    from: z.object({
      id,
      is_bot: z.literal(false),
      first_name: z.string().max(256),
      last_name: z.string().max(256).optional(),
      username: z
        .string()
        .regex(/^[a-zA-Z0-9_]{1,64}$/)
        .optional(),
    }),
    text: z.string().max(8192).optional(),
    caption: z.string().max(8192).optional(),
    entities,
    caption_entities: entities,
  }),
});
type Message = z.infer<typeof update>["message"];
const account = z.object({
  bound: z.boolean(),
  visibility: visibility.nullable(),
  displayName: z.string().nullable(),
});
const binding = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) });

function verified(request: Request, secret?: string) {
  const value = request.headers.get("x-telegram-bot-api-secret-token");
  if (
    !secret ||
    !/^[A-Za-z0-9_-]{32,256}$/.test(secret) ||
    value?.length !== secret.length
  )
    return false;
  let difference = 0;
  for (let i = 0; i < secret.length; i++)
    difference |= value.charCodeAt(i) ^ secret.charCodeAt(i);
  return difference === 0;
}

const silent = () => new Response(null, { status: 200 });

// Telegram accepts a Bot API method directly in a webhook response. No bot
// token, polling process, or separate outbound sendMessage request is needed.
function reply(
  message: Message,
  text: string,
  markup?: Record<string, unknown>,
) {
  return Response.json(
    {
      method: "sendMessage",
      chat_id: message.chat.id,
      message_thread_id: message.is_topic_message
        ? message.message_thread_id
        : undefined,
      reply_parameters: {
        message_id: message.message_id,
        allow_sending_without_reply: true,
      },
      link_preview_options: { is_disabled: true },
      protect_content: message.chat.type === "private",
      text,
      reply_markup: markup,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function askToBind(message: Message, rpc: Rpc) {
  if (message.chat.type !== "private")
    return reply(message, "请先私聊机器人绑定拾影账号，再发送视频链接。", {
      inline_keyboard: [[{ text: "去私聊绑定", url: privateChat }]],
    });
  const { id, first_name, last_name, username } = message.from;
  const name = [first_name, last_name, username && "@" + username]
    .filter(Boolean)
    .join(" ");
  const { token } = binding.parse(
    await rpc("issue_telegram_binding", { p_telegram_id: id, p_name: name }),
  );
  return reply(
    message,
    "请在 10 分钟内登录拾影，核对账号并确认绑定。请勿转发此链接。\n绑定后请重新发视频链接，默认添加到公开库。用 /private 可切换到私人库。",
    {
      inline_keyboard: [
        [{ text: "打开拾影并确认绑定", url: site + "#/telegram/" + token }],
      ],
    },
  );
}

async function settings(message: Message, command: string, rpc: Rpc) {
  const preference =
    command === "public" || command === "private" ? command : null;
  const result = account.parse(
    await rpc("telegram_account", {
      p_telegram_id: message.from.id,
      p_visibility: preference,
    }),
  );
  if (!result.bound) return askToBind(message, rpc);
  const destination = result.visibility === "private" ? "私人库" : "公开库";
  const label = result.displayName
    ? "已绑定拾影账号「" + result.displayName + "」。"
    : "已绑定拾影账号。";
  return reply(
    message,
    (preference ? "已更新设置。" : label) +
      "私聊或在指定群发送 YouTube、哔哩哔哩视频链接，默认添加到" +
      destination +
      "。\n/public 设为公开，/private 设为私人。群里发出的链接仍对群成员可见。",
    {
      keyboard: [[{ text: "/public" }, { text: "/private" }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  );
}

function videoLinks(message: Message) {
  const text = message.text ?? message.caption ?? "";
  const parts: string[] = [];
  let cursor = 0;
  // Telegram offsets count UTF-16 code units, just like JS slice. Respect the
  // exact span even against adjacent punctuation, emoji or Chinese text.
  for (const entity of message.entities ?? message.caption_entities ?? []) {
    const { type, offset, length, url } = entity;
    if (type !== "url" && type !== "text_link") continue;
    if (offset === undefined || length === undefined) {
      if (type === "text_link" && url) parts.push(url);
      continue;
    }
    if (offset < cursor || offset + length > text.length) continue;
    parts.push(text.slice(cursor, offset));
    cursor = offset + length;
    // A text_link's label can itself look like a URL. Only use its destination.
    parts.push(type === "text_link" ? (url ?? "") : text.slice(offset, cursor));
  }
  parts.push(text.slice(cursor));
  return extractVideoLinks(parts.join("\n"));
}

function failed(message: Message, cause: unknown) {
  const code = cause instanceof UploadError ? cause.code : "unavailable";
  if (code === "rate_limited")
    return reply(message, "发送过于频繁，请稍后再试。");
  if (code === "removed") return reply(message, "该视频已下架，无法公开添加。");
  if (message.chat.type === "private") {
    if (code === "library_full")
      return reply(message, "私人库已满，请先整理后再试。");
    if (code === "already_bound")
      return reply(message, "此账号已绑定。请发送 /settings 查看设置。");
    if (code === "invalid_ticket")
      return reply(message, "绑定或设置已变更，请用 /settings 确认后重发。");
  }
  return reply(message, "未能确认添加结果，请稍后重试。");
}

async function addLinks(
  message: Message,
  links: string[],
  rpc: Rpc,
  fetcher?: typeof fetch,
) {
  const personal = message.chat.type === "private";
  const batch = links.slice(0, maxLinks);
  const results = await Promise.allSettled(
    batch.map((link) =>
      uploadVideo(rpc, { telegramId: message.from.id }, link, fetcher),
    ),
  );
  const receipts = results.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  if (!receipts.length) {
    const errors = results.flatMap((r) =>
      r.status === "rejected" ? [r.reason] : [],
    );
    const error = errors.find(
      (e) => !(e instanceof UploadError && e.code === "invalid_video"),
    );
    if (error === undefined)
      return personal
        ? reply(message, "未能解析视频，请改发视频页的完整链接。")
        : silent();
    if (error instanceof UploadError && error.code === "not_bound") {
      // A b23.tv short code can identify a post or a profile. Only invite
      // the sender to bind if the group message really contains a video.
      if (
        !personal &&
        !(
          await Promise.all(batch.map((url) => resolveVideoLink(url, fetcher)))
        ).some(Boolean)
      )
        return silent();
      return askToBind(message, rpc);
    }
    return failed(message, error);
  }
  const more =
    links.length > maxLinks ? "每条消息最多处理 3 个链接，其余请另发。" : "";
  if (links.length === 1) {
    // Keep a user's account, preferences and private-library contents out of group replies.
    if (!personal) return reply(message, "添加成功。");
    const dest = receipts[0].visibility === "public" ? "公开库" : "私人库";
    return reply(
      message,
      receipts[0].created ? "已添加到" + dest + "。" : dest + "中已有此视频。",
    );
  }
  const missed = batch.length - receipts.length;
  return reply(
    message,
    "已收录 " +
      new Set(receipts.map((receipt) => receipt.workId)).size +
      " 个视频。" +
      (missed ? "另有 " + missed + " 个未能确认，请检查后重发。" : "") +
      more,
  );
}

export async function handleTelegram(
  request: Request,
  rpc: Rpc,
  secret: string | undefined,
  fetcher?: typeof fetch,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!verified(request, secret)) return new Response(null, { status: 403 });
  const parsed = update.safeParse(await readJson(request, 128 * 1024));
  if (!parsed.success) return silent();
  const { message, update_id } = parsed.data;
  const personal = message.chat.type === "private";
  if (
    personal
      ? message.chat.id !== message.from.id
      : message.chat.id !== allowedGroup
  )
    return silent();

  const command =
    personal &&
    /^\/(start|bind|help|settings|private|public)(?:@video_tags_bot)?(?:\s+bind)?$/i
      .exec(message.text?.trim() ?? "")?.[1]
      ?.toLowerCase();
  const links = command ? [] : videoLinks(message);
  if (!command && !links.length) return silent();
  try {
    if (
      !z
        .boolean()
        .parse(await rpc("claim_telegram_update", { p_update_id: update_id }))
    )
      return silent();
  } catch {
    // The update has not been processed. Ask Telegram to deliver it again.
    return new Response(null, { status: 503 });
  }
  try {
    return command
      ? await settings(message, command, rpc)
      : await addLinks(message, links, rpc, fetcher);
  } catch (error) {
    return failed(message, error);
  }
}
