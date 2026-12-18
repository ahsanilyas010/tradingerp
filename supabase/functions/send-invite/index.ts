// Supabase Edge Function entry point (Deno). See handler.ts for the logic and README for setup.
// Secrets: RESEND_API_KEY, FROM_EMAIL (a sender on a domain verified in Resend), APP_URL (your deployed app address).
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by Supabase automatically.
import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";

Deno.serve(req => handle(req, {
  env: { RESEND_API_KEY: Deno.env.get("RESEND_API_KEY"), FROM_EMAIL: Deno.env.get("FROM_EMAIL"), APP_URL: Deno.env.get("APP_URL") },
  fetch,
  log: (...a) => console.error(...a),
  rpcFor: auth => {
    // Act as the signed-in caller, so row-level security and permission checks apply to them.
    const c = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    return (fn, args) => c.rpc(fn, args) as any;
  },
}));
