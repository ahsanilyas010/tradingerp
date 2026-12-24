// For a client who signed up with sample data and is ready to start for real. Only the owner sees it, and only while
// sample records are still there (lib/workspace.js).
import { useState } from "react";
import { G, Inp, Btn } from "../apt/AptCrm.jsx";
import { Card } from "../verticals/shared.jsx";
import { CONFIG } from "../lib/config.js";
import { getDb } from "../data/mockApi.js";
import { getRuntime } from "../lib/runtime.js";
import { sampleRecords } from "../lib/workspace.js";

const WORD = "REMOVE";
export const hasSamples = () => CONFIG.tenant?.role === "owner" && sampleRecords(getDb(), CONFIG.vertical).found;

export const SamplesNote = ({ onOpen }) => (
  <div style={{ background: G.card, borderRadius: 9, padding: "10px 14px", border: `1.5px solid ${G.blue}`, fontSize: 12, color: G.ink, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
    <span><b>You are looking at sample data.</b> Remove it before you enter your own records, or your figures will be wrong.</span>
    <Btn sm onClick={onOpen}>Start with my own data</Btn>
  </div>
);

export const RemoveSamples = ({ ctx }) => {
  const [open, setOpen] = useState(false), [word, setWord] = useState(""), [busy, setBusy] = useState(false);
  if (!hasSamples()) return null;
  const { own } = sampleRecords(getDb(), CONFIG.vertical);
  const remove = async () => {
    setBusy(true);
    try { await getRuntime().startEmpty(); }
    catch (e) { setBusy(false); ctx.notify(e.conflict ? "A colleague saved something at the same moment, so nothing was removed. Please try again." : `Nothing was removed: ${e.message}`, "err"); }
  };
  return <Card title="Start with your own data" color={G.red}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12, fontSize: 12, color: G.ink, lineHeight: 1.6 }}>
    <div>This workspace still has the sample records it was opened with. Removing them empties every list, so you can start with your own customers, products and invoices. Your company details, settings and team stay.</div>
    {!open ? <div><Btn v="secondary" onClick={() => setOpen(true)}>Remove the sample records</Btn></div> : <>
      <div style={{ color: G.red, fontWeight: 700 }}>This removes every record in the workspace{own > 0 ? `, including about ${own.toLocaleString()} that you or your team added` : ""}. You cannot undo this yourself.</div>
      <div style={{ display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}>
        <div style={{ width: 220 }}><Inp label={`Type ${WORD} to confirm`} aria-label={`Type ${WORD} to confirm`} value={word} autoComplete="off" onChange={e => setWord(e.target.value)} /></div>
        <Btn disabled={busy || word.trim().toUpperCase() !== WORD} onClick={remove}>{busy ? "Removing…" : "Remove all records"}</Btn>
        <Btn v="ghost" disabled={busy} onClick={() => { setOpen(false); setWord(""); }}>Cancel</Btn>
      </div></>}
  </div></Card>;
};
