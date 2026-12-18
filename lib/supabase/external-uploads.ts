import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export const bindingToken = z.string().regex(/^[0-9a-f]{64}$/);
const visibility = z.enum(["public", "private"]);
const timestamp = z.iso.datetime({ offset: true });
const identity = z.object({
  id: z.string().regex(/^[1-9]\d{0,15}$/),
  name: z
    .string()
    .min(1)
    .max(400)
    .transform((name) => name.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "").trim()),
});
const preview = identity.extend({ expiresAt: timestamp });
const settings = z.object({
  telegram: identity.extend({ visibility, linkedAt: timestamp }).nullable(),
  apiKey: z
    .object({
      prefix: z.string().regex(/^vt_[0-9a-f]{8}$/),
      createdAt: timestamp,
      lastUsedAt: timestamp.nullable(),
    })
    .nullable(),
});
const issuedKey = z.object({ key: z.string().regex(/^vt_[0-9a-f]{64}$/) });
const success = z.literal(true);

export type UploadSettings = z.infer<typeof settings>;
export type BindingPreview = z.infer<typeof preview>;

async function rpc<T>(
  client: SupabaseClient,
  name: string,
  args: Record<string, string>,
  schema: z.ZodType<T>,
) {
  // Key rotation and binding are never replayed after an uncertain response.
  const { data, error } = await client
    .rpc(name, args)
    .abortSignal(AbortSignal.timeout(15_000))
    .retry(false);
  if (error) throw error;
  return schema.parse(data);
}

export function loadUploadSettings(client: SupabaseClient) {
  return rpc(client, "external_upload_settings", {}, settings);
}

export async function previewTelegramBinding(
  client: SupabaseClient,
  token: string,
) {
  return rpc(
    client,
    "preview_telegram_binding",
    { p_token: bindingToken.parse(token) },
    preview,
  );
}

export type UploadChange =
  | { action: "bind"; token: string }
  | { action: "visibility"; visibility: "public" | "private" }
  | { action: "unlink" | "rotate" | "revoke" };

export async function changeUploadSettings(
  client: SupabaseClient,
  userId: string,
  change: UploadChange,
) {
  const owner = { p_expected_user_id: z.uuid().parse(userId) };
  switch (change.action) {
    case "bind":
      return rpc(
        client,
        "confirm_telegram_binding",
        {
          ...owner,
          p_token: bindingToken.parse(change.token),
        },
        success,
      );
    case "visibility":
      return rpc(
        client,
        "set_telegram_visibility",
        {
          ...owner,
          p_visibility: visibility.parse(change.visibility),
        },
        success,
      );
    case "unlink":
      return rpc(client, "unlink_telegram", owner, success);
    case "rotate":
      return rpc(client, "rotate_upload_key", owner, issuedKey);
    case "revoke":
      return rpc(client, "revoke_upload_key", owner, success);
  }
}
