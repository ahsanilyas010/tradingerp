// Team: invite colleagues, see who has access, change roles, remove people.
// Roles (see lib/access.js): owner (the person who registered), admin (manages the team), and staff, accounts,
// sales, store keeper, viewer, which differ in the screens they can open.
import { useState, useEffect, useCallback } from "react";
import { Copy, Mail, MessageCircle } from "lucide-react";
import { G, Inp, Sel, Btn, TblWrap } from "../apt/AptCrm.jsx";
import { Card, Stat, Grid, Pill } from "../verticals/shared.jsx";
import { getRuntime } from "../lib/runtime.js";
import { ROLES, ASSIGNABLE, CATEGORIES } from "../lib/access.js";
import { useSite } from "../lib/site.js";

const ROLE_C = { owner: [G.purple, "#F3E5F5"], admin: [G.blue, G.sky], accounts: [G.mid, G.pale], sales: [G.amber, "#FFF4E5"], storekeeper: [G.dark, G.pale], viewer: [G.muted, "#EEF2F3"], member: [G.muted, "#EEF2F3"] };
const ago = d => { if (!d) return "never"; const h = (Date.now() - new Date(d).getTime()) / 3600e3; return h < 1 ? "just now" : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`; };
const inviteLink = token => `${window.location.origin}/join#${token}`;
const RolePill = ({ r }) => <Pill text={ROLES[r]?.label || r} color={ROLE_C[r]?.[0]} bg={ROLE_C[r]?.[1]} />;

export default function TeamPage({ ctx }) {
  const { backend } = getRuntime(), { teamLimit } = useSite();
  const [team, setTeam] = useState(null); const [err, setErr] = useState("");
  const [email, setEmail] = useState(""); const [role, setRole] = useState("member"); const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null);                    // the invite just created
  const load = useCallback(async () => { try { setTeam(await backend.listTeam()); setErr(""); } catch (e) { setErr(e.message); } }, [backend]);
  useEffect(() => { load(); }, [load]);

  const isOwner = team?.role === "owner", canManage = isOwner || team?.role === "admin";
  const act = async (fn, ok) => { try { await fn(); if (ok) ctx.notify(ok); await load(); } catch (e) { ctx.notify(e.message, "err"); } };
  const invite = async e => {
    e.preventDefault(); setBusy(true); setFresh(null);
    try { const r = await backend.inviteAndSend(email, role); setFresh({ ...r.invite, emailed: r.emailed, mailError: r.error }); setEmail(""); await load(); } catch (x) { ctx.notify(x.message, "err"); } finally { setBusy(false); }
  };
  const resend = async i => { try { const r = await backend.resendInvite(i.id); ctx.notify(r.emailed ? `✅ Email sent to ${i.email}` : `Email not sent: ${r.error}`, r.emailed ? "ok" : "err"); await load(); } catch (e) { ctx.notify(e.message, "err"); } };
  const copy = async link => { try { await navigator.clipboard.writeText(link); ctx.notify("✅ Invite link copied"); } catch { window.prompt("Copy this invite link:", link); } };
  const msg = (inv, company) => `You have been invited to join ${company} on TradeDesk ERP as ${inv.role}. Open this link to create your login (it works once, for ${inv.email}): ${inviteLink(inv.token)}`;

  if (err && !team) return <Card title="Team"><div style={{ padding: 18, fontSize: 12, color: G.red }}>Could not load the team: {err}</div></Card>;
  if (!team) return <div style={{ padding: 30, textAlign: "center", color: G.muted }}>Loading team…</div>;
  const company = ctx.company?.name || "our workspace";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Grid cols={4} mb={0}>
        <Stat l="People with access" v={team.members.length} sub={`limit ${teamLimit} per workspace`} c={G.dark} />
        <Stat l="Owner + admins" v={team.members.filter(m => m.role === "owner" || m.role === "admin").length} sub="full access" c={G.blue} />
        <Stat l="Pending invites" v={team.invites.length} c={G.amber} />
        <Stat l="Your role" v={ROLES[team.role]?.label || team.role} sub={ROLES[team.role]?.desc} c={G.purple} />
      </Grid>

      {canManage && <Card title="Invite a colleague" color={G.blue}>
        <form onSubmit={invite} style={{ padding: 14 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <Inp label="Their work email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.com" style={{ flex: "1 1 240px" }} />
            <Sel label="Role" value={role} onChange={e => setRole(e.target.value)} style={{ width: 170 }}>{ASSIGNABLE.filter(r => isOwner || r !== "admin").map(r => <option key={r} value={r}>{ROLES[r].label}</option>)}</Sel>
            <Btn disabled={busy || !email}>{busy ? "Creating…" : "Create invite link"}</Btn>
          </div>
          <div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>{ROLES[role]?.desc}. Admins can invite, remove and change the role of non-admins; only the owner can add or change admins. We email the invitation; you can also copy the link and share it yourself.</div>
          {fresh && <div style={{ background: G.pale, border: `1.5px solid ${G.border}`, borderRadius: 10, padding: 12, marginTop: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Invite ready for {fresh.email} ({ROLES[fresh.role]?.label || fresh.role})</div>
            <div role="status" style={{ fontSize: 11, fontWeight: 700, marginBottom: 8, color: fresh.emailed ? G.mid : G.amber }}>{fresh.emailed ? `✓ Email sent to ${fresh.email}` : `Email not sent: ${fresh.mailError || "unknown reason"}`}</div>
            <input readOnly value={inviteLink(fresh.token)} onFocus={e => e.target.select()} style={{ width: "100%", boxSizing: "border-box", border: `1.5px solid ${G.border}`, borderRadius: 8, padding: "8px 10px", fontSize: 12, background: G.white }} />
            <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              <Btn sm type="button" onClick={() => copy(inviteLink(fresh.token))}><span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Copy size={12} /> Copy link</span></Btn>
              <a href={`https://wa.me/?text=${encodeURIComponent(msg(fresh, company))}`} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}><Btn sm v="secondary"><span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><MessageCircle size={12} /> WhatsApp</span></Btn></a>
              <a href={`mailto:${fresh.email}?subject=${encodeURIComponent(`Join ${company} on TradeDesk ERP`)}&body=${encodeURIComponent(msg(fresh, company))}`} style={{ textDecoration: "none" }}><Btn sm v="secondary"><span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Mail size={12} /> Email</span></Btn></a>
            </div>
            <div style={{ fontSize: 10, color: G.muted, marginTop: 6 }}>Works once, only for {fresh.email}, and expires in 7 days.</div>
          </div>}
        </form>
      </Card>}

      <Card title={`Team (${team.members.length})`}>
        <TblWrap compact heads={["Person", "Role", "Joined", "Last active", ""]} rows={team.members.map(m => {
          const self = m.user_id === team.me;
          const canRemove = !self && m.role !== "owner" && (isOwner || (team.role === "admin" && m.role !== "admin"));
          return [
            <div><b style={{ fontSize: 12 }}>{m.full_name || m.email}{self && <span style={{ color: G.muted, fontWeight: 500 }}> (you)</span>}</b><div style={{ fontSize: 10, color: G.muted }}>{m.email}</div></div>,
            canManage && m.role !== "owner" && (isOwner || m.role !== "admin") ? <select aria-label={`Role for ${m.email}`} value={m.role} onChange={e => act(() => backend.setMemberRole(m.user_id, e.target.value), "✅ Role updated")} style={{ border: `1.5px solid ${G.border}`, borderRadius: 7, padding: "4px 6px", fontSize: 11, background: G.bg }}>{ASSIGNABLE.filter(r => isOwner || r !== "admin").map(r => <option key={r} value={r}>{ROLES[r].label}</option>)}</select> : <RolePill r={m.role} />,
            <span style={{ fontSize: 10, color: G.muted }}>{String(m.created_at).slice(0, 10)}</span>,
            <span style={{ fontSize: 11 }}>{ago(m.last_seen_at)}</span>,
            canRemove ? <Btn sm v="danger" onClick={() => window.confirm(`Remove ${m.full_name || m.email}? They will lose access immediately.`) && act(() => backend.removeMember(m.user_id), "Removed")}>Remove</Btn> : null,
          ];
        })} />
      </Card>

      {canManage && team.invites.length > 0 && <Card title={`Pending invites (${team.invites.length})`} color={G.amber}>
        <TblWrap compact heads={["Email", "Role", "Emailed", "Expires", ""]} rows={team.invites.map(i => [
          <b style={{ fontSize: 12 }}>{i.email}</b>, <RolePill r={i.role} />, <span style={{ fontSize: 10, color: i.emailed_at ? G.mid : G.muted }}>{i.emailed_at ? ago(i.emailed_at) : "not emailed"}</span>, <span style={{ fontSize: 10, color: G.muted }}>{String(i.expires_at).slice(0, 10)}</span>,
          <div style={{ display: "flex", gap: 6 }}><Btn sm v="secondary" onClick={() => resend(i)}>{i.emailed_at ? "Resend email" : "Send email"}</Btn><Btn sm v="secondary" onClick={() => copy(inviteLink(i.token))}>Copy link</Btn><Btn sm v="danger" onClick={() => act(() => backend.revokeInvite(i.id), "Invite cancelled")}>Cancel</Btn></div>,
        ])} />
      </Card>}
      <Card title="What each role can open" color={G.purple}>
        <TblWrap compact heads={["Area", ...Object.values(ROLES).map(r => r.label)]} rows={Object.entries(CATEGORIES).map(([k, c]) => [
          <div><b style={{ fontSize: 11 }}>{c.label}</b><div style={{ fontSize: 9, color: G.muted, maxWidth: 260, whiteSpace: "normal" }}>{c.eg}</div></div>,
          ...Object.values(ROLES).map(r => <span style={{ fontSize: 13, color: r.cats.includes(k) ? G.mid : "#ccc", fontWeight: 800 }}>{r.cats.includes(k) ? "✓" : "—"}</span>),
        ])} />
        <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted, lineHeight: 1.6 }}>Roles decide which screens and dashboard figures a person sees. They are not a security wall: everyone in a workspace can technically load that business's data, so only invite people you trust with it. Viewers cannot change anything.</div>
      </Card>
      {!canManage && <div style={{ fontSize: 11, color: G.muted }}>Only the owner and admins can invite or remove people.</div>}
    </div>
  );
}
