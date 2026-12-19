import { z } from "zod";
import { fetchChannelPage, sourceFields } from "./sources.ts";

type Rpc = (name: string, params: Record<string, unknown>) => Promise<unknown>;
const claimSchema = sourceFields.extend({
  id: z.uuid(),
  lease: z.uuid(),
  cursor: z.string().max(8192).nullable(),
  mode: z.enum(["watch", "poll", "import", "playlist"]).optional(),
  since: z.iso.datetime({ offset: true }).nullish(),
  name: z.string().nullish(),
});
const codeSchema = z.enum([
  "invalid_channel",
  "invalid_cursor",
  "not_found",
  "rate_limited",
  "upstream_error",
  "invalid_response",
  "timeout",
  "youtube_key",
  "quota_exceeded",
  "blocked",
  "unsupported",
  "incomplete",
]);
const permanent = new Set([
  "invalid_channel",
  "invalid_cursor",
  "not_found",
  "youtube_key",
  "unsupported",
  "quota_exceeded",
]);
const ticket = z.uuid();

// A scheduler invocation is single use and never accepts channel IDs or metadata
// from the HTTP caller. The service role is confined to the database adapter.
export async function runWorker(
  request: Request,
  rpc: Rpc,
  youtubeKey?: string,
  readPage = fetchChannelPage,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const token = ticket.safeParse(request.headers.get("x-channel-ticket"));
  if (!token.success) return new Response(null, { status: 401 });
  try {
    const claimed = await rpc("take_channel_ticket", { p_ticket: token.data });
    if (claimed === null) return new Response(null, { status: 403 });
    if (claimed === "idle") return Response.json({ status: "idle" });
    const probe = z.object({ probe: sourceFields }).safeParse(claimed);
    if (probe.success) {
      try {
        const page = await readPage(
          { ...probe.data.probe, cursor: null },
          { youtubeKey },
        );
        return Response.json({
          status: "available",
          items: page.items.length,
          withCover: page.items.filter(
            (item) => item.image || probe.data.probe.platform === "youtube",
          ).length,
          more: !!page.next,
          total: page.total,
        });
      } catch (error) {
        const known = codeSchema.safeParse((error as { code?: string })?.code);
        return Response.json({
          status: "source_error",
          code: known.success ? known.data : "source_error",
        });
      }
    }
    const job = claimSchema.parse(claimed);
    const lease = { p_id: job.id, p_lease: job.lease };
    // kind groups permissions, mode identifies the actual work for this lease.
    const kind = job.mode ?? job.kind;
    let page;
    try {
      page = await readPage(
        {
          platform: job.platform,
          channel: job.channel,
          cursor: job.cursor,
          ...(kind ? { kind } : {}),
          ...(kind === "poll"
            ? { since: job.since ?? undefined, name: job.name || job.channel }
            : {}),
        },
        { youtubeKey },
      );
    } catch (error) {
      const known = codeSchema.safeParse((error as { code?: string })?.code);
      const code = known.success ? known.data : "source_error";
      await rpc("fail_channel_import", {
        ...lease,
        p_error: code,
        p_retryable: !permanent.has(code),
      });
      return Response.json({ status: "source_error", code });
    }
    // A network timeout here is ambiguous. Only the lease holder may commit;
    // the next claim uses the persisted cursor if the transaction succeeded.
    try {
      const accepted = await rpc("finish_channel_page", {
        ...lease,
        p_page: page,
      });
      return Response.json({
        status: accepted === true ? "processed" : "stale",
      });
    } catch {
      await rpc("fail_channel_import", {
        ...lease,
        p_error: "page_commit",
        p_retryable: true,
      });
      return Response.json({ status: "write_error" }, { status: 502 });
    }
  } catch {
    return Response.json({ status: "worker_unavailable" }, { status: 503 });
  }
}
