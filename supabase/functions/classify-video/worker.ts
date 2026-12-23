import { z } from "zod";
import type { Rpc } from "../_shared/external-upload.ts";
import { classify } from "./model.ts";

const jobs = z
  .array(
    z.object({
      video_id: z.uuid(),
      lease: z.uuid(),
      title: z.string().trim().min(1).max(1024),
    }),
  )
  .max(10);

export async function runClassifier(
  request: Request,
  rpc: Rpc,
  key?: string,
  fetcher = fetch,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const ticket = z.uuid().safeParse(request.headers.get("x-ai-ticket"));
  if (!ticket.success) return new Response(null, { status: 401 });
  if (!key) return new Response(null, { status: 503 });

  try {
    // Caller-supplied bodies are ignored. A ticket can only claim queued jobs.
    const claimed = await rpc("take_ai_ticket", { p_ticket: ticket.data });
    if (claimed === null) return new Response(null, { status: 403 });
    const batch = jobs.parse(claimed);
    if (!batch.length) return Response.json({ status: "idle" });

    const counts = { processed: 0, failed: 0, stale: 0, write_error: 0 };
    const processJob = async (job: (typeof batch)[number]) => {
      const result = await classify(job.title, key, fetcher);
      const data = "data" in result ? result.data : null;
      // The database owns retries and verifies the lease. If a commit times
      // out, let the lease expire instead of sending a second completion.
      const accepted = await rpc("finish_ai_classification", {
        p_video_id: job.video_id,
        p_lease: job.lease,
        p_categories: data?.categories ?? [],
        p_ai_tags: data?.ai_tags ?? [],
        p_error: "error" in result ? result.error : null,
      });
      if (accepted === false) counts.stale++;
      else if (accepted !== true) counts.write_error++;
      else if (data) counts.processed++;
      else counts.failed++;
    };
    for (let i = 0; i < batch.length; i += 5) {
      const outcomes = await Promise.allSettled(
        batch.slice(i, i + 5).map(processJob),
      );
      counts.write_error += outcomes.filter(
        (item) => item.status === "rejected",
      ).length;
    }
    return Response.json(counts, { status: counts.write_error ? 502 : 200 });
  } catch {
    return Response.json({ status: "worker_unavailable" }, { status: 503 });
  }
}
