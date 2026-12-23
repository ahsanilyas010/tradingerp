// tradedesk-mail: emails the "choose a new password" and "confirm your email" links through Resend.
// Pure logic with injected dependencies so it can be tested without Deno or a network.
//
//   { action: "reset", email }   no sign-in needed. The answer is the same whether or not the address has an account.
//   { action: "verify" }         for the signed-in person; the address comes from their login, never from the request.
//
// Security: the database decides who may be emailed and how often (claim_auth_mail). In a project shared with other
// apps, their logins never get a TradeDesk email. The link base comes from the server's settings, never from the
// request, so nobody can make the app send a phishing link.

export interface Env { RESEND_API_KEY?: string; FROM_EMAIL?: string; REPLY_TO?: string; APP_URL?: string }
export interface Deps {
  env: Env;
  claim: (kind: "reset" | "verify", who: { email?: string; userId?: string }) => Promise<{ send: boolean; wait?: string; id?: string; email?: string; token?: string | null }>;
  release: (id: string) => Promise<unknown>;
  recoveryToken: (email: string) => Promise<string>;                 // one-use token from Supabase Auth
  userId: (authHeader: string) => Promise<string | null>;            // null when the login is not valid
  fetch: typeof fetch;
  background?: (p: Promise<unknown>) => void;                        // finish work after the response has gone out
  log?: (...a: unknown[]) => void;
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const NOT_SET_UP = "Email delivery is not set up on the server yet. Please contact us for help.";

function appBase(url?: string): string | null {
  try { const u = new URL(String(url)); return u.protocol === "https:" || u.hostname === "localhost" ? `${u.origin}${u.pathname.replace(/\/+$/, "")}` : null; } catch { return null; }
}

const COPY = {
  reset: { subject: "Choose a new TradeDesk password", title: "Choose a new password", intro: "We received a request to reset the password for your TradeDesk ERP login.", button: "Choose a new password", note: "This link works once and expires soon. If you did not ask for this, you can ignore this email and your password stays the same." },
  verify: { subject: "Confirm your email for TradeDesk", title: "Confirm your email", intro: "Please confirm that this address belongs to you, so we can reach you about your TradeDesk ERP workspace.", button: "Confirm my email", note: "This link expires in 3 days. If you did not create a TradeDesk ERP account, you can ignore this email." },
};
export function buildEmail(kind: "reset" | "verify", link: string) {
  const c = COPY[kind];
  const text = `${c.intro}\n\n${c.button}:\n${link}\n\n${c.note}`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0F172A">
<h2 style="margin:0 0 12px">${c.title}</h2>
<p style="font-size:15px;line-height:1.6;margin:0 0 18px">${c.intro}</p>
<p style="margin:0 0 22px"><a href="${esc(link)}" style="background:#4F46E5;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;display:inline-block">${c.button}</a></p>
<p style="font-size:12px;color:#64748B;line-height:1.6;margin:0">If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${esc(link)}</span></p>
<p style="font-size:12px;color:#94A3B8;margin:18px 0 0">${c.note}</p></div>`;
  return { subject: c.subject, text, html };
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { env } = deps, log = deps.log || (() => {});
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  let body: any; try { body = await req.json(); } catch { return json(400, { error: "Send JSON." }); }
  const kind = body?.action;
  if (kind !== "reset" && kind !== "verify") return json(400, { error: "Unknown action." });
  const base = appBase(env.APP_URL);
  const ready = !!(env.RESEND_API_KEY && env.FROM_EMAIL && base);

  // Claims a slot, then sends. Returns null when the email went out, or a reason that is safe to show.
  const send = async (who: { email?: string; userId?: string }): Promise<string | null> => {
    const slot = await deps.claim(kind, who);
    if (!slot.send) return slot.wait || null;
    try {
      const token = kind === "reset" ? await deps.recoveryToken(slot.email!) : slot.token!;
      const mail = buildEmail(kind, `${base}/#${kind}=${encodeURIComponent(token)}`);
      const r = await deps.fetch("https://api.resend.com/emails", {
        method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: `TradeDesk ERP <${env.FROM_EMAIL}>`, to: [slot.email], ...(env.REPLY_TO ? { reply_to: env.REPLY_TO } : {}), ...mail }),
      });
      if (r.ok) return null;
      log("resend refused", r.status, (await r.text()).slice(0, 300));
    } catch (e) { log("could not send", kind, String(e)); }
    await deps.release(slot.id!).catch(() => {});
    return "The email could not be sent. Please try again in a few minutes.";
  };

  if (kind === "reset") {
    const email = typeof body.email === "string" ? body.email.trim() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return json(400, { error: "Please enter a valid email address." });
    if (!ready) return json(503, { error: NOT_SET_UP });
    // Answer before the work is done, and never say why nothing was sent: neither the reply nor its timing may show
    // whether the address has an account.
    const work = send({ email }).then(why => { if (why) log("reset not sent:", why); }).catch(e => log("reset failed", String(e)));
    if (deps.background) deps.background(work); else await work;
    return json(200, { ok: true });
  }

  const auth = req.headers.get("Authorization") || "";
  const userId = /^Bearer\s+\S+/.test(auth) ? await deps.userId(auth) : null;
  if (!userId) return json(401, { error: "Sign in first." });
  if (!ready) return json(503, { error: NOT_SET_UP });
  const why = await send({ userId });
  return why ? json(429, { error: why }) : json(200, { ok: true });
}
