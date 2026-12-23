// App shell. Decides what each address shows (the list of addresses is in lib/router.js) and who may open it:
//   signed out   the public pages; anything else asks for a sign-in first and then continues to the page asked for
//   signed in    their own workspace; account screens and the landing page lead there
// What a person may open inside a workspace depends on their role (lib/access.js). The data itself is protected by the
// database, not here.
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import CrmApp from "./apt/AptCrm.jsx";
import { getVertical, VERTICAL_LIST } from "./verticals/index.js";
import { initDb, loadDb, setCurrentUser } from "./data/mockApi.js";
import { buildSeed, buildBlank } from "./data/seed.js";
import { PROFILES } from "./data/profiles.js";
import { setCompany, setConfig, CONFIG } from "./lib/config.js";
import { cleanSettings } from "./lib/settings.js";
import { startPersistence } from "./lib/persist.js";
import Landing from "./Landing.jsx";
import AuthPage, { SetPassword, VerifyEmail, Notice, NoticeBtn } from "./auth/AuthPage.jsx";
import Founder from "./founder/Founder.jsx";
import Legal from "./legal/Legal.jsx";
import JoinPage from "./auth/JoinPage.jsx";
import TeamPage from "./team/TeamPage.jsx";
import { setRuntime } from "./lib/runtime.js";
import { isReadOnly, canOpen, ROLES } from "./lib/access.js";
import { applyTheme } from "./lib/theme.js";
import { getBackend } from "./backend/index.js";
import { useRoute, navigate } from "./lib/router.js";
import { readPrefs } from "./lib/prefs.js";
import { useSite, setSite } from "./lib/site.js";
import MySettings from "./settings/MySettings.jsx";

const DEMO_USER = { email: "admin@tradedesk.demo", displayName: "Demo Admin" };
const isEdition = h => VERTICAL_LIST.some(v => v.key === h);
const daysLeft = t => Math.ceil((new Date(t).getTime() - Date.now()) / 864e5);

// Public sample-data demo (no account).
function PublicDemo({ vkey, screen, onExit }) {
  const [vertical, setVertical] = useState(null);
  useEffect(() => {
    const v = getVertical(vkey);
    applyTheme(vkey); initDb(vkey); setCompany(v.company); setConfig({ currency: "PKR", taxRate: 18, settings: cleanSettings(null, vkey), vertical: vkey, tenant: null }); setCurrentUser(DEMO_USER);
    setVertical(v);
  }, [vkey]);
  if (!vertical) return null;
  return <CrmApp key={vkey} user={DEMO_USER} vertical={vertical} base={`/demo/${vkey}`} screen={screen} onLogout={onExit} />;
}

// The sample edition's address and tax numbers must never appear on a real business's invoices, so they are left empty
// until the business fills in its own (also in workspaces that saved the sample ones before this was fixed).
function ownCompany(sample, saved, name) {
  const own = { name: saved?.name || name };
  for (const k of Object.keys(sample)) if (k !== "name") own[k] = saved?.[k] && saved[k] !== sample[k] ? saved[k] : "";
  return own;
}

