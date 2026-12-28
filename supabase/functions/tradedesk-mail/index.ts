// Supabase Edge Function entry point (Deno). See handler.ts for the logic and README for setup.
// Deploy with JWT checking off (--no-verify-jwt): people who forgot their password are signed out. The "verify" action
// checks the caller's login itself.
// Secret: TRADEDESK_RESEND_API_KEY. Optional: TRADEDESK_FROM_EMAIL, TRADEDESK_REPLY_TO, TRADEDESK_APP_URL.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "npm:@supabase/supabase-js@2";
import { handle } from "./handler.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(req => handle(req, {
  env: {
    RESEND_API_KEY: Deno.env.get("TRADEDESK_RESEND_API_KEY"),
    FROM_EMAIL: Deno.env.get("TRADEDESK_FROM_EMAIL") || "tradedesk@assorted.group",
    REPLY_TO: Deno.env.get("TRADEDESK_REPLY_TO") || "hello@assorted.group",
    APP_URL: Deno.env.get("TRADEDESK_APP_URL") || "https://stockroute.assorted.group",
  },
  claim: async (kind, who) => {
    const { data, error } = await admin.rpc("claim_auth_mail", { p_kind: kind, p_email: who.email ?? null, p_user: who.userId ?? null });
    if (error) throw new Error(error.message);
    return data;
  },
  release: async id => { await admin.rpc("release_auth_mail", { p_id: id }); },
  record: async (userId, failure) => {
    const { data, error } = await admin.rpc("tradedesk_record_failure", { p_user: userId, p_failure: failure });
    if (error) throw new Error(error.message);
    return data;
  },
  notMailed: async id => { await admin.rpc("tradedesk_failure_not_mailed", { p_id: id }); },
  recoveryToken: async email => {
    const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
    if (error || !data?.properties?.hashed_token) throw new Error(error?.message || "no recovery token");
    return data.properties.hashed_token;
  },
  userId: async auth => { const { data, error } = await admin.auth.getUser(auth.replace(/^Bearer\s+/i, "")); return error ? null : data.user?.id ?? null; },
  fetch,
  background: p => EdgeRuntime.waitUntil(p),
  log: (...a) => console.error(...a),
}));
