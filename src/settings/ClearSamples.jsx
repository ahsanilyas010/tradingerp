// For a client who signed up with sample data and is ready to start for real: a note on the dashboard and a card at the top
// of Company Settings. Only the owner sees them, and only while there are samples to clear (lib/samples.js).
import { useState } from "react";
import { G, Inp, Btn } from "../apt/AptCrm.jsx";
import { Card } from "../verticals/shared.jsx";
import { CONFIG } from "../lib/config.js";
import { getRuntime } from "../lib/runtime.js";
import { currentPlan } from "../lib/samples.js";

const WORD = "CLEAR";
const plan = () => (CONFIG.tenant?.role === "owner" && getRuntime().ws?.tenant?.seed_mode !== "blank" ? currentPlan(CONFIG.vertical) : null);
export const hasSamples = () => (plan()?.removed || 0) > 0;

export const SamplesNote = ({ onOpen }) => (
  <div style={{ background: G.card, borderRadius: 9, padding: "10px 14px", border: `1.5px solid ${G.blue}`, fontSize: 12, color: G.ink, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
    <span><b>This workspace has sample data in it.</b> Clear it when you are ready to start with your own records.</span>
    <Btn sm onClick={onOpen}>Clear sample data</Btn>
  </div>
);

const KINDS = [["customers", "customer"], ["vendors", "vendor"], ["products", "product"], ["invoices", "invoice"], ["vendors_purchases", "purchase"], ["payments", "payment"], ["expenses", "expense"], ["bank_accounts", "bank account"]];
const some = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const LISTED = 12;

export const ClearSamples = ({ ctx }) => {
  const [open, setOpen] = useState(false), [word, setWord] = useState(""), [busy, setBusy] = useState(false);
  if (!hasSamples()) return null;
  const { removed, count, own, kept } = plan(), counts = KINDS.map(([t, w]) => [count(t), w]).filter(([n]) => n), rest = removed - counts.reduce((s, [n]) => s + n, 0);
  const names = kept.map(([, r]) => r.name || r.full_name || r.id);
  const clear = async () => {
    setBusy(true);
    try { await getRuntime().clearSamples(); }
    catch (e) { setBusy(false); ctx.notify(e.conflict ? "A colleague saved something at the same moment, so nothing was cleared. Please try again." : `Nothing was cleared: ${e.message}`, "err"); }
  };
  const line = { margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 };
  return <Card title="Sample data" color={G.blue}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12, fontSize: 12, color: G.ink, lineHeight: 1.6 }}>
    <div>This workspace still has the made-up records it was opened with. Clear them to start with your own customers, products and invoices.</div>
    {!open ? <div><Btn onClick={() => setOpen(true)}>Clear sample data</Btn></div> : <>
      <div><b style={{ color: G.red }}>This will be deleted for everyone in your team:</b>
        <ul style={line}><li>{[...counts.map(([n, w]) => some(n, w)), ...(rest ? [some(rest, "other sample record")] : [])].join(", ")}</li><li>A sample goes even if you changed a detail in it, such as a price or a phone number.</li></ul></div>
      <div><b>This stays:</b>
        <ul style={line}><li>Your company details, settings, team and logins</li>
          {own > 0 && <li>{some(own, "record")} that you or your team added or renamed</li>}
          {names.length > 0 && <li>{some(names.length, "sample")} that your own records use: {names.slice(0, LISTED).join(", ")}{names.length > LISTED ? ` and ${names.length - LISTED} more` : ""}</li>}</ul></div>
      <div style={{ color: G.red, fontWeight: 700 }}>You cannot undo this yourself.</div>
      <div style={{ display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}>
        <div style={{ width: 220 }}><Inp label={`Type ${WORD} to confirm`} aria-label={`Type ${WORD} to confirm`} value={word} autoComplete="off" onChange={e => setWord(e.target.value)} /></div>
        <Btn v="danger" disabled={busy || word.trim().toUpperCase() !== WORD} onClick={clear}>{busy ? "Clearing…" : "Delete the sample data"}</Btn>
        <Btn v="ghost" disabled={busy} onClick={() => { setOpen(false); setWord(""); }}>Cancel</Btn>
      </div></>}
  </div></Card>;
};
