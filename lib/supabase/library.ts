import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { librarySchema, type Library } from "../demo-library.ts";

const expectedRevisionSchema = z.number().int().min(0).max(2_147_483_647);
const revisionSchema = expectedRevisionSchema.refine((value) => value > 0);
const snapshotSchema = z.object({
  snapshot: librarySchema,
  revision: revisionSchema,
});

export class LibraryConflictError extends Error {
  constructor() {
    super("Account library revision conflict");
    this.name = "LibraryConflictError";
  }
}

export async function loadLibrary(
  client: SupabaseClient,
  userId: string,
): Promise<{ library: Library; revision: number } | null> {
  const { data, error } = await client
    .from("account_libraries")
    .select("snapshot, revision")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (data === null) return null;

  const row = snapshotSchema.parse(data);
  return { library: row.snapshot, revision: row.revision };
}

export async function saveLibrary(
  client: SupabaseClient,
  userId: string,
  library: Library,
  revision: number,
): Promise<number> {
  const { data, error } = await client.rpc("save_account_library", {
    p_user_id: userId,
    p_snapshot: librarySchema.parse(library),
    p_expected_revision: expectedRevisionSchema.parse(revision),
  });
  if (error?.code === "PT409") throw new LibraryConflictError();
  if (error) throw error;
  return revisionSchema.parse(data);
}
