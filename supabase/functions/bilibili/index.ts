import { handleRequest } from "./handler.ts";

declare const Deno: {
  serve(handler: (request: Request) => Promise<Response>): void;
};
Deno.serve(handleRequest);
