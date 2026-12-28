// tradedesk-mail: emails the "choose a new password" and "confirm your email" links through Resend, and tells the people
// who run TradeDesk when a part of it fails.
// Pure logic with injected dependencies so it can be tested without Deno or a network.
//
//   { action: "reset", email }   no sign-in needed. The answer is the same whether or not the address has an account.
//   { action: "verify" }         for the signed-in person; the address comes from their login, never from the request.
//   { action: "failure", … }     no sign-in needed. The database counts it and decides whether an email is due, and to whom.
//
// Security: the database decides who may be emailed and how often (claim_auth_mail). In a project shared with other
// apps, their logins never get a TradeDesk email. The link base comes from the server's settings, never from the
// request, so nobody can make the app send a phishing link.

import { CODE, KIND, NAME, SENTENCE, whole } from "./words.js";

export interface Env { RESEND_API_KEY?: string; FROM_EMAIL?: string; REPLY_TO?: string; APP_URL?: string }
export interface Deps {
  env: Env;
  claim: (kind: "reset" | "verify", who: { email?: string; userId?: string }) => Promise<{ send: boolean; wait?: string; id?: string; email?: string; token?: string | null }>;
  release: (id: string) => Promise<unknown>;
  record: (userId: string | null, failure: Record<string, string>) => Promise<{ id: string; mail_to: string[] | null; business: string | null }>;
  notMailed: (id: string) => Promise<unknown>;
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

/** A failure report as it is kept (words.js), or null when it is not one. Whatever has a form we do not know is left out. */
export function readReport(body: Record<string, unknown>): Record<string, string> | null {
  const text = (key: string) => (typeof body[key] === "string" ? (body[key] as string).slice(0, 500) : "");
  const kept = (said: string, form: string) => (whole(form).test(said) ? said : "");
  const [kind, sentence = ""] = text("error").split(": ", 2);
  const report = {
    part: kept(text("part"), "screen|workspace|page|action|saving|opening|form \\w{1,30}"), screen: kept(text("screen"), NAME),
    error: kept(kind, `${KIND}(?: ${CODE})?`) && kind + (kept(sentence, SENTENCE) && `: ${sentence}`),
    place: text("place").split(" ").filter(at => kept(at, "in|[\\w-]{1,60}\\.js:\\d{1,7}:\\d{1,7}")).slice(0, 8).join(" "), version: kept(text("version"), "[0-9a-f]{7}"),
    browser: kept(text("browser"), "(?:(?:Edge|Opera|Samsung Internet|Firefox|Chrome|Safari) \\d{0,4}(?:, |$))?(?:Android|iPhone|iPad|Windows|Mac|Linux)?"), edition: kept(text("edition"), NAME),
  };
  return report.part && report.screen && report.error ? report : null;
}

const HAPPENED: Record<string, (screen: string) => string> = {
  screen: s => `The "${s}" screen stopped working`, form: s => `A form on the "${s}" screen stopped working`,
  action: s => `Something on the "${s}" screen failed, and the person may not have seen a message`,
  saving: () => "Changes could not be saved", opening: () => "The workspace could not be opened",
};
export function failureCopy(failure: Record<string, string>, business?: string | null) {
  // A business picks its own name. It stands in quotes, without anything that could end them, start a line or make a link.
  const who = business ? `"${[...business.replace(/[^\p{L}\p{M}\p{N}&'(),-]+/gu, " ").trim()].slice(0, 60).join("")}"` : "a visitor who was not signed in";
  const what = `${(HAPPENED[failure.part.split(" ")[0]] || (() => "The whole page stopped working"))(failure.screen)} for ${who}`;
  return { subject: `TradeDesk: ${what}`, title: "Something in TradeDesk failed", intro: `${what}.`, button: "See the details", note: "\"Copy details\" on the founder dashboard gives you what the person who repairs it needs to know. You get one email a day for the same failure while it goes on, and at most six a day in all." };
}

type Copy = { subject: string; title: string; intro: string; button: string; note: string };
export function buildEmail(c: Copy, link: string) {
  const text = `${c.intro}\n\n${c.button}:\n${link}\n\n${c.note}`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0F172A">
<h2 style="margin:0 0 12px">${c.title}</h2>
<p style="font-size:15px;line-height:1.6;margin:0 0 18px">${esc(c.intro)}</p>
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
  const kind: "reset" | "verify" | "failure" = body?.action;
  if (kind !== "reset" && kind !== "verify" && kind !== "failure") return json(400, { error: "Unknown action." });
  const base = appBase(env.APP_URL);
  const ready = !!(env.RESEND_API_KEY && env.FROM_EMAIL && base);
  const auth = req.headers.get("Authorization") || "";
  const signedIn = async () => (/^Bearer\s+\S+/.test(auth) ? await deps.userId(auth) : null);
  const deliver = async (to: string[], mail: ReturnType<typeof buildEmail>): Promise<boolean> => {
    const r = await deps.fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `TradeDesk ERP <${env.FROM_EMAIL}>`, to, ...(env.REPLY_TO ? { reply_to: env.REPLY_TO } : {}), ...mail }),
    });
    if (!r.ok) log("resend refused", r.status, (await r.text()).slice(0, 300));
    return r.ok;
  };

  if (kind === "failure") {
    const failure = readReport(body);
    if (!failure) return json(400, { error: "Not a failure report." });
    const row = await signedIn().then(user => deps.record(user, failure)).catch(e => { log("could not record a failure", String(e)); return null; });
    if (!row) return json(503, { error: "Not recorded." });
    if (row.mail_to?.length) {
      const alarm = async () => {
        const sent = ready && await deliver(row.mail_to!, buildEmail(failureCopy(failure, row.business), `${base}/founder`)).catch(e => { log("could not send the alarm", String(e)); return false; });
        if (!sent) await deps.notMailed(row.id);                            // the next report of it tries again
      };
      const work = alarm().catch(e => log("alarm failed", String(e)));
      if (deps.background) deps.background(work); else await work;
    }
    return json(200, { ok: true });
  }

  // Claims a slot, then sends. Returns null when the email went out, or a reason that is safe to show.
  const send = async (who: { email?: string; userId?: string }): Promise<string | null> => {
    const slot = await deps.claim(kind, who);
    if (!slot.send) return slot.wait || null;
    try {
      const token = kind === "reset" ? await deps.recoveryToken(slot.email!) : slot.token!;
      if (await deliver([slot.email!], buildEmail(COPY[kind], `${base}/#${kind}=${encodeURIComponent(token)}`))) return null;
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

  const userId = await signedIn();
  if (!userId) return json(401, { error: "Sign in first." });
  if (!ready) return json(503, { error: NOT_SET_UP });
  const why = await send({ userId });
  return why ? json(429, { error: why }) : json(200, { ok: true });
}
