import { runWorker } from "./worker.ts";

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response>): void;
};
const project = Deno.env.get("SUPABASE_URL");
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const youtubeKey = Deno.env.get("YOUTUBE_API_KEY");

async function rpc(name: string, params: Record<string, unknown>) {
  if (!project || !service) throw new Error("Worker configuration missing");
  const response = await fetch(new URL("/rest/v1/rpc/" + name, project), {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: {
      "Content-Type": "application/json",
      apikey: service,
      Authorization: "Bearer " + service,
    },
    body: JSON.stringify(params),
  });
  if (!response.ok) throw new Error("Database RPC failed");
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
Deno.serve((req) => runWorker(req, rpc, youtubeKey));
