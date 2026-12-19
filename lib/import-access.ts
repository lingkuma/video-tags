import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export const importKind = z.enum(["channel", "playlist"]);
export type ImportKind = z.infer<typeof importKind>;
const requestSchema = z.object({
  user_id: z.uuid(),
  display_name: z.string().nullable(),
  kind: importKind,
  status: z.enum(["pending", "approved", "rejected", "revoked"]),
  requested_at: z.iso.datetime({ offset: true }),
});
export type AccessRequest = z.infer<typeof requestSchema>;

export function ownRequest(
  rows: AccessRequest[],
  owner: string,
  kind: ImportKind,
) {
  return rows.find((row) => row.user_id === owner && row.kind === kind);
}

export async function listImportAccess(client: SupabaseClient) {
  const { data, error } = await client.rpc("list_import_access");
  if (error) throw error;
  return z.array(requestSchema).parse(data);
}

export async function requestImportAccess(
  client: SupabaseClient,
  kind: ImportKind,
) {
  const { error } = await client.rpc("request_import_access", {
    p_kind: importKind.parse(kind),
  });
  if (error) throw error;
}

export async function reviewImportAccess(
  client: SupabaseClient,
  request: AccessRequest,
  status: Exclude<AccessRequest["status"], "pending">,
) {
  const row = requestSchema.parse(request);
  if (row.status !== (status === "revoked" ? "approved" : "pending"))
    throw new Error("Invalid review");
  const { error } = await client.rpc("review_import_access", {
    p_user_id: row.user_id,
    p_kind: row.kind,
    p_status: status,
    p_requested_at: row.requested_at,
  });
  if (error) throw error;
}
