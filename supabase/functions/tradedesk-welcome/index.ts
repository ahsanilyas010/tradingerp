// Supabase Edge Function entry point (Deno). See handler.ts for the logic and README for setup.
// It shares its settings with tradedesk-mail and tradedesk-invite. Secret: TRADEDESK_RESEND_API_KEY. Optional:
// TRADEDESK_FROM_EMAIL, TRADEDESK_REPLY_TO, TRADEDESK_APP_URL.
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by Supabase automatically.
import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";

Deno.serve(req => handle(req, {
  env: {
    RESEND_API_KEY: Deno.env.get("TRADEDESK_RESEND_API_KEY"),
    FROM_EMAIL: Deno.env.get("TRADEDESK_FROM_EMAIL") || "tradedesk@assorted.group",
    REPLY_TO: Deno.env.get("TRADEDESK_REPLY_TO") || "hello@assorted.group",
    APP_URL: Deno.env.get("TRADEDESK_APP_URL") || "https://tradedesk.assorted.group",
  },
  fetch,
  log: (...a) => console.error(...a),
  rpcFor: auth => {
    // Act as the signed-in caller: the database refuses everyone who is not a founder.
    const c = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    return (fn, args) => c.rpc(fn, args) as any;
  },
}));