// A customer's own workspace: loads their saved data (or creates it on first visit), saves changes back.
function TenantApp({ backend, ws, screen, onProfileSaved, onSignOut }) {
  const [state, setState] = useState({ phase: "loading" });
  const [save, setSave] = useState({ s: "saved" });
  const persist = useRef(null);
  const t = ws.tenant, prefs = useMemo(() => readPrefs(ws.settings, t.edition), [ws.settings, t.edition]);
  setRuntime({ backend, ws, onProfileSaved });            // before the screens below read it
  useMemo(() => applyTheme(prefs.theme), [prefs.theme]);  // the palette is read while rendering, so it is set first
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
        const company = ownCompany(profile.company, snap?.company, t.name);
        if (dead) return;
        loadDb(db, t.edition);
        setCompany(company);
        setConfig({ currency: snap?.config?.currency || "PKR", taxRate: snap?.config?.taxRate ?? 18, settings: cleanSettings(snap?.config?.settings, t.edition), vertical: t.edition, tenant: { id: t.id, role: ws.role, plan: t.plan, status: t.status, daysLeft: t.status === "trial" ? daysLeft(t.trial_ends_at) : null } });
        setCurrentUser({ email: owner.email, displayName: owner.name });
        const p = startPersistence(backend, t.id, loaded?.version || 0, (s, m) => setSave({ s, m }), { readOnly: isReadOnly(ws.role) });
        persist.current = p;
        if (!snap) await p.save();                       // first visit: store the starting workspace
        backend.touch().catch(() => {});
        const vertical = getVertical(t.edition); vertical.pages = { ...vertical.pages, team: TeamPage, "my-settings": MySettings };
        setState({ phase: "ready", vertical });
      } catch (e) { if (!dead) setState({ phase: "error", msg: e.message }); }
    })();
    return () => { dead = true; persist.current?.stop(); persist.current = null; };
  }, [backend, t.id]); // eslint-disable-line
  const out = useRef(null);
  out.current = async () => { try { await persist.current?.flush(); } catch { /* keep going: signing out matters more */ } await onSignOut(); };
  // The screens are not drawn again when only the "saving" note changes: that would empty a form someone is filling in.
  const { email, name } = ws.user;
  const app = useMemo(() => state.vertical && <CrmApp key={t.id} user={{ email, displayName: name }} vertical={state.vertical} base="/app" screen={screen} prefs={prefs} onLogout={() => out.current()} />, [t.id, email, name, state.vertical, screen, prefs]);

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
    {app}
    <button onClick={onChip} title={blockedUi || save.s === "stale" ? "Reload the latest data" : "Click to save now"} style={{ position: "fixed", right: 14, bottom: 10, zIndex: 900, background: "#fff", border: `1.5px solid ${ro ? "#64748B" : chip[1]}`, color: ro ? "#64748B" : chip[1], borderRadius: 20, padding: "4px 11px", fontSize: 10, fontWeight: 800, cursor: "pointer", boxShadow: "0 2px 10px rgba(15,23,42,0.12)", maxWidth: 300 }}>{ro ? `${ROLES[ws.role].label}: read-only access` : chip[0]}</button>
  </>;
}

