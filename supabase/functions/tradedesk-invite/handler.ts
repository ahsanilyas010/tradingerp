// tradedesk-invite: creates (or re-sends) a workspace invitation and emails the link through Resend.
// Pure logic with injected dependencies so it can be tested without Deno or a network.
//
// Security: the caller's own JWT is used for every database call, so the database decides who may invite
// (owner/admin only) and enforces the email limits. The link base comes from the server's settings, never
// from the request, so nobody can make the app send a phishing link.

export interface Env { RESEND_API_KEY?: string; FROM_EMAIL?: string; REPLY_TO?: string; APP_URL?: string }
type DbResult = { data: any; error: { message: string; code?: string } | null };
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<DbResult>;
export interface Deps { env: Env; rpcFor: (authHeader: string) => Rpc; fetch: typeof fetch; log?: (...a: unknown[]) => void }

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const line = (s: unknown) => String(s ?? "").replace(/[\r\n\u0000-\u001f]+/g, " ").trim();
const ROLE_LABEL: Record<string, string> = { admin: "Admin", member: "Staff", accounts: "Accounts", sales: "Sales", storekeeper: "Store keeper", viewer: "Viewer (read-only)" };
const NOT_SET_UP = "Email delivery is not set up on the server yet. Share the invite link instead.";

function appBase(url?: string): string | null {
  try { const u = new URL(String(url)); return u.protocol === "https:" || u.hostname === "localhost" ? `${u.origin}${u.pathname.replace(/\/+$/, "")}` : null; } catch { return null; }
}
const fail = (e: { message: string; code?: string }) => json(e.code === "42501" || /not authorized/i.test(e.message) ? 403 : 400, { error: /not authorized/i.test(e.message) ? "Only the owner or an admin can invite people." : e.message });

export function buildEmail(o: { company: string; inviter: string; role: string; email: string; link: string }) {
  const company = line(o.company), inviter = line(o.inviter), role = ROLE_LABEL[o.role] || o.role;
  const subject = `${inviter} invited you to join ${company} on TradeDesk ERP`.slice(0, 200);
  const text = `${inviter} has invited you to join ${company} on TradeDesk ERP as ${role}.\n\nOpen this link to create your login (it works once, for ${o.email}, and expires in 7 days):\n${o.link}\n\nIf you were not expecting this, you can ignore this email.`;
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0F172A">
<h2 style="margin:0 0 12px">You have been invited to ${esc(company)}</h2>
<p style="font-size:15px;line-height:1.6;margin:0 0 18px"><b>${esc(inviter)}</b> invited you to join <b>${esc(company)}</b> on TradeDesk ERP as <b>${esc(role)}</b>.</p>
<p style="margin:0 0 22px"><a href="${esc(o.link)}" style="background:#4F46E5;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px;display:inline-block">Accept invitation</a></p>
<p style="font-size:12px;color:#64748B;line-height:1.6;margin:0">This link works once, only for ${esc(o.email)}, and expires in 7 days. If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${esc(o.link)}</span></p>
<p style="font-size:12px;color:#94A3B8;margin:18px 0 0">If you were not expecting this, you can ignore this email.</p></div>`;
  return { subject, text, html };
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const { env } = deps, log = deps.log || (() => {});
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Use POST." });
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/.test(auth)) return json(401, { error: "Sign in first." });
  let body: any; try { body = await req.json(); } catch { return json(400, { error: "Send JSON." }); }
  const rpc = deps.rpcFor(auth);

  // 1. the invite: re-send an existing one, or create a new one (the database checks the caller may do so)
  let invite: any;
  if (body && typeof body.invite_id === "string") {
    const t = await rpc("list_team");
    if (t.error) return fail(t.error);
    invite = (t.data?.invites || []).find((i: any) => i.id === body.invite_id);
    if (!invite) return json(404, { error: "That invitation no longer exists." });
  } else {
    if (typeof body?.email !== "string" || typeof body?.role !== "string") return json(400, { error: "Enter an email address and a role." });
    const c = await rpc("create_invite", { p_email: body.email, p_role: body.role });
    if (c.error) return fail(c.error);
    invite = c.data;
  }
  const out = { id: invite.id, email: invite.email, role: invite.role, token: invite.token, expires_at: invite.expires_at };

  // 2. is email set up?
  const base = appBase(env.APP_URL);
  if (!env.RESEND_API_KEY || !env.FROM_EMAIL || !base) return json(200, { invite: out, emailed: false, configured: false, error: NOT_SET_UP });

  // 3. who is inviting whom to what
  const ws = await rpc("my_workspace");
  const company = ws.data?.tenant?.name || "a workspace", inviter = ws.data?.full_name || "A colleague";

  // 4. claim an email slot (rate limits live in the database)
  const claim = await rpc("claim_invite_email", { p_email: out.email });
  if (claim.error) return json(200, { invite: out, emailed: false, configured: true, error: claim.error.message });
  const logId = claim.data;
  // The database client's calls can be awaited but have no .catch(), so a plain try is needed here.
  const release = async () => { try { await rpc("release_invite_email", { p_log: logId }); } catch { /* the slot frees itself later */ } };

  // 5. send
  const mail = buildEmail({ company, inviter, role: out.role, email: out.email, link: `${base}/join#${encodeURIComponent(out.token)}` });
  try {
    const r = await deps.fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `TradeDesk ERP <${line(env.FROM_EMAIL)}>`, to: [out.email], ...(env.REPLY_TO ? { reply_to: line(env.REPLY_TO) } : {}), subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!r.ok) { log("resend refused", r.status, (await r.text()).slice(0, 300)); await release(); return json(200, { invite: out, emailed: false, configured: true, error: "The email service did not accept the message. Share the invite link instead." }); }
  } catch (e) {
    log("resend unreachable", String(e)); await release();
    return json(200, { invite: out, emailed: false, configured: true, error: "Could not reach the email service. Share the invite link instead." });
  }
  return json(200, { invite: out, emailed: true, configured: true });
}
