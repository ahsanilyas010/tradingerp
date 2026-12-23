// Site settings: everything about TradeDesk itself that can change without a new version of the site.
// Saved by founder_save_site_settings(), which checks the values again and refuses anyone who is not a founder.
import { useState, useEffect } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { G, Inp, Sel, Btn } from "../apt/AptCrm.jsx";
import { Card } from "../verticals/shared.jsx";
import { SITE, readSite, readPlans, changedFrom, setSite } from "../lib/site.js";
import { sections } from "../lib/siteText.js";
import { LEGAL, LegalText } from "../legal/Legal.jsx";
import { VERTICAL_LIST } from "../verticals/index.js";
import Landing from "../Landing.jsx";

// What can be edited: [setting, its name on the form, lines to show, how to write it]. One entry per choice in the list.
const LIST = "One item per line.", HEADED = 'Start each heading with "# ". The lines under it are its text.';
const WHOLE = 'Start a heading or a question with "# ". Every other line is a paragraph.';
const PAGES = {
  terms: [LEGAL.terms, [["terms", LEGAL.terms, 18, WHOLE]]],
  privacy: [LEGAL.privacy, [["privacy", LEGAL.privacy, 18, WHOLE]]],
  faq: ["Home page: questions", [["faq", "Questions and answers", 18, WHOLE]]],
  top: ["Home page: top", [["homeBadge", "Small line above the title", 1], ["homeTitle", "Title", 2], ["homeWords", "Words that take turns after the title", 6, LIST], ["homeIntro", "Text under the title", 3],
    ["homeNumbers", "Numbers", 4, 'One per line: the number, then " | ", then its name.'], ["homeTicker", "Moving line", 6, LIST]]],
  why: ["Home page: problems and gains", [["homeWhyTitle", "Title", 1], ["homeWhyIntro", "Text under the title", 2], ["homePains", "Problems", 11, HEADED], ["homeGains", "Gains", 11, HEADED]]],
  compare: ["Home page: comparison", [["homeCompareTitle", "Title", 1], ["homeCompare", "Table", 11, 'The first line names the columns. Separate the columns with " | ". "yes", "no", "partial" and "add-on" get their own colour.']]],
  editions: ["Home page: business types", [["homeEditionsTitle", "Title", 1], ["homeEditionsIntro", "Text under the title", 2], ...VERTICAL_LIST.map(v => [`homeFeatures_${v.key}`, v.title, 4, LIST])]],
  how: ["Home page: steps and ending", [["homeHowTitle", "Title of the steps", 1], ["homeSteps", "Steps", 8, HEADED], ["homeTags", "Labels under the steps", 5, LIST], ["homeEndTitle", "Last title", 1], ["homeEndText", "Last text", 2]]],
};
const REQUIRED = { terms: LEGAL.terms, privacy: LEGAL.privacy, faq: PAGES.faq[0] };
const LEGAL_NOTE = "Saving a change also updates the date on the page. Clients agreed to these when they registered, so tell them about important changes.";
const Hint = ({ children }) => <div style={{ fontSize: 11, color: G.muted, lineHeight: 1.6 }}>{children}</div>;
const two = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 };
const today = () => new Date().toLocaleDateString("en-CA");              // YYYY-MM-DD, local
const whole = (v, max) => /^\d+$/.test(String(v).trim()) && +v >= 1 && +v <= max;

/** Plans keep the id they were created with, so renaming one never moves the clients who are on it. */
export function withIds(plans) {
  const taken = new Set(["trial", ...plans.map(p => p.id).filter(Boolean)]);
  return plans.map(p => {
    if (p.id) return p;
    const base = p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "plan";
    let id = base; for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id); return { ...p, id };
  });
}

