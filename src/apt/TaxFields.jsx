// The tax part of a form: which taxes are on a line, and the totals under the lines. Both stay out of the way until the
// client has set taxes up under Company Settings.
import { G, Sel } from "./AptCrm.jsx";
import { CONFIG, fmtCur } from "../lib/config.js";
import { taxesOn, taxLabel, totalLines } from "../lib/taxes.js";
import { taxChoices, usualTaxes } from "../data/taxDocs.js";

export const linesTaxed = before => taxesOn() || !!before?.taxes;

/** Which taxes a line has. Left alone (`value` undefined) it follows the product, or the client's usual taxes. */
export function TaxPick({ side, productId, value, before, onChange }) {
  const choices = taxChoices(side, before), ids = value ?? (before && !before.taxes ? [] : usualTaxes(side, productId)), on = choices.filter(t => ids.includes(t.id));
  if (!choices.length) return null;
  const toggle = id => onChange(choices.map(t => t.id).filter(x => (x === id ? !ids.includes(x) : ids.includes(x))));
  return (
    <details style={{ gridColumn: "1/-1", fontSize: 11, color: G.muted, marginTop: -2 }}>
      <summary aria-label="Taxes on this line" style={{ cursor: "pointer", fontWeight: 600 }}>{on.length ? on.map(taxLabel).join(" + ") : "No tax"}</summary>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "6px 0 2px 14px" }}>
        {choices.map(t => <label key={t.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, color: G.ink, cursor: "pointer" }}><input type="checkbox" checked={ids.includes(t.id)} onChange={() => toggle(t.id)} /> {taxLabel(t)}</label>)}
      </div>
    </details>
  );
}

/** Subtotal, each tax and the total of a document that is being filled in or shown. */
export function TaxTotals({ doc, items = doc.items }) {
  const fmt = v => fmtCur(v, doc.shown_in), rows = totalLines(doc, items.reduce((s, i) => s + (Number(i.total ?? i.qty * i.rate) || 0), 0));
  if (!doc.taxes?.length) return <span style={{ fontWeight: 800, fontSize: 15, color: G.ink }}>Total: {fmt(doc.total)}</span>;
  return (
    <div style={{ minWidth: 240, fontSize: 12, color: G.muted }}>
      {rows.map(r => <div key={r.label} style={{ display: "flex", justifyContent: "space-between", gap: 20, padding: "2px 0", ...(r.strong ? { fontWeight: 800, fontSize: 15, color: G.ink } : {}) }}><span>{r.label}{r.strong ? ":" : ""}</span><span>{r.value < 0 ? `- ${fmt(-r.value)}` : fmt(r.value)}</span></div>)}
    </div>
  );
}

/** The taxes of a product: the client's usual ones, none at all, or its own. */
export function ProductTaxes({ value, onChange }) {
  const all = taxesOn() ? CONFIG.settings.taxes : [];
  if (!all.length) return null;
  const mode = !value ? "usual" : value.length ? "own" : "exempt", usual = all.filter(t => t.auto).map(t => t.name).join(", ") || "none";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Sel label="Tax" aria-label="Tax" value={mode} onChange={e => onChange(e.target.value === "usual" ? null : e.target.value === "exempt" ? [] : [all[0].id])}><option value="usual">Your usual taxes ({usual})</option><option value="exempt">Exempt, no tax</option><option value="own">Its own taxes</option></Sel>
      {mode === "own" && <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12, color: G.ink }}>{all.map(t => <label key={t.id} style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}><input type="checkbox" checked={value.includes(t.id)} onChange={() => onChange(all.map(x => x.id).filter(x => (x === t.id ? !value.includes(x) : value.includes(x))))} /> {taxLabel(t)}</label>)}</div>}
    </div>
  );
}
