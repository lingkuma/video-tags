import { z } from "zod";
import { noteSchema, reviewSchema } from "../demo-library.ts";
import { getSupabase } from "./browser.ts";
import { workIdSchema } from "./catalog.ts";

const visibilitySchema = z.enum(["public", "private"]);
const workReviewSchema = z
  .object({
    body: reviewSchema.refine(Boolean),
    visibility: visibilitySchema,
    author: z.string(),
    mine: z.boolean(),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .refine((review) => review.visibility === "public" || review.mine);
export type WorkReview = z.infer<typeof workReviewSchema>;

function feedbackClient() {
  const client = getSupabase();
  if (!client) throw new Error("Supabase unavailable");
  return client;
}

export async function listWorkReviews(
  workId: string,
  client = feedbackClient(),
): Promise<WorkReview[]> {
  const { data, error } = await client.rpc("list_work_reviews", {
    p_work_id: workIdSchema.parse(workId),
  });
  if (error) throw error;
  return z.array(workReviewSchema).parse(data);
}

export async function setWorkNote(
  workId: string,
  note: string,
  client = feedbackClient(),
): Promise<void> {
  const { error } = await client.rpc("set_work_note", {
    p_work_id: workIdSchema.parse(workId),
    p_note: noteSchema.parse(note),
  });
  if (error) throw error;
}

export async function setWorkReview(
  workId: string,
  visibility: WorkReview["visibility"],
  body: string,
  client = feedbackClient(),
): Promise<void> {
  const { error } = await client.rpc("set_work_review", {
    p_work_id: workIdSchema.parse(workId),
    p_visibility: visibilitySchema.parse(visibility),
    p_body: reviewSchema.parse(body),
  });
  if (error) throw error;
}
