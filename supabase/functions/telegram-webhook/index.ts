import { serviceRpc } from "../_shared/external-upload.ts";
import { handleTelegram } from "./handler.ts";

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const rpc = serviceRpc(
  Deno.env.get("SUPABASE_URL"),
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
);
const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
Deno.serve((request) => handleTelegram(request, rpc, secret));
