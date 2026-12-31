// tradedesk-welcome: the welcome email a founder sends to one customer from the founder dashboard, through Resend.
// Pure logic with injected dependencies so it can be tested without Deno or a network.
//
//   { action: "preview", tenant }    who it would go to and the exact words. Sends nothing.
//   { action: "send", tenant, to }   sends it. "to" is the address the founder saw in the preview.
//
// Security: every database call is made with the caller's own login, and the database refuses anyone who is not a founder.
// The words, the recipient and the link come from the server, never from the request. Nothing else calls this: there is
// no automatic email on sign-up.

export interface Env { RESEND_API_KEY?: string; FROM_EMAIL?: string; REPLY_TO?: string; APP_URL?: string }
type DbResult = { data: any; error: { message: string; code?: string } | null };
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<DbResult>;
export interface Deps { env: Env; rpcFor: (authHeader: string) => Rpc; fetch: typeof fetch; log?: (...a: unknown[]) => void }
export interface Info { company: string; edition: string; status: string; trial_ends_at: string; open: boolean; owner_name: string | null; email: string; email_verified: boolean; samples: boolean; whatsapp: string | null; sent_at: string | null }

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const line = (s: unknown) => String(s ?? "").replace(/[\r\n\u0000-\u001f]+/g, " ").trim();
const WHATSAPP = "923422221633";      // the same as in src/lib/site.js, until the founder saves another number
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (iso: string) => { const d = new Date(iso); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const phone = (n: string) => `+${n}`.replace(/^\+92(\d{3})(\d{7})$/, "+92 $1 $2");

function appBase(url?: string): string | null {
  try { const u = new URL(String(url)); return u.protocol === "https:" || u.hostname === "localhost" ? `${u.origin}${u.pathname.replace(/\/+$/, "")}` : null; } catch { return null; }
}

// The first steps, by the names the screens have in that edition's menu (src/data/profiles.js, src/verticals).
const CUSTOMERS: Record<string, string> = { distribution: "Stores", wholesale: "Buyers", exporter: "Buyers", services: "Clients", automotive: "OEMs & Aftermarket" };
export function steps(edition: string): [string, string][] {
  return [
    ["Company Settings", "add your company details, currency and taxes."],
    ...(edition === "manufacturing" ? [["Products", "add what you make and the raw materials you use."], ["Bills of Material", "list what goes into each product."]] as [string, string][]
      : edition === "distribution" ? [] : [["Products", "add what you sell."]] as [string, string][]),
    [CUSTOMERS[edition] || "Customers", "add the businesses you sell to."],
    ["Invoices", "create your first invoice."],
  ];
}

export function buildEmail(i: Info, base: string) {
  const company = line(i.company), first = line(i.owner_name).split(" ")[0], wa = /^\d{8,15}$/.test(i.whatsapp || "") ? i.whatsapp! : WHATSAPP;
  const link = `${base}/app/dashboard`, list = steps(i.edition);
  const hello = first ? `Hi ${first},` : "Hello,";
  const intro = `Welcome to TradeDesk. The ${company} workspace is ready for your own records.`;
  const samples = i.samples ? "It still has made-up sample records in it. Press \"Clear sample data\" on the dashboard before you add your own." : "";
  const trial = i.status === "trial" ? `The last day of your free trial is ${day(i.trial_ends_at)}. After that the workspace is locked until we agree a plan. Your data is not deleted.` : "";
  const confirm = i.email_verified ? "" : "Your email address is not confirmed yet. When you sign in, choose \"Send the link\" in the reminder and open the link we send you.";
  const help = `If you need help with any step, reply to this email or message us on WhatsApp at ${phone(wa)}.`;
  const text = [hello, intro, samples, `A simple way to start:\n${list.map(([n, w], k) => `${k + 1}. ${n}: ${w}`).join("\n")}`, `Open TradeDesk:\n${link}`, trial, confirm, help, "The TradeDesk team"].filter(Boolean).join("\n\n");
  const p = (s: string) => (s ? `<p style="font-size:15px;line-height:1.6;margin:0 0 16px">${esc(s)}</p>\n` : "");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0F172A">
${p(hello)}${p(intro)}${p(samples)}<p style="font-size:15px;line-height:1.6;margin:0 0 6px">A simple way to start:</p>
<ol style="font-size:15px;line-height:1.6;margin:0 0 20px;padding-left:22px">${list.map(([n, w]) => `<li><b>${esc(n)}:</b> ${esc(w)}</li>`).join("")}</ol>
<p style="margin:0 0 22px"><a href="${esc(link)}" style="background:#4F46E5;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;display:inline-block">Open TradeDesk</a></p>
${p(trial)}${p(confirm)}${p(help)}${p("The TradeDesk team")}</div>`;
  return { subject: `Welcome to TradeDesk, ${company}`.slice(0, 200), text, html };
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { env } = deps, log = deps.log || (() => {});
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/.test(auth)) return json(401, { error: "Sign in first." });
  let body: any; try { body = await req.json(); } catch { return json(400, { error: "Send JSON." }); }
  if (body?.action !== "preview" && body?.action !== "send") return json(400, { error: "Unknown action." });
  if (!/^[0-9a-f-]{36}$/i.test(String(body.tenant))) return json(400, { error: "Choose a customer." });
  const rpc = deps.rpcFor(auth);

  const found = await rpc("founder_welcome_info", { p_tenant: body.tenant });
  if (found.error) return found.error.code === "42501" ? json(403, { error: "Only a founder can send this email." }) : json(400, { error: found.error.message });
  const info: Info | null = found.data;
  if (!info) return json(404, { error: "This customer has no owner to write to." });
  if (!info.open) return json(400, { error: "This workspace is locked, so a welcome email would not make sense. Extend the trial or set it to active first." });

  const base = appBase(env.APP_URL);
  if (!env.RESEND_API_KEY || !env.FROM_EMAIL || !base) return json(503, { error: "Email delivery is not set up on the server yet." });
  const mail = buildEmail(info, base), from = `TradeDesk ERP <${line(env.FROM_EMAIL)}>`, reply = line(env.REPLY_TO);
  if (body.action === "preview") return json(200, { from, to: info.email, reply_to: reply || null, subject: mail.subject, text: mail.text, sent_at: info.sent_at });

  const claim = await rpc("claim_welcome_email", { p_tenant: body.tenant, p_email: String(body.to || "") });
  if (claim.error) return json(409, { error: claim.error.message });
  let answered = false;
  try {
    const r = await deps.fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [info.email], ...(reply ? { reply_to: reply } : {}), ...mail }),
    });
    answered = true;
    if (r.ok) return json(200, { sent: true, to: info.email });
    log("resend refused", r.status, (await r.text()).slice(0, 300));
  } catch (e) { log("could not send the welcome email", String(e)); }
  // Without an answer the email may have gone out all the same, so the 24 hours stay in place and nobody gets it twice.
  if (!answered) return json(502, { error: "The email service did not answer, so the email may or may not have gone out. Ask the customer before you send it again." });
  try { await rpc("release_welcome_email", { p_id: claim.data }); } catch { /* it can be sent again after 24 hours */ }
  return json(502, { error: "The email service did not accept the message. Nothing was sent." });
}
