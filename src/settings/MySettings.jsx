// My settings: what each person can change for themselves, whatever their role. Company-wide settings (invoice details,
// currency, tax) are on the Company settings screen and only the owner and admins can open those.
import { useState } from "react";
import { Check } from "lucide-react";
import { G, Inp, Sel, Btn } from "../apt/AptCrm.jsx";
import { Card } from "../verticals/shared.jsx";
import { getRuntime } from "../lib/runtime.js";
import { roleInfo } from "../lib/access.js";
import { THEMES } from "../lib/theme.js";
import { readPrefs, canHide, TEXT_SIZES, LOOKS } from "../lib/prefs.js";
import { getVertical } from "../verticals/index.js";

const Hint = ({ children }) => <div style={{ fontSize: 11, color: G.muted, lineHeight: 1.6 }}>{children}</div>;
const two = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 };

export default function MySettings({ ctx }) {
  const { backend, ws, onProfileSaved } = getRuntime();
  const edition = ws.tenant.edition, saved = readPrefs(ws.settings, edition);
  const [name, setName] = useState(ws.user.name);
  const [p, setP] = useState(saved);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setP(s => ({ ...s, [k]: v }));
  const screens = ctx.allScreens.filter(n => n.id !== "my-settings");
  const groups = [...new Set(screens.map(n => n.group))];
  const toggle = id => set("hidden", p.hidden.includes(id) ? p.hidden.filter(x => x !== id) : [...p.hidden, id]);
  const dirty = name.trim() !== ws.user.name || ["theme", "size", "start"].some(k => p[k] !== saved[k]) || [...p.hidden].sort().join() !== [...saved.hidden].sort().join();

  const save = async () => {
    if (name.trim().length < 2) return ctx.notify("Please enter your full name.", "err");
    setBusy(true);
    try {
      // "" keeps following the business type, so a default is never frozen into someone's settings.
      const settings = { theme: p.theme === edition ? "" : p.theme, size: p.size, start: p.start, hidden: p.hidden };
      await backend.saveProfile(name.trim(), settings);
      onProfileSaved(name.trim(), settings);
      ctx.notify("✅ Your settings are saved");
    } catch (e) { ctx.notify(`Not saved: ${e.message}`, "err"); } finally { setBusy(false); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 820 }}>
      <Card title="Your profile"><div style={{ padding: 16, ...two }}>
        <Inp label="Your name" aria-label="Your name" value={name} onChange={e => setName(e.target.value)} autoComplete="name" />
        <Inp label="Email you sign in with" aria-label="Email you sign in with" value={ws.user.email} readOnly />
        <Hint>Role: <b>{roleInfo(ws.role)?.label || ws.role}</b>. {roleInfo(ws.role)?.desc}.{ws.role !== "owner" && " Only the owner or an admin can change it, under Team."}</Hint>
      </div></Card>

      <Card title="Appearance" color={G.blue}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        <div role="radiogroup" aria-label="Colours" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {LOOKS.map(k => { const t = THEMES[k], on = p.theme === k; return (
            <button key={k} type="button" role="radio" aria-checked={on} onClick={() => set("theme", k)} style={{ display: "inline-flex", alignItems: "center", gap: 8, background: on ? G.pale : G.card, border: `2px solid ${on ? G.dark : G.border}`, borderRadius: 10, padding: "7px 11px", fontSize: 12, fontWeight: 700, color: G.ink, cursor: "pointer" }}>
              <span aria-hidden style={{ width: 26, height: 18, borderRadius: 5, background: `linear-gradient(90deg,${t.sidebar} 0 40%,${t.dark} 40% 75%,${t.accent} 75%)` }} />
              {getVertical(k).label}{k === edition && <span style={{ color: G.muted, fontWeight: 500 }}>(default)</span>}{on && <Check size={13} />}
            </button>); })}
        </div>
        <Sel label="Text size" aria-label="Text size" value={p.size} onChange={e => set("size", e.target.value)} style={{ maxWidth: 260 }}>{Object.entries(TEXT_SIZES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Sel>
      </div></Card>

      <Card title="Your menu" color={G.purple}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        <Sel label="Page to open when you sign in" aria-label="Page to open when you sign in" value={screens.some(n => n.id === p.start) ? p.start : "dashboard"} onChange={e => set("start", e.target.value)} style={{ maxWidth: 260 }}>{screens.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}</Sel>
        <Hint>Untick the pages you don't use to take them off your menu. Nothing is deleted, and your colleagues' menus stay the same.</Hint>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(180px,1fr))", gap: 14 }}>
          {groups.map(g => <fieldset key={g} style={{ border: "none", minWidth: 0 }}>
            <legend style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 5 }}>{g}</legend>
            {screens.filter(n => n.group === g).map(n => <label key={n.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "3px 0", color: G.ink, cursor: canHide(n.id) ? "pointer" : "default" }}>
              <input type="checkbox" checked={!canHide(n.id) || !p.hidden.includes(n.id)} disabled={!canHide(n.id)} onChange={() => toggle(n.id)} />{n.label}
            </label>)}
          </fieldset>)}
        </div>
      </div></Card>

      <div style={{ display: "flex", justifyContent: "flex-end" }}><Btn disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save my settings"}</Btn></div>
      <ChangePassword ctx={ctx} backend={backend} email={ws.user.email} />
    </div>
  );
}

function ChangePassword({ ctx, backend, email }) {
  const [now, setNow] = useState(""); const [next, setNext] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault();
    if (next.length < 8) return ctx.notify("Use a password of at least 8 characters.", "err");
    setBusy(true);
    try { await backend.changePassword(email, now, next); setNow(""); setNext(""); ctx.notify("✅ Your password is changed"); }
    catch (x) { ctx.notify(x.message, "err"); } finally { setBusy(false); }
  };
  return <Card title="Change your password" color={G.amber}><form onSubmit={submit} style={{ padding: 16 }}>
    <input type="text" value={email} readOnly autoComplete="username" hidden />
    <div style={two}>
      <Inp label="Current password" aria-label="Current password" type="password" value={now} onChange={e => setNow(e.target.value)} autoComplete="current-password" />
      <Inp label="New password (at least 8 characters)" aria-label="New password" type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" />
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><Btn v="secondary" disabled={!now || !next || busy}>{busy ? "Changing…" : "Change password"}</Btn></div>
  </form></Card>;
}
