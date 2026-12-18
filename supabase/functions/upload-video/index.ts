import { serviceRpc } from "../_shared/external-upload.ts";
import { handleUpload } from "./handler.ts";

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const rpc = serviceRpc(
  Deno.env.get("SUPABASE_URL"),
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
);
Deno.serve((request) => handleUpload(request, rpc));
