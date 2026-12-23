// App shell. Routes by URL hash:
//   (none)            marketing landing page            #login / #register   account screens
//   #<edition>        public sample-data demo           #founder             founder dashboard
//   #terms / #privacy legal pages                       #join= #reset= #verify=   links from our emails
// A signed-in customer always lands in their own workspace (their edition, their data).
import { useState, useEffect, useRef, useCallback } from "react";
import CrmApp from "./apt/AptCrm.jsx";
import { getVertical, VERTICAL_LIST } from "./verticals/index.js";
import { initDb, loadDb, setCurrentUser } from "./data/mockApi.js";
import { buildSeed, buildBlank } from "./data/seed.js";
import { PROFILES } from "./data/profiles.js";
import { setCompany, setConfig, CONFIG } from "./lib/config.js";
import { startPersistence } from "./lib/persist.js";
import Landing from "./Landing.jsx";
import AuthPage, { SetPassword, VerifyEmail, Notice, NoticeBtn } from "./auth/AuthPage.jsx";
import Founder from "./founder/Founder.jsx";
import Legal from "./legal/Legal.jsx";
import JoinPage from "./auth/JoinPage.jsx";
import TeamPage from "./team/TeamPage.jsx";
import { setRuntime } from "./lib/runtime.js";
import { isReadOnly, ROLES } from "./lib/access.js";
import { applyTheme } from "./lib/theme.js";
import { getBackend } from "./backend/index.js";

const DEMO_USER = { email: "admin@tradedesk.demo", displayName: "Demo Admin" };
const readHash = () => (typeof window !== "undefined" && window.location.hash.replace("#", "").split("&")[0].split("=")[0]) || "";
const readToken = () => (typeof window !== "undefined" && (window.location.hash.match(/^#(?:join|reset|verify)=([\w-]+)/) || [])[1]) || "";
const isEdition = h => VERTICAL_LIST.some(v => v.key === h);
const daysLeft = t => Math.ceil((new Date(t).getTime() - Date.now()) / 864e5);

// Public sample-data demo (no account).
function PublicDemo({ vkey, onExit }) {
  const [vertical, setVertical] = useState(null);
  useEffect(() => {
    const v = getVertical(vkey);
    applyTheme(vkey); initDb(vkey); setCompany(v.company); setConfig({ currency: "PKR", vertical: vkey, tenant: null }); setCurrentUser(DEMO_USER);
    setVertical(v);
  }, [vkey]);
  if (!vertical) return null;
  return <CrmApp key={vkey} user={DEMO_USER} vertical={vertical} onLogout={onExit} />;
}

// A customer's own workspace: loads their saved data (or creates it on first visit), saves changes back.
function TenantApp({ backend, ws, onSignOut }) {
  const [state, setState] = useState({ phase: "loading" });
  const [save, setSave] = useState({ s: "saved" });
  const persist = useRef(null);
  const t = ws.tenant;
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const profile = PROFILES[t.edition] || PROFILES.distribution;
        const owner = { name: ws.user.name, email: ws.user.email };
        const loaded = await backend.loadSnapshot(t.id);
        const snap = loaded?.snapshot || null;
        const base = buildBlank(profile, owner);
        const sample = () => { const s = buildSeed(profile); return { ...s, users: [{ id: "U-0", name: owner.name, email: owner.email, role: "Owner / Admin", status: "Active", last_login: new Date().toISOString(), modules: "All" }, ...s.users.slice(1)] }; };
        const db = snap?.db ? { ...base, ...snap.db } : t.seed_mode === "blank" ? base : sample();
        const company = { ...profile.company, name: t.name, ...(snap?.company || {}) };
        if (dead) return;
        applyTheme(t.edition); loadDb(db, t.edition);
        setCompany(company);
        setConfig({ currency: snap?.config?.currency || "PKR", taxRate: snap?.config?.taxRate ?? CONFIG.taxRate, vertical: t.edition, tenant: { id: t.id, role: ws.role, plan: t.plan, status: t.status, daysLeft: t.status === "trial" ? daysLeft(t.trial_ends_at) : null } });
        setCurrentUser({ email: owner.email, displayName: owner.name });
        setRuntime({ backend, ws });
        const p = startPersistence(backend, t.id, loaded?.version || 0, (s, m) => setSave({ s, m }), { readOnly: isReadOnly(ws.role) });
        persist.current = p;
        if (!snap) await p.save();                       // first visit: store the starting workspace
        backend.touch().catch(() => {});
        const vertical = getVertical(t.edition); vertical.pages = { ...vertical.pages, team: TeamPage };
        setState({ phase: "ready", vertical });
      } catch (e) { if (!dead) setState({ phase: "error", msg: e.message }); }
    })();
    return () => { dead = true; persist.current?.stop(); persist.current = null; };
  }, [backend, t.id]); // eslint-disable-line
  const out = async () => { try { await persist.current?.flush(); } catch { /* keep going: signing out matters more */ } await onSignOut(); };

  if (state.phase === "error") return <Notice title="We could not open your workspace" actions={<><NoticeBtn primary onClick={() => window.location.reload()}>Try again</NoticeBtn><NoticeBtn onClick={onSignOut}>Sign out</NoticeBtn></>}>{state.msg}</Notice>;
  if (state.phase !== "ready") return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans',system-ui,sans-serif", color: "#64748B", fontWeight: 600 }}>Opening your workspace…</div>;
  const chip = { pending: ["Unsaved changes…", "#E07B00"], saving: ["Saving…", "#64748B"], saved: ["All changes saved", "#0E9F6E"], error: [`Not saved: ${save.m || "connection problem"}`, "#DC2626"], conflict: ["A colleague saved changes. Click to reload (your latest edits were not saved)", "#DC2626"], dropped: ["Not saved. Click to reload", "#DC2626"], stale: ["Updated by a colleague. Reload now: edits made from here are not saved", "#E07B00"] }[save.s];
  const ro = isReadOnly(ws.role) && save.s !== "stale";
  const blockedUi = save.s === "conflict" || save.s === "dropped";
  const onChip = () => (save.s === "conflict" || save.s === "stale" || save.s === "dropped" ? window.location.reload() : persist.current?.save());
  return <>
    {blockedUi && !isReadOnly(ws.role) && <div role="alertdialog" aria-modal="true" aria-labelledby="td-conflict-title" style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(15,23,42,0.72)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: "#fff", borderRadius: 16, maxWidth: 440, padding: 26, textAlign: "center", boxShadow: "0 24px 80px rgba(0,0,0,0.4)", fontFamily: "'DM Sans',system-ui,sans-serif" }}>
        <h2 id="td-conflict-title" style={{ margin: "0 0 8px", fontSize: 20 }}>Your last change was not saved</h2>
        <p style={{ margin: "0 0 18px", fontSize: 14, lineHeight: 1.6, color: "#475569" }}>A colleague saved newer data to this workspace, and saving here would overwrite theirs. Reload to get the latest, then repeat your last change.</p>
        <button onClick={() => window.location.reload()} style={{ background: "#4F46E5", color: "#fff", border: "none", borderRadius: 10, padding: "11px 22px", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Reload now</button>
      </div></div>}
    {ws.emailVerified === false && <VerifyReminder backend={backend} email={ws.user.email} />}
    <CrmApp key={t.id} user={{ email: ws.user.email, displayName: ws.user.name }} vertical={state.vertical} onLogout={out} />
    <button onClick={onChip} title={blockedUi || save.s === "stale" ? "Reload the latest data" : "Click to save now"} style={{ position: "fixed", right: 14, bottom: 10, zIndex: 900, background: "#fff", border: `1.5px solid ${ro ? "#64748B" : chip[1]}`, color: ro ? "#64748B" : chip[1], borderRadius: 20, padding: "4px 11px", fontSize: 10, fontWeight: 800, cursor: "pointer", boxShadow: "0 2px 10px rgba(15,23,42,0.12)", maxWidth: 300 }}>{ro ? `${ROLES[ws.role].label}: read-only access` : chip[0]}</button>
  </>;
}

