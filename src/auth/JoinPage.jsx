// Opened from an invite link (#join=TOKEN): create a login for the invited email, or sign in with an existing one.
import { useState, useEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { ROLES } from "../lib/access.js";
import { Notice, NoticeBtn, Shell, Field, Err, PasswordInput, inp, btn, link, card } from "./AuthPage.jsx";

export default function JoinPage({ backend, token, ws, onDone, onHome, onSignOut }) {
  const [info, setInfo] = useState(undefined); const [mode, setMode] = useState("create");
  const [f, setF] = useState({ fullName: "", password: "", agree: false }); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState(false);
  useEffect(() => { let on = true; backend.inviteInfo(token).then(i => on && setInfo(i)).catch(() => on && setInfo({ valid: false })); return () => { on = false; }; }, [backend, token]);
  if (info === undefined) return <Notice title="Checking your invitation…" />;
  if (!info.valid) return <Notice title="This invitation is not valid" actions={<NoticeBtn primary onClick={onHome}>Go to home</NoticeBtn>}>It may have expired, been cancelled, or already been used. Ask the person who invited you to send a new link.</Notice>;
  if (ws?.tenant && !busy) return <Notice title="You already have a workspace" actions={<><NoticeBtn primary onClick={onDone}>Continue</NoticeBtn><NoticeBtn onClick={onSignOut}>Sign out</NoticeBtn></>}>This login already belongs to a workspace. To accept the invitation to {info.company}, sign out and use the email {info.email}.</Notice>;

  if (confirm) return <Notice title="Check your email" actions={<NoticeBtn primary onClick={onHome}>Go to sign in</NoticeBtn>}>We sent a confirmation link to {info.email}. Open it, then sign in and you will land in the {info.company} workspace.</Notice>;
  const set = (k, v) => setF(s => ({ ...s, [k]: v }));
  const run = async fn => { setErr(""); setBusy(true); try { if ((await fn()) === "confirm") { setConfirm(true); return; } await onDone(); } catch (x) { setErr(x.message); } finally { setBusy(false); } };
  const submit = e => {
    e.preventDefault();
    if (ws) return run(() => backend.acceptInvite(token));                       // signed in with no workspace
    if (mode === "create") {
      if (f.fullName.trim().length < 2) return setErr("Please enter your full name.");
      if (f.password.length < 8) return setErr("Use a password of at least 8 characters.");
      if (!f.agree) return setErr("Please accept the terms to continue.");
      return run(async () => { const r = await backend.signUp({ email: info.email, password: f.password, fullName: f.fullName.trim(), inviteToken: token }); return r.needsConfirm ? "confirm" : undefined; });
    }
    if (!f.password) return setErr("Enter your password.");
    return run(async () => { await backend.signIn(info.email, f.password); await backend.acceptInvite(token); });
  };
  return (
    <Shell backend={backend} onHome={onHome}>
      <form onSubmit={submit} style={card} noValidate>
        <h1 style={{ fontSize: 26, margin: "0 0 4px", letterSpacing: "-0.02em" }}>Join {info.company}</h1>
        <p style={{ opacity: 0.7, fontSize: 14, margin: "0 0 20px" }}>You have been invited as <b>{ROLES[info.role]?.label || info.role}</b>.</p>
        <Err>{err}</Err>
        <Field label="Email (from your invitation)"><input style={{ ...inp, opacity: 0.7 }} value={info.email} readOnly /></Field>
        {ws ? <p style={{ fontSize: 13, opacity: 0.8, marginBottom: 14 }}>You are signed in as {ws.user.email}. {ws.user.email.toLowerCase() === info.email.toLowerCase() ? "Accept to join." : "This invitation was sent to a different email, so it will not work with this login."}</p> : <>
          {mode === "create" && <Field label="Your full name"><input style={inp} value={f.fullName} onChange={e => set("fullName", e.target.value)} autoComplete="name" /></Field>}
          <Field label={mode === "create" ? "Choose a password" : "Your password"} hint={mode === "create" ? "At least 8 characters." : undefined}><PasswordInput value={f.password} onChange={v => set("password", v)} autoComplete={mode === "create" ? "new-password" : "current-password"} /></Field>
          {mode === "create" && <label style={{ display: "flex", gap: 9, alignItems: "flex-start", fontSize: 12, opacity: 0.85, marginBottom: 16, cursor: "pointer", lineHeight: 1.5 }}><input type="checkbox" checked={f.agree} onChange={e => set("agree", e.target.checked)} style={{ marginTop: 2 }} /><span>I agree to the terms of service and privacy policy.</span></label>}
        </>}
        <button type="submit" disabled={busy} style={{ ...btn, opacity: busy ? 0.7 : 1 }}>{busy ? "Please wait…" : ws ? "Accept invitation" : mode === "create" ? "Create my login and join" : "Sign in and join"}</button>
        {!ws && <div style={{ marginTop: 16, fontSize: 13, textAlign: "center" }}>{mode === "create" ? <>Already have a TradeDesk login? <button type="button" style={link} onClick={() => { setMode("signin"); setErr(""); }}>Sign in instead</button></> : <button type="button" style={link} onClick={() => { setMode("create"); setErr(""); }}>Create a new login instead</button>}</div>}
        <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "center", marginTop: 18, fontSize: 11, opacity: 0.55 }}><ShieldCheck size={13} /> You will only see {info.company}'s workspace</div>
      </form>
    </Shell>
  );
}
