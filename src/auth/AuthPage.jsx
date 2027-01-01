// Sign in, create account, forgot password, set-new-password and confirm-your-email screens.
import { useState, useEffect } from "react";
import { ArrowLeft, Eye, EyeOff, Mail, ShieldCheck, Boxes, AlertTriangle, CheckCircle2 } from "lucide-react";
import { VERTICAL_LIST } from "../verticals/index.js";
import { THEMES } from "../lib/theme.js";
import { LOCAL_FOUNDER } from "../backend/local.js";
import { useSite } from "../lib/site.js";
import { COUNTRY_NAMES } from "../lib/countries.js";

export const wrap = { minHeight: "100vh", background: "radial-gradient(1200px 600px at 20% -10%, #1E1B4B 0%, #0B1020 55%, #060912 100%)", color: "#fff", fontFamily: "'DM Sans',system-ui,sans-serif", display: "flex", flexDirection: "column", alignItems: "center", padding: "28px 16px 48px", position: "relative", overflow: "hidden" };
export const card = { width: "100%", maxWidth: 520, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 20, padding: 26, backdropFilter: "blur(10px)", position: "relative" };
const lbl = { fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", opacity: 0.75, marginBottom: 5, display: "block" };
export const inp = { width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.08)", border: "1.5px solid rgba(255,255,255,0.16)", borderRadius: 10, padding: "11px 13px", fontSize: 14, color: "#fff", outline: "none", fontFamily: "inherit" };
export const btn = { width: "100%", background: "linear-gradient(135deg,#22D3EE,#6366F1)", border: "none", color: "#fff", fontWeight: 800, fontSize: 15, padding: "13px 18px", borderRadius: 12, cursor: "pointer", fontFamily: "inherit" };
export const link = { background: "none", border: "none", color: "#67E8F9", cursor: "pointer", fontWeight: 700, fontSize: 13, padding: 0, fontFamily: "inherit" };
// Filled in for a visitor whose own clock is set to Pakistan; everyone else chooses, or leaves it open.
const likelyCountry = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Karachi" ? "Pakistan" : ""; } catch { return ""; } };
const startingIn = (country, seedMode) => (country !== "Pakistan" ? "Your books start in US dollars. You can change the currency in Company Settings before your first entry."
  : seedMode === "blank" ? "Your books start in Pakistani rupees, with local banks, payment methods and tax labels." : "The sample data is in US dollars. Choose Start empty to begin in Pakistani rupees.");
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

export const Field = ({ label, children, hint }) => <div style={{ marginBottom: 14 }}><label style={lbl}>{label}</label>{children}{hint && <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>{hint}</div>}</div>;
export const Err = ({ children }) => children ? <div role="alert" style={{ display: "flex", gap: 8, alignItems: "flex-start", background: "rgba(248,113,113,0.14)", border: "1px solid rgba(248,113,113,0.4)", color: "#FECACA", borderRadius: 10, padding: "10px 12px", fontSize: 13, marginBottom: 14 }}><AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />{children}</div> : null;
const Ok = ({ children }) => <div role="status" style={{ display: "flex", gap: 8, alignItems: "flex-start", background: "rgba(74,222,128,0.12)", border: "1px solid rgba(74,222,128,0.35)", color: "#BBF7D0", borderRadius: 10, padding: "10px 12px", fontSize: 13, marginBottom: 14 }}><CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />{children}</div>;

// Opens in a new tab so a half-filled form is not lost.
export const Terms = () => <>I agree to the <a href="/terms" target="_blank" rel="noreferrer" style={{ color: "#67E8F9" }}>terms of service</a> and <a href="/privacy" target="_blank" rel="noreferrer" style={{ color: "#67E8F9" }}>privacy policy</a>.</>;

export const PasswordInput = ({ value, onChange, id, autoComplete, placeholder }) => {
  const [show, setShow] = useState(false);
  return <div style={{ position: "relative" }}><input id={id} type={show ? "text" : "password"} value={value} onChange={e => onChange(e.target.value)} autoComplete={autoComplete} placeholder={placeholder} style={{ ...inp, paddingRight: 42 }} /><button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"} style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "#fff", opacity: 0.7, cursor: "pointer", padding: 4 }}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>;
};

export const Shell = ({ backend, onHome, children }) => (
  <div style={wrap}>
    <div className="td-aurora" />
    <div style={{ width: "100%", maxWidth: 520, display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 22, position: "relative" }}>
      <button onClick={onHome} style={{ ...link, color: "#fff", opacity: 0.8, display: "inline-flex", alignItems: "center", gap: 6 }}><ArrowLeft size={15} /> Back to home</button>
      <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 800 }}><span style={{ width: 28, height: 28, borderRadius: 8, background: "linear-gradient(135deg,#22D3EE,#6366F1)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}><Boxes size={16} /></span>TradeDesk ERP</div>
    </div>
    {backend.mode === "unconfigured" && <div role="alert" style={{ ...card, padding: "11px 14px", marginBottom: 14, background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.4)", fontSize: 12, color: "#FECACA", lineHeight: 1.55 }}><b>Accounts are not available yet.</b> This site has not been connected to its database, so sign-in and sign-up are switched off. If you run this site, see the README (Supabase setup).</div>}
    {backend.mode === "local" && <div style={{ ...card, padding: "11px 14px", marginBottom: 14, background: "rgba(250,204,21,0.1)", border: "1px solid rgba(250,204,21,0.35)", fontSize: 12, color: "#FDE68A", lineHeight: 1.55 }}><b>Demo mode.</b> No server is connected, so accounts and data stay in this browser only and are not secure. Founder dashboard login: <b>{LOCAL_FOUNDER.email}</b> / <b>{LOCAL_FOUNDER.password}</b></div>}
    {children}
  </div>
);

export default function AuthPage({ backend, mode, onMode, onHome, forFounder }) {
  const { trialDays } = useSite();
  const [f, setF] = useState({ fullName: "", company: "", email: "", phone: "", password: "", edition: "distribution", country: likelyCountry(), seedMode: likelyCountry() ? "blank" : "sample", agree: false });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [done, setDone] = useState(null);
  const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const go = m => { setErr(""); setDone(null); onMode(m); };

  const submit = async e => {
    e.preventDefault(); setErr("");
    try {
      if (mode === "register") {
        if (f.fullName.trim().length < 2) throw new Error("Please enter your full name.");
        if (f.company.trim().length < 2) throw new Error("Please enter your company name.");
        if (!emailOk(f.email)) throw new Error("Please enter a valid email address.");
        if (f.password.length < 8) throw new Error("Use a password of at least 8 characters.");
        if (!f.agree) throw new Error("Please accept the terms to continue.");
        setBusy(true);
        const r = await backend.signUp({ email: f.email.trim(), password: f.password, fullName: f.fullName.trim(), company: f.company.trim(), edition: f.edition, phone: f.phone.trim(), country: f.country, seedMode: f.seedMode });
        if (r.needsConfirm) setDone("confirm");
      } else if (mode === "forgot") {
        if (!emailOk(f.email)) throw new Error("Please enter a valid email address.");
        setBusy(true); await backend.resetPassword(f.email.trim()); setDone("reset");
      } else {
        if (!emailOk(f.email) || !f.password) throw new Error("Enter your email and password.");
        setBusy(true); await backend.signIn(f.email.trim(), f.password);
      }
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };

  if (done === "confirm") return <Shell backend={backend} onHome={onHome}><div style={card}><div style={{ textAlign: "center" }}><Mail size={40} color="#67E8F9" /><h2 style={{ fontSize: 24, margin: "12px 0 6px" }}>Check your email</h2><p style={{ opacity: 0.8, lineHeight: 1.6, fontSize: 14 }}>We sent a confirmation link to <b>{f.email}</b>. Open it, then sign in to start your {trialDays}-day trial.</p><button style={{ ...btn, marginTop: 14 }} onClick={() => go("login")}>Go to sign in</button></div></div></Shell>;

  const ed = VERTICAL_LIST.find(v => v.key === f.edition);
  return (
    <Shell backend={backend} onHome={onHome}>
      <form onSubmit={submit} style={card} noValidate>
        {mode === "register" && <><h1 style={{ fontSize: 26, margin: "0 0 4px", letterSpacing: "-0.02em" }}>Start your {trialDays}-day free trial</h1><p style={{ opacity: 0.7, fontSize: 14, margin: "0 0 20px" }}>Your own private workspace. No card needed.</p></>}
        {mode === "login" && <><h1 style={{ fontSize: 26, margin: "0 0 4px", letterSpacing: "-0.02em" }}>{forFounder ? "Founder sign in" : "Welcome back"}</h1><p style={{ opacity: 0.7, fontSize: 14, margin: "0 0 20px" }}>{forFounder ? "Sign in with your founder account to open the dashboard." : "Sign in to your TradeDesk workspace."}</p></>}
        {mode === "forgot" && <><h1 style={{ fontSize: 26, margin: "0 0 4px" }}>Reset your password</h1><p style={{ opacity: 0.7, fontSize: 14, margin: "0 0 20px" }}>We will email you a link to choose a new one.</p></>}
        <Err>{err}</Err>
        {done === "reset" && <Ok>If an account exists for {f.email}, a reset link is on its way.</Ok>}

        {mode === "register" && <>
          <Field label="Your full name"><input style={inp} value={f.fullName} onChange={e => set("fullName", e.target.value)} autoComplete="name" /></Field>
          <Field label="Company name"><input style={inp} value={f.company} onChange={e => set("company", e.target.value)} autoComplete="organization" /></Field>
        </>}
        <Field label="Work email"><input style={inp} type="email" value={f.email} onChange={e => set("email", e.target.value)} autoComplete="email" /></Field>
        {mode === "register" && <Field label="Phone (optional)"><input style={inp} type="tel" value={f.phone} onChange={e => set("phone", e.target.value)} autoComplete="tel" /></Field>}
        {mode !== "forgot" && <Field label="Password" hint={mode === "register" ? "At least 8 characters." : undefined}><PasswordInput value={f.password} onChange={v => set("password", v)} autoComplete={mode === "register" ? "new-password" : "current-password"} /></Field>}

        {mode === "register" && <>
          <Field label="Your business type" hint={ed?.blurb}>
            <select style={{ ...inp, appearance: "auto" }} value={f.edition} onChange={e => set("edition", e.target.value)}>{VERTICAL_LIST.map(v => <option key={v.key} value={v.key} style={{ color: "#0F172A" }}>{v.title}</option>)}</select>
          </Field>
          <Field label="Country (optional)" hint={startingIn(f.country, f.seedMode)}>
            <select aria-label="Country" style={{ ...inp, appearance: "auto" }} value={f.country} onChange={e => setF(s => ({ ...s, country: e.target.value, seedMode: e.target.value === "Pakistan" ? "blank" : s.seedMode }))}><option value="" style={{ color: "#0F172A" }}>Choose your country</option>{COUNTRY_NAMES.map(c => <option key={c} value={c} style={{ color: "#0F172A" }}>{c}</option>)}</select>
          </Field>
          <Field label="Starting data">
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {[["sample", "Sample data", "Explore with fictional records"], ["blank", "Start empty", "Begin with your own business"]].map(([k, t, d]) => <button type="button" key={k} onClick={() => set("seedMode", k)} aria-pressed={f.seedMode === k} style={{ textAlign: "left", background: f.seedMode === k ? "rgba(99,102,241,0.25)" : "rgba(255,255,255,0.06)", border: `1.5px solid ${f.seedMode === k ? (THEMES[f.edition]?.accent || "#67E8F9") : "rgba(255,255,255,0.16)"}`, borderRadius: 10, padding: "10px 12px", color: "#fff", cursor: "pointer", fontFamily: "inherit" }}><div style={{ fontWeight: 800, fontSize: 13 }}>{t}</div><div style={{ fontSize: 11, opacity: 0.7 }}>{d}</div></button>)}
            </div>
          </Field>
          <label style={{ display: "flex", gap: 9, alignItems: "flex-start", fontSize: 12, opacity: 0.85, marginBottom: 16, cursor: "pointer", lineHeight: 1.5 }}><input type="checkbox" checked={f.agree} onChange={e => set("agree", e.target.checked)} style={{ marginTop: 2 }} /><span><Terms /></span></label>
        </>}

        <button type="submit" disabled={busy} style={{ ...btn, opacity: busy ? 0.7 : 1 }}>{busy ? "Please wait…" : mode === "register" ? "Create my account" : mode === "forgot" ? "Send reset link" : "Sign in"}</button>

        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, fontSize: 13, flexWrap: "wrap", gap: 8 }}>
          {mode === "login" && <><button type="button" style={link} onClick={() => go("forgot")}>Forgot password?</button><span style={{ opacity: 0.8 }}>New here? <button type="button" style={link} onClick={() => go("register")}>Create an account</button></span></>}
          {mode === "register" && <span style={{ opacity: 0.8 }}>Already have an account? <button type="button" style={link} onClick={() => go("login")}>Sign in</button></span>}
          {mode === "forgot" && <button type="button" style={link} onClick={() => go("login")}>Back to sign in</button>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "center", marginTop: 18, fontSize: 11, opacity: 0.55 }}><ShieldCheck size={13} /> Each business gets its own private workspace</div>
      </form>
    </Shell>
  );
}

// With a token (from our email) the link is only used up when the person saves, so an email scanner that opens the
// page cannot spend it. If saving then fails, the link has done its job and only the password step is repeated.
export function SetPassword({ backend, token, onDone, onForgot }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [opened, setOpened] = useState(!token);
  const submit = async e => { e.preventDefault(); if (pw.length < 8) return setErr("Use a password of at least 8 characters."); setErr(""); setBusy(true); try { if (!opened) { await backend.openResetLink(token); setOpened(true); } await backend.updatePassword(pw); onDone(); } catch (x) { setErr(x.message); setBusy(false); } };
  return <Shell backend={backend} onHome={onDone}><form onSubmit={submit} style={card}><h1 style={{ fontSize: 26, margin: "0 0 14px" }}>Choose a new password</h1><Err>{err}</Err><Field label="New password" hint="At least 8 characters."><PasswordInput value={pw} onChange={setPw} autoComplete="new-password" /></Field><button type="submit" disabled={busy} style={btn}>{busy ? "Saving…" : "Save password"}</button>{onForgot && !opened && <div style={{ marginTop: 16, textAlign: "center" }}><button type="button" style={link} onClick={onForgot}>Send me a new link</button></div>}</form></Shell>;
}

// Opened from the confirm-your-email link, signed in or not.
export function VerifyEmail({ backend, token, onDone }) {
  const [s, setS] = useState("busy"); const [err, setErr] = useState("");
  useEffect(() => { let dead = false; backend.confirmEmail(token).then(ok => { if (!dead) setS(ok ? "ok" : "bad"); }).catch(e => { if (!dead) { setErr(e.message); setS("error"); } }); return () => { dead = true; }; }, [backend, token]);
  if (s === "busy") return <Notice title="Confirming your email…" />;
  if (s === "ok") return <Notice title="Your email is confirmed" actions={<NoticeBtn primary onClick={onDone}>Continue</NoticeBtn>}>Thank you. We can now reach you about your workspace.</Notice>;
  return <Notice title="We could not confirm your email" actions={<NoticeBtn primary onClick={onDone}>Continue</NoticeBtn>}>{s === "bad" ? "This link has expired or is not complete. Sign in and choose \"Send the link\" to get a new one." : `${err} Please open the link again in a moment.`}</Notice>;
}

export function Notice({ title, children, actions }) {
  return <div style={wrap}><div className="td-aurora" /><div style={{ ...card, marginTop: 80, textAlign: "center" }}><h1 style={{ fontSize: 24, margin: "0 0 10px" }}>{title}</h1>{children && <div style={{ opacity: 0.8, lineHeight: 1.65, fontSize: 14, marginBottom: 18 }}>{children}</div>}<div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>{actions}</div></div></div>;
}
export const NoticeBtn = ({ children, onClick, primary }) => <button onClick={onClick} style={{ ...(primary ? btn : { ...btn, background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.2)" }), width: "auto", padding: "11px 20px", fontSize: 14 }}>{children}</button>;
