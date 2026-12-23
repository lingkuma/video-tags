import { serviceRpc } from "../_shared/external-upload.ts";
import { runClassifier } from "./worker.ts";

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const rpc = serviceRpc(
  Deno.env.get("SUPABASE_URL"),
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
);
const key = Deno.env.get("VIDEO_AI_API_KEY")?.trim();
Deno.serve((request) => runClassifier(request, rpc, key));
