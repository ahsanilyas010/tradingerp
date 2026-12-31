// Founder dashboard: every customer workspace, who is using what, and the controls to manage them.
// Only reachable by accounts listed in platform_admins; the data comes from founder_overview() which
// the database refuses to anyone else.
import { useState, useEffect, useMemo, useCallback } from "react";
import { RefreshCw, LogOut, Building2, Users, TrendingUp, Clock, AlertTriangle, Mail, MessageCircle, Download, Rocket, Send } from "lucide-react";
import { G, Btn, Sel, Modal, TblWrap } from "../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill } from "../verticals/shared.jsx";
import { VERTICAL_LIST } from "../verticals/index.js";
import { applyTheme } from "../lib/theme.js";
import { fmt } from "../lib/config.js";
import { readPlans } from "../lib/site.js";
import SiteSettings from "./SiteSettings.jsx";
import Welcome from "./Welcome.jsx";

const DAY = 864e5;
const STATUSES = ["trial", "active", "suspended", "cancelled"];
const ST = { trial: [G.blue, G.sky], active: [G.mid, G.pale], suspended: [G.amber, "#FFF4E5"], cancelled: [G.muted, "#EEF2F3"] };
const edLabel = Object.fromEntries(VERTICAL_LIST.map(v => [v.key, v.label]));
const edTitle = Object.fromEntries(VERTICAL_LIST.map(v => [v.key, v.title]));

