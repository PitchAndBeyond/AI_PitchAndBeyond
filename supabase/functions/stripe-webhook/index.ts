import { webhookHandler } from "./handler.ts";
Deno.serve(webhookHandler());