// Shown until the person opens the link we emailed. It never blocks their work.
function VerifyReminder({ backend, email }) {
  const [s, setS] = useState(""); const [hide, setHide] = useState(false);
  if (hide) return null;
  const send = async () => { setS("Sending…"); try { await backend.sendVerifyEmail(); setS("Sent. Check your inbox and spam folder."); } catch (e) { setS(e.message); } };
  const b = { background: "none", border: "none", padding: 0, color: "#4F46E5", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" };
  return <div role="status" style={{ position: "fixed", right: 14, bottom: 46, zIndex: 900, maxWidth: 330, background: "#fff", border: "1.5px solid #C7D2FE", borderRadius: 12, padding: "10px 13px", fontSize: 12, lineHeight: 1.5, color: "#0F172A", boxShadow: "0 6px 24px rgba(15,23,42,0.18)", fontFamily: "'DM Sans',system-ui,sans-serif" }}>
    <b>Please confirm your email.</b> Use the link we email to {email}.
    <div style={{ display: "flex", gap: 14, marginTop: 5, alignItems: "baseline", flexWrap: "wrap" }}>{s ? <span style={{ color: "#475569" }}>{s}</span> : <button type="button" style={b} onClick={send}>Send the link</button>}<button type="button" style={{ ...b, color: "#64748B" }} onClick={() => setHide(true)}>Later</button></div>
  </div>;
}

export default function App() {
  const [backend, setBackend] = useState(null);
  const [ws, setWs] = useState(undefined);          // undefined = checking, null = signed out
  const [route, setRoute] = useState(readHash);
  const [linkToken, setLinkToken] = useState(readToken);   // from an emailed link
  const [recovery, setRecovery] = useState(false);
  const [bootErr, setBootErr] = useState("");
  const [loadErr, setLoadErr] = useState("");      // last workspace refresh failed (we keep what we have and retry)
  const retry = useRef(null);

  const go = useCallback(h => {
    if (h) window.location.hash = h; else history.replaceState(null, "", window.location.pathname + window.location.search);
    setRoute(h); window.scrollTo(0, 0);
  }, []);
  useEffect(() => { const on = () => { setRoute(readHash()); setLinkToken(readToken()); }; window.addEventListener("hashchange", on); return () => window.removeEventListener("hashchange", on); }, []);

  // Only a successful answer changes who is signed in. A failed refresh (network blip, server error) keeps the
  // current workspace on screen, shows a small notice and tries again, instead of treating it as "signed out".
  const refresh = useCallback(async function again(b) {
    clearTimeout(retry.current);
    try { setWs(await b.getWorkspace()); setLoadErr(""); }
    catch (e) {
      // The server says this login is no longer valid: sign out locally so the person can sign in again.
      if (e.auth) { try { await b.signOut(); } catch { /* the session is unusable anyway */ } setWs(null); setLoadErr(""); return; }
      setLoadErr(e.message || "connection problem"); retry.current = setTimeout(() => again(b), 8000);
    }
  }, []);
  useEffect(() => () => clearTimeout(retry.current), []);
  useEffect(() => {
    let off = () => {}, dead = false;
    getBackend().then(b => {
      if (dead) return;
      setBackend(b); refresh(b);
      off = b.onChange(ev => { if (ev === "PASSWORD_RECOVERY") setRecovery(true); setTimeout(() => refresh(b), 0); });
    }).catch(e => { setBootErr(e.message); setWs(null); });
    return () => { dead = true; off(); };
  }, [refresh]);

  const signOut = useCallback(async () => { await backend.signOut(); setWs(null); go(""); }, [backend, go]);

  if (bootErr && !backend) return <Notice title="Could not start">{bootErr}</Notice>;
  if (backend && ws === undefined && loadErr) return <Notice title="Could not reach the server" actions={<><NoticeBtn primary onClick={() => refresh(backend)}>Try again</NoticeBtn><NoticeBtn onClick={async () => { try { await backend.signOut(); } catch { /* ignore */ } setLoadErr(""); setWs(null); }}>Sign out</NoticeBtn></>}>{loadErr}</Notice>;
  if (!backend || ws === undefined) return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans',system-ui,sans-serif", color: "#64748B", fontWeight: 600 }}>Loading…</div>;
  const joinDone = async () => { await refresh(backend); go(""); };
  if (route === "terms" || route === "privacy") return <Legal page={route} onPick={go} />;
  if (route === "join" && linkToken) return <JoinPage key={linkToken} backend={backend} token={linkToken} ws={ws} onDone={joinDone} onHome={() => go("")} onSignOut={signOut} />;
  if (route === "reset" && linkToken) return <SetPassword key={linkToken} backend={backend} token={linkToken} onDone={() => { setRecovery(false); go(""); }} onForgot={() => go("forgot")} />;
  if (route === "verify" && linkToken) return <VerifyEmail key={linkToken} backend={backend} token={linkToken} onDone={joinDone} />;
  if (recovery) return <SetPassword backend={backend} onDone={() => { setRecovery(false); go(""); }} />;

  if (ws) {
    const t = ws.tenant;
    if (route === "founder" && ws.isFounder) return <Founder backend={backend} ws={ws} onSignOut={signOut} onWorkspace={() => go("")} />;
    if (!t) return ws.isFounder ? <Founder backend={backend} ws={ws} onSignOut={signOut} /> : <Notice title="No workspace on this account" actions={<NoticeBtn onClick={signOut}>Sign out</NoticeBtn>}>This login is not linked to a business. If you were removed from a team, ask the owner to invite you again, then open the new link.</Notice>;
    if (!t.open) {
      const why = t.status === "trial" ? "Your 14-day free trial has ended." : t.status === "suspended" ? "Your workspace is suspended." : t.status === "cancelled" ? "This subscription was cancelled." : "Your workspace is not available.";
      return <Notice title={why} actions={<>{ws.isFounder && <NoticeBtn primary onClick={() => go("founder")}>Founder dashboard</NoticeBtn>}<NoticeBtn onClick={signOut}>Sign out</NoticeBtn></>}>Your data is safe and has not been deleted. Contact us to choose a plan{t.status === "trial" ? " and carry on where you left off" : ""}.</Notice>;
    }
    return <>{loadErr ? <div role="status" style={{ position: "fixed", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 3100, background: "#FFF4E5", border: "1.5px solid #E07B00", color: "#9A5200", borderRadius: 20, padding: "5px 14px", fontSize: 11, fontWeight: 800, boxShadow: "0 2px 10px rgba(15,23,42,0.15)" }}>Connection problem. Your work stays on screen and we are retrying…</div> : null}<TenantApp key={t.id} backend={backend} ws={ws} onSignOut={signOut} /></>;
  }

  if (route === "login" || route === "register" || route === "forgot" || route === "founder") return <AuthPage backend={backend} mode={route === "register" ? "register" : route === "forgot" ? "forgot" : "login"} forFounder={route === "founder"} onMode={go} onHome={() => go("")} />;
  if (isEdition(route)) return <PublicDemo key={route} vkey={route} onExit={() => go("")} />;
  return <Landing onPick={go} onSignIn={() => go("login")} onRegister={() => go("register")} />;
}