/** What is wrong with the form, in the founder's words, or "". */
export function problem(f, plans) {
  if (!/^[1-9]\d{7,14}$/.test(f.whatsapp.replace(/[\s()+-]/g, ""))) return "Enter the WhatsApp number with its country code, for example +92 342 1234567.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim())) return "Enter a valid contact email.";
  if (!plans.length) return "Add at least one plan.";
  if (plans.some(p => !p.name.trim() || p.name.trim().length > 40)) return "Every plan needs a name of up to 40 letters.";
  if (new Set(plans.map(p => p.name.trim().toLowerCase())).size < plans.length) return "Two plans have the same name.";
  if (plans.some(p => String(p.price).trim() === "" || !(+p.price >= 0 && +p.price <= 1e8))) return "Every plan needs a monthly price. Use 0 for a free plan.";
  if (!whole(f.trialDays, 999)) return "The free trial must be 1 to 999 days.";
  if (!whole(f.teamLimit, 9999)) return "People per workspace must be 1 to 9999.";
  const empty = Object.keys(REQUIRED).find(k => !sections(f[k]).length);
  return empty ? `"${REQUIRED[empty]}" cannot be empty.` : "";
}

export default function SiteSettings({ backend, saved, tenants, onSaved }) {
  const site = readSite(saved.public), savedPlans = readPlans(saved.private.plans);
  const [f, setF] = useState(site);
  const [plans, setPlans] = useState(savedPlans);
  const [page, setPage] = useState("terms"); const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null);
  const set = (k, v) => { setMsg(null); setF(s => ({ ...s, [k]: v })); };
  const setPlan = (i, k, v) => { setMsg(null); setPlans(ps => ps.map((p, j) => (j === i ? { ...p, [k]: v } : p))); };
  const dirty = Object.keys(SITE).some(k => String(f[k]) !== String(site[k])) || JSON.stringify(plans) !== JSON.stringify(savedPlans);
  const using = id => tenants.filter(t => id && t.plan === id).length;

  useEffect(() => {
    if (!dirty) return;
    const ask = e => e.preventDefault();
    window.addEventListener("beforeunload", ask); return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  const save = async () => {
    const wrong = problem(f, plans); if (wrong) return setMsg([wrong, false]);
    const next = { ...f, whatsapp: f.whatsapp.replace(/\D/g, ""), email: f.email.trim(), trialDays: +f.trialDays, teamLimit: +f.teamLimit };
    for (const k of ["terms", "privacy"]) if (next[k] !== site[k]) next[`${k}Date`] = today();
    const nextPlans = withIds(plans.map(p => ({ id: p.id, name: p.name.trim(), price: +p.price })));
    setBusy(true); setMsg(null);
    try {
      await backend.founderSaveSiteSettings(changedFrom(next), { plans: nextPlans });
      setSite(next); setF(next); setPlans(nextPlans);
      onSaved({ public: next, private: { plans: nextPlans } });
      setMsg(["Saved. The site uses these from now on.", true]);
    } catch (e) { setMsg([`Not saved: ${e.message}`, false]); } finally { setBusy(false); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 860 }}>
      <Card title="Contact details"><div style={{ padding: 16, ...two }}>
        <Inp label="WhatsApp number" aria-label="WhatsApp number" value={f.whatsapp} onChange={e => set("whatsapp", e.target.value)} inputMode="tel" />
        <Inp label="Contact email" aria-label="Contact email" type="email" value={f.email} onChange={e => set("email", e.target.value)} />
        <Hint>Shown on the home page, the terms and privacy pages, and to clients whose trial has ended.</Hint>
      </div></Card>

      <Card title="Plans and monthly prices" color={G.purple}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        {plans.map((p, i) => { const n = using(p.id); return (
          <div key={i} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Inp aria-label={`Plan ${i + 1} name`} placeholder="Plan name" value={p.name} onChange={e => setPlan(i, "name", e.target.value)} style={{ flex: "2 1 160px" }} />
            <Inp aria-label={`Plan ${i + 1} price`} placeholder="PKR a month" type="number" min="0" value={p.price} onChange={e => setPlan(i, "price", e.target.value)} style={{ flex: "1 1 120px" }} />
            <Btn sm v="ghost" disabled={n > 0} onClick={() => { setMsg(null); setPlans(ps => ps.filter((_, j) => j !== i)); }}><Trash2 size={12} /> Remove</Btn>
            <span style={{ fontSize: 11, color: G.muted, minWidth: 80 }}>{n ? `${n} ${n === 1 ? "client" : "clients"}` : "not in use"}</span>
          </div>); })}
        <div><Btn sm v="secondary" onClick={() => { setMsg(null); setPlans(ps => [...ps, { name: "", price: "" }]); }}><Plus size={12} /> Add a plan</Btn></div>
        <Hint>Prices are in PKR. Only you see them: they are used for the revenue estimate. You can remove a plan once no client is on it.</Hint>
      </div></Card>

      <Card title="Trial and team size" color={G.blue}><div style={{ padding: 16, ...two }}>
        <Inp label="Free trial, in days" aria-label="Free trial, in days" type="number" min="1" value={f.trialDays} onChange={e => set("trialDays", e.target.value)} />
        <Inp label="People per workspace" aria-label="People per workspace" type="number" min="1" value={f.teamLimit} onChange={e => set("teamLimit", e.target.value)} />
        <Hint>A new trial length counts for new sign-ups. Running trials keep their end date, which you can change per client under Customers.</Hint>
      </div></Card>

      <Card title="Text on the site" color={G.amber}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <Sel label="Which text" aria-label="Which text" value={page} onChange={e => { setPage(e.target.value); setPreview(false); }} style={{ width: 260 }}>{Object.entries(PAGES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Sel>
          <Btn sm v="secondary" onClick={() => setPreview(p => !p)}>{preview && LEGAL[page] ? "Back to editing" : "Preview"}</Btn>
        </div>
        {preview && LEGAL[page]
          ? <div style={{ background: "#0B1020", color: "#fff", borderRadius: 10, padding: 20, fontSize: 14, lineHeight: 1.65 }}><LegalText page={page} site={f} /></div>
          : PAGES[page][1].map(([k, label, rows, hint]) => (
            <div key={k} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
                <label htmlFor={`site-${k}`} style={{ fontSize: 12, fontWeight: 700, color: G.ink }}>{label}</label>
                {f[k] !== SITE[k] && <Btn sm v="ghost" onClick={() => set(k, SITE[k])}>Use the original text</Btn>}
              </div>
              <textarea id={`site-${k}`} value={f[k]} onChange={e => set(k, e.target.value)} rows={rows} style={{ width: "100%", boxSizing: "border-box", border: `1.5px solid ${G.border}`, borderRadius: 8, padding: 11, fontSize: 13, lineHeight: 1.55, fontFamily: "inherit", color: G.ink, background: G.bg, resize: "vertical" }} />
              {hint && <Hint>{hint}</Hint>}
            </div>))}
        <Hint>{LEGAL[page] ? <>{"{trialDays}"}, {"{teamLimit}"} and {"{email}"} show the values set above. {LEGAL_NOTE}</> : "Everyone who visits the site reads this, so promise only what TradeDesk does today."}</Hint>
      </div></Card>
      {preview && !LEGAL[page] && <div role="dialog" aria-label="Preview of the home page" style={{ position: "fixed", inset: 0, zIndex: 3000, overflowY: "auto", background: "#07111F" }}>
        <Landing site={f} onPick={() => {}} onSignIn={() => {}} onRegister={() => {}} />
        <div style={{ position: "fixed", bottom: 18, right: 18, zIndex: 3001 }}><Btn onClick={() => setPreview(false)}><X size={14} /> Close the preview</Btn></div>
      </div>}

      <div style={{ position: "sticky", bottom: 0, background: G.card, border: `1px solid ${G.border}`, borderRadius: 10, padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <span role="status" style={{ flex: 1, fontSize: 12, fontWeight: 700, color: msg ? (msg[1] ? G.mid : G.red) : G.muted }}>{msg ? msg[0] : dirty ? "You have unsaved changes." : ""}</span>
        <Btn v="secondary" disabled={!dirty || busy} onClick={() => { setF(site); setPlans(savedPlans); setMsg(null); }}>Undo changes</Btn>
        <Btn disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : "Save site settings"}</Btn>
      </div>
    </div>
  );
}