const daysLeft = t => Math.ceil((new Date(t).getTime() - Date.now()) / DAY);
const ago = d => { if (!d) return "never"; const h = (Date.now() - new Date(d).getTime()) / 3600e3; return h < 1 ? "just now" : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`; };
const day = d => (d ? String(d).slice(0, 10) : "—");
const isOpenTrial = t => t.status === "trial" && daysLeft(t.trial_ends_at) > 0;
// What needs the founder's attention, and why.
export function attention(t) {
  const out = [];
  if (t.status === "trial") { const d = daysLeft(t.trial_ends_at); if (d <= 0) out.push(["Trial ended", G.red]); else if (d <= 3) out.push([`Trial ends in ${d}d`, G.amber]); }
  const idle = t.last_seen_at ? (Date.now() - new Date(t.last_seen_at).getTime()) / DAY : 999;
  if (t.status === "active" && idle > 14) out.push([`Inactive ${idle > 900 ? "" : Math.round(idle) + "d"}`.trim(), G.red]);
  if (t.status === "trial" && idle > 3 && daysLeft(t.trial_ends_at) > 0) out.push(["Not logged in", G.amber]);
  return out;
}
const StatusPill = ({ t }) => { const [c, b] = ST[t.status] || [G.dark, G.pale]; return <Pill text={t.status === "trial" ? (daysLeft(t.trial_ends_at) > 0 ? `trial · ${daysLeft(t.trial_ends_at)}d left` : "trial ended") : t.status} color={c} bg={b} />; };

const HBars = ({ rows, color = G.dark }) => { const max = Math.max(1, ...rows.map(r => r[1])); return <div>{rows.map(([k, v]) => <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><span style={{ width: 98, fontSize: 11, color: G.muted, fontWeight: 600, flexShrink: 0 }}>{k}</span><div style={{ flex: 1, height: 14, background: G.pale, borderRadius: 4 }}><div style={{ width: `${v / max * 100}%`, height: "100%", background: color, borderRadius: 4, minWidth: v ? 3 : 0 }} /></div><b style={{ fontSize: 11, width: 24, textAlign: "right" }}>{v}</b></div>)}</div>; };

export default function Founder({ backend, ws, tab, onTab, onSignOut, onWorkspace }) {
  useState(() => applyTheme("founder"));
  const [data, setData] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(""); const [fs, setFs] = useState("All"); const [fe, setFe] = useState("All"); const [sort, setSort] = useState("created"); const [sel, setSel] = useState(null);
  const load = useCallback(async () => { setBusy(true); setErr(""); try { setData(await backend.founderOverview()); } catch (e) { setErr(e.message); } finally { setBusy(false); } }, [backend]);
  useEffect(() => { load(); }, [load]);

  const [settings, setSettings] = useState(null); const [settingsErr, setSettingsErr] = useState("");
  useEffect(() => { backend.founderSiteSettings().then(setSettings, e => setSettingsErr(e.message)); }, [backend]);

  const tenants = data?.tenants || [], members = data?.members || [];
  const plans = useMemo(() => readPlans(settings?.private.plans), [settings]);
  const planName = id => (id === "trial" ? "trial" : plans.find(p => p.id === id)?.name || id);
  const stats = useMemo(() => {
    const paying = tenants.filter(t => t.status === "active" && t.plan !== "trial");
    const weeks = Array.from({ length: 12 }, (_, i) => { const end = Date.now() - (11 - i) * 7 * DAY; return { k: new Date(end).toISOString().slice(5, 10), v: tenants.filter(t => { const c = new Date(t.created_at).getTime(); return c > end - 7 * DAY && c <= end; }).length }; });
    return { total: tenants.length, paying: paying.length, trials: tenants.filter(isOpenTrial).length, expiring: tenants.filter(t => isOpenTrial(t) && daysLeft(t.trial_ends_at) <= 3).length, mrr: paying.reduce((s, t) => s + (plans.find(p => p.id === t.plan)?.price || 0), 0), new30: tenants.filter(t => Date.now() - new Date(t.created_at).getTime() < 30 * DAY).length, blocked: tenants.filter(t => t.status === "suspended" || t.status === "cancelled").length, users: members.length, weeks, active7: tenants.filter(t => t.last_seen_at && Date.now() - new Date(t.last_seen_at).getTime() < 7 * DAY).length, convRate: tenants.length ? Math.round(tenants.filter(t => t.status === "active" && t.plan !== "trial").length / tenants.length * 100) : 0 };
  }, [tenants, members, plans]);
  const byEdition = VERTICAL_LIST.map(v => [v.label, tenants.filter(t => t.edition === v.key).length]).sort((a, b) => b[1] - a[1]);
  const needs = tenants.map(t => ({ t, why: attention(t) })).filter(x => x.why.length).slice(0, 7);

  const rows = tenants.filter(t => (fs === "All" || t.status === fs) && (fe === "All" || t.edition === fe) && (!q || `${t.name} ${t.owner_email || ""} ${t.owner_name || ""} ${t.phone || ""}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "active" ? String(b.last_seen_at || "").localeCompare(String(a.last_seen_at || "")) : sort === "usage" ? b.invoices - a.invoices : String(b.created_at).localeCompare(String(a.created_at)));
  const csv = () => { const cols = ["name", "edition", "plan", "status", "owner_name", "owner_email", "phone", "members", "invoices", "customers", "created_at", "last_seen_at", "trial_ends_at"]; const esc = v => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; /* a leading = + - @ would run as a spreadsheet formula */ const blob = new Blob([[cols.join(","), ...rows.map(r => cols.map(c => esc(r[c])).join(","))].join("\n")], { type: "text/csv" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "tradedesk_customers.csv"; a.click(); URL.revokeObjectURL(a.href); };
  const live = sel ? tenants.find(t => t.id === sel) : null;

  return (
    <div style={{ minHeight: "100vh", background: G.bg, fontFamily: "'DM Sans',system-ui,sans-serif", color: G.ink }}>
      <div style={{ background: `linear-gradient(120deg,${G.sidebar},${G.sidebar2})`, color: "#fff", padding: "12px 22px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 9, fontWeight: 800 }}><span style={{ width: 30, height: 30, borderRadius: 9, background: `linear-gradient(135deg,${G.dark},${G.accent})`, display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Rocket size={16} /></span>TradeDesk <span style={{ opacity: 0.6, fontWeight: 600 }}>Founder</span></div>
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 12, opacity: 0.75 }}>{ws.user.email}</span>
        {ws.tenant && <Btn sm v="secondary" onClick={onWorkspace}>Open my workspace</Btn>}
        <Btn sm v="secondary" onClick={load}>{busy ? "Refreshing…" : <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><RefreshCw size={12} /> Refresh</span>}</Btn>
        <Btn sm v="secondary" onClick={onSignOut}><span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><LogOut size={12} /> Sign out</span></Btn>
      </div>
      <div style={{ maxWidth: 1320, margin: "0 auto", padding: 20 }}>
        <div role="tablist" aria-label="Founder dashboard" style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {[["", "Customers"], ["settings", "Site settings"]].map(([k, l]) => <button key={k} role="tab" aria-selected={(tab || "") === k} onClick={() => onTab(k)} style={{ background: (tab || "") === k ? G.dark : G.card, color: (tab || "") === k ? "#fff" : G.ink, border: `1.5px solid ${(tab || "") === k ? G.dark : G.border}`, borderRadius: 20, padding: "7px 16px", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{l}</button>)}
        </div>
        {backend.mode === "local" && <div style={{ background: "#FFF8E1", border: `1.5px solid ${G.amber}`, borderRadius: 9, padding: "9px 14px", fontSize: 12, color: G.amber, fontWeight: 600, marginBottom: 14 }}>Demo mode: customers marked “demo” are fictional and everything is stored in this browser. Connect Supabase to see real sign-ups.</div>}
        {err && <div role="alert" style={{ background: G.pink, color: G.red, borderRadius: 9, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 14 }}>Could not load customers: {err}. {/not authorized/i.test(err) ? "This account is not in platform_admins." : ""}</div>}
        <div hidden={tab !== "settings"}>
          {settings ? <SiteSettings backend={backend} saved={settings} tenants={tenants} onSaved={setSettings} />
            : <div style={{ padding: 40, textAlign: "center", color: G.muted }}>{!settingsErr ? "Loading site settings…" : /schema cache|does not exist/i.test(settingsErr) ? "Site settings are not in the database yet. Apply supabase/migrations/010_site_settings.sql first." : `Could not load the site settings: ${settingsErr}`}</div>}
        </div>
        <div hidden={tab === "settings"}>
        {!data && !err && <div style={{ padding: 40, textAlign: "center", color: G.muted }}>Loading customers…</div>}
        {data && <>
          <Grid cols={4}>
            <Stat l="Customers" v={stats.total} sub={`${stats.new30} joined in the last 30 days`} c={G.dark} />
            <Stat l="Paying" v={stats.paying} sub={`${stats.convRate}% of all sign-ups`} c={G.mid} />
            <Stat l="On trial" v={stats.trials} sub={`${stats.expiring} ending within 3 days`} c={G.blue} />
            <Stat l="Est. monthly revenue" v={fmt(stats.mrr)} sub="active paid plans × list price" c={G.purple} />
            <Stat l="Active in last 7 days" v={stats.active7} sub={`of ${stats.total} customers`} c={G.mid} />
            <Stat l="Users" v={stats.users} sub="logins across all customers" c={G.blue} />
            <Stat l="Suspended / cancelled" v={stats.blocked} c={G.red} />
            <Stat l="Records stored" v={tenants.reduce((s, t) => s + t.invoices, 0).toLocaleString()} sub="invoices across customers" c={G.amber} />
          </Grid>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(270px,1fr))", gap: 12, marginBottom: 14 }}>
            <Card title="Sign-ups per week (12 weeks)"><div style={{ padding: 14 }}>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 110 }}>{stats.weeks.map(w => { const max = Math.max(1, ...stats.weeks.map(x => x.v)); return <div key={w.k} title={`Week to ${w.k}: ${w.v} sign-ups`} style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", height: "100%" }}><span style={{ fontSize: 9, fontWeight: 700, color: G.muted }}>{w.v || ""}</span><div style={{ width: "100%", height: `${w.v / max * 85}%`, minHeight: w.v ? 4 : 1, background: w.v ? G.dark : G.border, borderRadius: "4px 4px 0 0" }} /></div>; })}</div>
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>{stats.weeks.map(w => <span key={w.k} style={{ flex: 1, textAlign: "center", fontSize: 8, color: G.muted }}>{w.k}</span>)}</div>
            </div></Card>
            <Card title="By business type"><div style={{ padding: 14 }}><HBars rows={byEdition} /></div></Card>
            <Card title="Needs attention" color={G.red}><div style={{ padding: "6px 14px 10px" }}>
              {needs.length ? needs.map(({ t, why }) => <div key={t.id} onClick={() => setSel(t.id)} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "7px 0", borderBottom: `1px solid ${G.pale}`, cursor: "pointer", alignItems: "center" }}><span style={{ fontSize: 12, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.name}</span><span style={{ fontSize: 10, fontWeight: 700, color: why[0][1], whiteSpace: "nowrap" }}>{why[0][0]}</span></div>) : <div style={{ padding: 16, fontSize: 12, color: G.mid, fontWeight: 700, textAlign: "center" }}>Nothing needs attention</div>}
            </div></Card>
          </div>
          <Toolbar>
            <Search value={q} onChange={setQ} placeholder="Search company, owner, email, phone…" />
            <Sel value={fs} onChange={e => setFs(e.target.value)} style={{ width: 140 }}><option value="All">All statuses</option>{STATUSES.map(s => <option key={s}>{s}</option>)}</Sel>
            <Sel value={fe} onChange={e => setFe(e.target.value)} style={{ width: 160 }}><option value="All">All business types</option>{VERTICAL_LIST.map(v => <option key={v.key} value={v.key}>{v.label}</option>)}</Sel>
            <Sel value={sort} onChange={e => setSort(e.target.value)} style={{ width: 150 }}><option value="created">Newest first</option><option value="active">Last active</option><option value="usage">Most invoices</option><option value="name">Name</option></Sel>
            <Btn sm v="secondary" onClick={csv}><span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Download size={12} /> Export CSV</span></Btn>
          </Toolbar>
          <Card title={`Customers (${rows.length})`}>
            <TblWrap compact heads={["Company", "Business type", "Plan", "Status", "Users", "Invoices", "Last active", "Joined", ""]} rows={rows.map(t => [
              <div style={{ minWidth: 190 }}><b style={{ fontSize: 12 }}>{t.name}</b>{t.demo && <span style={{ fontSize: 8, marginLeft: 6, color: G.muted, border: `1px solid ${G.border}`, borderRadius: 4, padding: "0 4px" }}>demo</span>}<div style={{ fontSize: 10, color: G.muted }}>{t.owner_name} · {t.owner_email}</div></div>,
              <span style={{ fontSize: 11 }}>{edLabel[t.edition] || t.edition}</span>,
              <Pill text={planName(t.plan)} />,
              <StatusPill t={t} />,
              <b style={{ fontSize: 11 }}>{t.members}</b>,
              <span style={{ fontSize: 11 }}>{t.invoices.toLocaleString()}<span style={{ color: G.muted }}> · {t.customers} cust.</span></span>,
              <span style={{ fontSize: 11, color: attention(t).length ? G.red : G.ink, fontWeight: attention(t).length ? 700 : 400 }}>{ago(t.last_seen_at)}</span>,
              <span style={{ fontSize: 10, color: G.muted }}>{day(t.created_at)}</span>,
              <Btn sm v="ghost" onClick={() => setSel(t.id)}>Manage</Btn>,
            ])} />
            {!rows.length && <div style={{ padding: 22, textAlign: "center", fontSize: 12, color: G.muted }}>{tenants.length ? "No customers match these filters." : "No customers yet. They appear here as soon as someone registers."}</div>}
          </Card>
        </>}
        </div>
      </div>
      {live && <TenantPanel key={live.id} t={live} plans={plans} members={members.filter(m => m.tenant_id === live.id)} backend={backend} onClose={() => setSel(null)} onSaved={load} />}
    </div>
  );
}

function TenantPanel({ t, plans, members, backend, onClose, onSaved }) {
  const [f, setF] = useState({ status: t.status, plan: t.plan, notes: t.notes || "", trial: t.trial_ends_at });
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [welcome, setWelcome] = useState(false);
  const dirty = f.status !== t.status || f.plan !== t.plan || (f.notes || "") !== (t.notes || "") || f.trial !== t.trial_ends_at;
  const extend = n => setF(s => ({ ...s, trial: new Date(Math.max(Date.now(), new Date(s.trial).getTime()) + n * DAY).toISOString() }));
  const save = async () => { setBusy(true); setMsg(""); try { await backend.founderSetTenant(t.id, { status: f.status, plan: f.plan, trial_ends_at: f.trial, notes: f.notes }); await onSaved(); setMsg("Saved."); } catch (e) { setMsg(`Could not save: ${e.message}`); } finally { setBusy(false); } };
  const phone = String(t.phone || "").replace(/[^\d]/g, "");
  const row = (k, v) => <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "5px 0", borderBottom: `1px solid ${G.pale}`, fontSize: 12 }}><span style={{ color: G.muted }}>{k}</span><b style={{ textAlign: "right" }}>{v}</b></div>;
  return (
    <Modal title={`🏢 ${t.name}`} onClose={onClose} wide>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
        <div>
          {row("Business type", edTitle[t.edition] || t.edition)}{row("Owner", `${t.owner_name || "—"}`)}{row("Email", t.owner_email ? `${t.owner_email}${t.owner_verified === false ? " (not confirmed)" : ""}` : "—")}{row("Phone", t.phone || "—")}
          {row("Joined", day(t.created_at))}{row("Last active", ago(t.last_seen_at))}{row("Starting data", t.seed_mode)}{row("Invoices / customers", `${t.invoices.toLocaleString()} / ${t.customers}`)}{row("Data stored", `${t.data_kb} KB`)}
          <div style={{ display: "flex", gap: 8, margin: "12px 0", flexWrap: "wrap" }}>
            {t.owner_email && <a href={`mailto:${t.owner_email}`} style={{ textDecoration: "none" }}><Btn sm v="secondary"><span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Mail size={12} /> Email</span></Btn></a>}
            {t.owner_email && <Btn sm v="secondary" onClick={() => setWelcome(true)}><span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><Send size={12} /> Welcome email</span></Btn>}
            {phone && <a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}><Btn sm v="secondary"><span style={{ display: "inline-flex", gap: 5, alignItems: "center" }}><MessageCircle size={12} /> WhatsApp</span></Btn></a>}
          </div>
          <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", margin: "12px 0 4px" }}>Users ({members.length})</div>
          {members.map(m => <div key={m.email} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, padding: "4px 0", borderBottom: `1px solid ${G.pale}` }}><span><b>{m.full_name || m.email}</b> <span style={{ color: G.muted }}>{m.role}</span><div style={{ fontSize: 10, color: G.muted }}>{m.email}</div></span><span style={{ color: G.muted, fontSize: 10 }}>{ago(m.last_seen_at)}</span></div>)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Sel label="Status" value={f.status} onChange={e => setF(s => ({ ...s, status: e.target.value }))}>{STATUSES.map(s => <option key={s}>{s}</option>)}</Sel>
            <Sel label="Plan" value={f.plan} onChange={e => setF(s => ({ ...s, plan: e.target.value }))}><option value="trial">trial</option>{plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel>
          </div>
          <div style={{ background: G.pale, borderRadius: 8, padding: "9px 12px", fontSize: 12 }}>Trial ends <b>{day(f.trial)}</b> ({daysLeft(f.trial) > 0 ? `${daysLeft(f.trial)} days left` : "ended"})<div style={{ display: "flex", gap: 6, marginTop: 6 }}>{[7, 14, 30].map(n => <Btn key={n} sm v="secondary" onClick={() => extend(n)}>+{n} days</Btn>)}</div></div>
          <div><label style={{ fontSize: 10, fontWeight: 700, color: G.muted, textTransform: "uppercase" }}>Private notes (never shown to the customer)</label><textarea value={f.notes} onChange={e => setF(s => ({ ...s, notes: e.target.value }))} rows={4} style={{ width: "100%", boxSizing: "border-box", border: `1.5px solid ${G.border}`, borderRadius: 8, padding: 9, fontSize: 12, fontFamily: "inherit", marginTop: 4, background: G.bg }} /></div>
          {(f.status === "suspended" || f.status === "cancelled") && <div style={{ display: "flex", gap: 6, fontSize: 11, color: G.amber, fontWeight: 600 }}><AlertTriangle size={14} /> The customer is locked out of their data until you set the status back to active.</div>}
          {msg && <div style={{ fontSize: 12, fontWeight: 700, color: msg.startsWith("Saved") ? G.mid : G.red }}>{msg}</div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Close</Btn><Btn disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save changes"}</Btn></div>
        </div>
      </div>
      {welcome && <Welcome t={t} backend={backend} onClose={() => setWelcome(false)} />}
    </Modal>
  );
}
