// Builds the site against the test copy and serves both from one address, as Supabase and Vercel do for the live site.
// The email functions run their real code; only the last step is replaced: instead of going to Resend, each email is
// kept in memory, and the tests read it from /__outbox.
import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { build } from "vite";
import { handle } from "../../supabase/functions/tradedesk-mail/handler.ts";
import { handle as handleInvite } from "../../supabase/functions/tradedesk-invite/handler.ts";
import { handle as handleWelcome } from "../../supabase/functions/tradedesk-welcome/handler.ts";
import { SITE, AUTH, REST, ANON_KEY, SERVICE_KEY, ROOT } from "./env.mjs";

const OUT = join(ROOT, "tests/.site");
process.env.VITE_SUPABASE_URL = SITE; process.env.VITE_SUPABASE_ANON_KEY = ANON_KEY; process.env.VITE_DEMO_MODE = "";
await build({ root: ROOT, logLevel: "warn", build: { outDir: OUT, emptyOutDir: true, chunkSizeWarningLimit: 5000 } });

const outbox = [];
const env = { RESEND_API_KEY: "none", FROM_EMAIL: "tradedesk@example.com", REPLY_TO: "hello@example.com", APP_URL: SITE };
// An address that starts with "refused-" gets the answer the email service gives when it does not accept a message.
const keep = async (_url, init) => {
  const m = JSON.parse(init.body);
  if (m.to[0].startsWith("refused-")) return new Response('{"message":"refused"}', { status: 422 });
  outbox.push(m); return new Response("{}", { status: 200 });
};
const admin = createClient(SITE, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
// The same wiring as supabase/functions/tradedesk-mail/index.ts, which only runs on Supabase.
const mail = req => handle(req, {
  env,
  claim: async (kind, who) => { const { data, error } = await admin.rpc("claim_auth_mail", { p_kind: kind, p_email: who.email ?? null, p_user: who.userId ?? null }); if (error) throw new Error(error.message); return data; },
  release: async id => { await admin.rpc("release_auth_mail", { p_id: id }); },
  recoveryToken: async email => { const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email }); if (error) throw new Error(error.message); return data.properties.hashed_token; },
  userId: async auth => { const { data, error } = await admin.auth.getUser(auth.replace(/^Bearer\s+/i, "")); return error ? null : data.user?.id ?? null; },
  fetch: keep,
  log: (...a) => console.error("tradedesk-mail:", ...a),
});
// Likewise for supabase/functions/tradedesk-invite/index.ts: every database call is made as the person who is signed in.
const invite = req => handleInvite(req, {
  env, fetch: keep, log: (...a) => console.error("tradedesk-invite:", ...a),
  rpcFor: authorization => { const c = createClient(SITE, ANON_KEY, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } }); return (fn, args) => c.rpc(fn, args); },
});
const welcome = req => handleWelcome(req, {
  env, fetch: keep, log: (...a) => console.error("tradedesk-welcome:", ...a),
  rpcFor: authorization => { const c = createClient(SITE, ANON_KEY, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } }); return (fn, args) => c.rpc(fn, args); },
});
const FUNCTIONS = { "/functions/v1/tradedesk-mail": mail, "/functions/v1/tradedesk-invite": invite, "/functions/v1/tradedesk-welcome": welcome };

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const proxy = (req, res, target) => {
  const up = http.request(target, { method: req.method, headers: { ...req.headers, host: new URL(target).host } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", e => { res.writeHead(502); res.end(e.message); });
  req.pipe(up);
};
const read = async req => { const parts = []; for await (const c of req) parts.push(c); return Buffer.concat(parts); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, SITE);
  if (url.pathname.startsWith("/auth/v1/")) return proxy(req, res, AUTH + req.url.slice("/auth/v1".length));
  if (url.pathname.startsWith("/rest/v1/")) return proxy(req, res, REST + req.url.slice("/rest/v1".length));
  if (FUNCTIONS[url.pathname]) {
    const hasBody = !["GET", "HEAD"].includes(req.method);
    const r = await FUNCTIONS[url.pathname](new Request(url, { method: req.method, headers: { authorization: req.headers.authorization || "", "content-type": "application/json" }, body: hasBody ? await read(req) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(await r.text());
  }
  if (url.pathname.startsWith("/functions/")) { res.writeHead(404, { "Content-Type": "application/json" }); return res.end('{"code":"NOT_FOUND"}'); }
  if (url.pathname === "/__outbox") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(outbox.filter(m => m.to[0] === url.searchParams.get("to")))); }
  const path = join(OUT, normalize(decodeURIComponent(url.pathname)));
  const file = path.startsWith(OUT) && existsSync(path) && statSync(path).isFile() ? path : join(OUT, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }); res.end(readFileSync(file));
}).listen(Number(new URL(SITE).port), () => console.log(`Test site on ${SITE}`));
