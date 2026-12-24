import { taxNumberLabel } from "./lib/settings.js";
import { fmtNum } from "./lib/config.js";

const words = f => { const s = f.replace(/_(id|fc)$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").trim().toLowerCase(); return { "open bal": "Opening balance", "pay terms": "Payment terms", "cust name": "Customer", "trade price": "Price", cust: "Customer", ntn: taxNumberLabel("taxNumberLabel"), strn: taxNumberLabel("salesTaxNumberLabel") }[s] || s[0].toUpperCase() + s.slice(1); };
const value = v => (/^-?\d{4,}(\.\d+)?$/.test(v) && !v.startsWith("0") ? fmtNum(v, v.includes(".") ? 2 : 0) : v);

/** Tells the person what happened to their changes when a colleague saved at the same time. Stays until they close it. */
export function MergeNotes({ notes, onUseMine, onClose }) {
  if (!notes.length) return null;
  const btn = { border: "none", borderRadius: 8, padding: "7px 12px", fontWeight: 800, fontSize: 12, cursor: "pointer", fontFamily: "inherit" };
  return <section role="status" aria-label="Changes by a colleague" style={{ position: "fixed", right: 14, bottom: 46, zIndex: 2500, width: "min(380px, calc(100vw - 28px))", maxHeight: "60vh", overflowY: "auto", background: "#fff", color: "#0F172A", border: "1.5px solid #FCD34D", borderRadius: 14, padding: 14, boxShadow: "0 12px 40px rgba(15,23,42,0.25)", fontFamily: "'DM Sans',system-ui,sans-serif", fontSize: 13, lineHeight: 1.5 }}>
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}><b>A colleague was working at the same time</b><button type="button" onClick={() => onClose()} style={{ ...btn, padding: "3px 8px", background: "none", color: "#475569" }}>Close</button></div>
    {notes.map(n => <div key={n.key} style={{ borderTop: "1px solid #E2E8F0", marginTop: 10, paddingTop: 10 }}>
      {n.what && <div style={{ fontWeight: 700 }}>{n.what}</div>}
      {n.text && <div>{n.text}</div>}
      {n.wait && <div role="alert" style={{ fontWeight: 700, color: "#9A5200" }}>Save or close what you are filling in first, then choose this again.</div>}
      {!n.fields && n.mine && <div style={{ marginTop: 6 }}><button type="button" onClick={() => onUseMine(n)} style={{ ...btn, background: "#4F46E5", color: "#fff" }}>Add it anyway</button></div>}
      {n.fields && <>
        <div>You both changed this. Your colleague's version is saved.</div>
        {n.fields.map(f => <div key={f.field} style={{ margin: "4px 0" }}>{words(f.field)}: saved <b>{value(f.theirs)}</b>, yours <b>{value(f.mine)}</b></div>)}
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}><button type="button" onClick={() => onUseMine(n)} style={{ ...btn, background: "#4F46E5", color: "#fff" }}>Use mine</button><button type="button" onClick={() => onClose(n)} style={{ ...btn, background: "#F1F5F9", color: "#0F172A" }}>Keep theirs</button></div>
      </>}
    </div>)}
  </section>;
}