// Shown until the person opens the link we emailed. It never blocks their work, and "Later" hides it until the tab is closed.
function VerifyReminder({ backend, email }) {
  const [s, setS] = useState(""); const [hide, setHide] = useState(() => { try { return sessionStorage.getItem("td-verify-later") === email; } catch { return false; } });
  if (hide) return null;
  const later = () => { setHide(true); try { sessionStorage.setItem("td-verify-later", email); } catch { /* private window: ask again on the next page load */ } };
  const send = async () => { setS("Sending…"); try { await backend.sendVerifyEmail(); setS("Sent. Check your inbox and spam folder."); } catch (e) { setS(e.message); } };
  const b = { background: "none", border: "none", padding: 0, color: "#4F46E5", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" };
  return <div role="status" style={{ position: "fixed", right: 14, bottom: 46, zIndex: 900, maxWidth: 330, background: "#fff", border: "1.5px solid #C7D2FE", borderRadius: 12, padding: "10px 13px", fontSize: 12, lineHeight: 1.5, color: "#0F172A", boxShadow: "0 6px 24px rgba(15,23,42,0.18)", fontFamily: "'DM Sans',system-ui,sans-serif" }}>
    <b>Please confirm your email.</b> Use the link we email to {email}.
    <div style={{ display: "flex", gap: 14, marginTop: 5, alignItems: "baseline", flexWrap: "wrap" }}>{s ? <span style={{ color: "#475569" }}>{s}</span> : <button type="button" style={b} onClick={send}>Send the link</button>}<button type="button" style={{ ...b, color: "#64748B" }} onClick={later}>Later</button></div>
  </div>;
}

export default function App() {
  const [backend, setBackend] = useState(null);
  const [ws, setWs] = useState(undefined);          // undefined = checking, null = signed out
  const route = useRoute(), site = useSite();
  const [recovery, setRecovery] = useState(false);
  const [bootErr, setBootErr] = useState("");
  const [loadErr, setLoadErr] = useState("");      // last workspace refresh failed (we keep what we have and retry)
  const retry = useRef(null);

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
      b.siteSettings().then(setSite).catch(() => {});      // the built-in values stay in use
      off = b.onChange(ev => { if (ev === "PASSWORD_RECOVERY") setRecovery(true); setTimeout(() => refresh(b), 0); });
    }).catch(e => { setBootErr(e.message); setWs(null); });
    return () => { dead = true; off(); };
  }, [refresh]);

  const signOut = useCallback(async () => { await backend.signOut(); setWs(null); navigate("/", { replace: true }); }, [backend]);
  const onProfileSaved = useCallback((name, settings) => setWs(w => ({ ...w, settings, user: { ...w.user, name } })), []);

  // Where this visitor has to be instead of the address they asked for, or null when they may stay.
  const ready = backend && ws !== undefined;
  const redirect = !ready ? null : redirectFor(route, ws, recovery);
  useEffect(() => { if (redirect) navigate(redirect, { replace: true }); }, [redirect]);
  useEffect(() => { const title = TITLES[route.page]; if (title) document.title = `${title}TradeDesk ERP`; }, [route.page]);

  if (route.page === "terms" || route.page === "privacy") return <Legal page={route.page} onPick={p => navigate(`/${p}`)} />;
  if (bootErr && !backend) return <Notice title="Could not start">{bootErr}</Notice>;
  if (backend && ws === undefined && loadErr) return <Notice title="Could not reach the server" actions={<><NoticeBtn primary onClick={() => refresh(backend)}>Try again</NoticeBtn><NoticeBtn onClick={async () => { try { await backend.signOut(); } catch { /* ignore */ } setLoadErr(""); setWs(null); }}>Sign out</NoticeBtn></>}>{loadErr}</Notice>;
  if (!ready || redirect) return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans',system-ui,sans-serif", color: "#64748B", fontWeight: 600 }}>Loading…</div>;

  // Links from our emails work signed in or not. "/" then leads on to the workspace, or to the landing page.
  const home = () => navigate("/", { replace: true });
  const settle = async () => { setRecovery(false); await refresh(backend); home(); };
  if (route.page === "join" && route.token) return <JoinPage key={route.token} backend={backend} token={route.token} ws={ws} onDone={settle} onHome={home} onSignOut={signOut} />;
  if (route.page === "reset") return <SetPassword key={route.token} backend={backend} token={route.token} onDone={settle} onForgot={() => navigate("/forgot")} />;
  if (route.page === "verify" && route.token) return <VerifyEmail key={route.token} backend={backend} token={route.token} onDone={settle} />;
  if (recovery) return <SetPassword backend={backend} onDone={settle} />;
  if (["missing", "join", "verify"].includes(route.page) || (route.page === "demo" && !isEdition(route.edition))) return <Notice title="We could not find this page" actions={<NoticeBtn primary onClick={home}>{ws ? "Open my workspace" : "Go to the home page"}</NoticeBtn>}>The address may be mistyped, or the page may have moved.</Notice>;

  if (!ws) {
    if (["login", "register", "forgot", "founder"].includes(route.page)) return <AuthPage backend={backend} mode={route.page === "founder" ? "login" : route.page} forFounder={route.page === "founder"} onMode={m => navigate(`/${m}${route.next ? `?next=${route.next}` : ""}`)} onHome={() => navigate("/")} />;
    if (route.page === "demo") return <PublicDemo key={route.edition} vkey={route.edition} screen={route.screen} onExit={() => navigate("/")} />;
    return <Landing onPick={k => navigate(`/demo/${k}`)} onSignIn={() => navigate("/login")} onRegister={() => navigate("/register")} />;
  }

  const t = ws.tenant;
  if (route.page === "founder") return ws.isFounder ? <Founder backend={backend} ws={ws} tab={route.screen} onTab={s => navigate(`/founder${s ? `/${s}` : ""}`)} onSignOut={signOut} onWorkspace={() => navigate("/app")} />
    : <Notice title="You cannot open this page" actions={<><NoticeBtn primary onClick={home}>Open my workspace</NoticeBtn><NoticeBtn onClick={signOut}>Sign out</NoticeBtn></>}>It is only for the people who run TradeDesk. You are signed in as {ws.user.email}.</Notice>;
  if (!t) return <Notice title="No workspace on this account" actions={<NoticeBtn onClick={signOut}>Sign out</NoticeBtn>}>This login is not linked to a business. If you were removed from a team, ask the owner to invite you again, then open the new link.</Notice>;
  if (!t.open) {
    const why = t.status === "trial" ? "Your free trial has ended." : t.status === "suspended" ? "Your workspace is suspended." : t.status === "cancelled" ? "This subscription was cancelled." : "Your workspace is not available.";
    return <Notice title={why} actions={<>{ws.isFounder && <NoticeBtn primary onClick={() => navigate("/founder")}>Founder dashboard</NoticeBtn>}<NoticeBtn onClick={signOut}>Sign out</NoticeBtn></>}>Your data is safe and has not been deleted. Contact us on <a href={`https://wa.me/${site.whatsapp}?text=${encodeURIComponent(`Hi, I would like to choose a plan for ${t.name}.`)}`} target="_blank" rel="noreferrer" style={{ color: "#67E8F9" }}>WhatsApp</a> or at <a href={`mailto:${site.email}`} style={{ color: "#67E8F9" }}>{site.email}</a> to choose a plan{t.status === "trial" ? " and carry on where you left off" : ""}.</Notice>;
  }
  return <>{loadErr ? <div role="status" style={{ position: "fixed", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 3100, background: "#FFF4E5", border: "1.5px solid #E07B00", color: "#9A5200", borderRadius: 20, padding: "5px 14px", fontSize: 11, fontWeight: 800, boxShadow: "0 2px 10px rgba(15,23,42,0.15)" }}>Connection problem. Your work stays on screen and we are retrying…</div> : null}<TenantApp key={t.id} backend={backend} ws={ws} screen={route.screen} onProfileSaved={onProfileSaved} onSignOut={signOut} /></>;
}

// The workspace sets its own title for each screen.
const TITLES = { home: "", login: "Sign in · ", register: "Create an account · ", forgot: "Reset your password · ", founder: "Founder dashboard · ", terms: "Terms of service · ", privacy: "Privacy policy · ", join: "Join a team · ", reset: "Choose a new password · ", verify: "Confirm your email · ", missing: "Page not found · " };

export function redirectFor(route, ws, recovery) {
  const { page, screen, token, next } = route;
  if (page === "reset" && !token && !recovery) return "/forgot";
  if (recovery || ["join", "reset", "verify", "terms", "privacy", "missing"].includes(page)) return null;
  if (!ws) return page === "app" ? `/login?next=/app${screen ? `/${screen}` : ""}` : null;
  const own = ws.tenant ? readPrefs(ws.settings, ws.tenant.edition).start : "";
  const start = !ws.tenant && ws.isFounder ? "/founder" : `/app/${own && canOpen(ws.role, own) ? own : "dashboard"}`;   // their role may have changed since they chose it
  if (page === "founder") return null;
  if (page === "app") return !screen || (!ws.tenant && ws.isFounder) ? start : null;
  return next && next !== "/app" ? next : start;           // home, demo and the account screens
}
