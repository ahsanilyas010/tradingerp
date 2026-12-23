// Shared building blocks for the Exporter edition screens: amounts shown in both currencies (the document's own and the
// base currency), the rate strip and small layout helpers.
import { useSyncExternalStore } from "react";
import { G } from "../../apt/AptCrm.jsx";
import { Pill } from "../shared.jsx";
import { NeedRate } from "../money.jsx";
import { CONFIG, fmt, fmtCur } from "../../lib/config.js";
import { rateUnit, rateNumber } from "../../lib/currency.js";
import { toBase, toFc, localCost, localCurrency } from "../../lib/exportCalc.js";

// Which currency is shown first, the base ("base") or the foreign one ("fc"). Both are always shown; this only swaps them.
let primary = "base";
const subs = new Set();
const subscribe = cb => { subs.add(cb); return () => subs.delete(cb); };
export const usePrimary = () => {
  const p = useSyncExternalStore(subscribe, () => primary);
  return [p, v => { primary = v; subs.forEach(f => f()); }];
};

// [first, second] strings for an amount, in the preferred order. Give `fc` (with `doc`, anything that has a currency and
// a rate: a document, or today's rates) or `base`, or both. `parts` is a total over several currencies.
export const dual = (p, { fc, base, doc = {}, parts, currency = doc.currency, rate = doc.rate }) => {
  const own = CONFIG.currency, a = base != null ? fmt(base) : rate ? fmt(toBase(fc, rate)) : "no rate yet";
  const b = parts ? (parts.every(x => x.currency === own) ? "" : parts.map(x => fmtCur(x.fc, x.currency)).join(" + ")) : currency === own || (fc == null && !rate) ? "" : fmtCur(fc != null ? fc : toFc(base, rate), currency);
  return p === "base" || !b ? [a, b] : [b, a];
};

export const Money = ({ size = 11, bold = true, color, align, ...amount }) => {
  const [p] = usePrimary();
  const [top, sub] = dual(p, amount);
  return (
    <div style={{ lineHeight: 1.25, whiteSpace: "nowrap", textAlign: align }}>
      <div style={{ fontSize: size, fontWeight: bold ? 700 : 500, color: color || G.ink }}>{top}</div>
      <div style={{ fontSize: Math.max(9, size - 2), color: G.muted }}>{sub}</div>
    </div>
  );
};

// Rate a document was booked at next to today's. For money still to be paid in a foreign currency a higher
// rate today costs more (red); a lower one costs less (green).
// Pass `paid` for money that has already left (an advance): there a higher rate today is the good case.
// Pass `neutral` for settled documents, where the move no longer matters.
export const RateCmp = ({ doc, fx, paid, neutral }) => {
  if (doc.currency === fx.base) return <span style={{ color: G.muted }}>—</span>;
  const today = fx.rateOf(doc.currency), unit = rateUnit(today || doc.rate), ch = doc.rate && today ? (today - doc.rate) / doc.rate * 100 : 0;
  const flat = Math.abs(ch) < 0.05;
  const good = paid ? ch > 0 : ch < 0;
  return (
    <div style={{ lineHeight: 1.25, whiteSpace: "nowrap" }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: G.ink }}>{rateNumber(doc.rate, unit)}{unit > 1 && <span style={{ fontSize: 9, fontWeight: 500, color: G.muted }}> per {unit.toLocaleString("en-PK")}</span>}</div>
      <div style={{ fontSize: 9, fontWeight: 700, color: flat || neutral ? G.muted : good ? G.mid : G.red }}>{today ? `today ${rateNumber(today, unit)}` : "no rate today"} {flat ? "" : `${ch > 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(1)}%`}</div>
    </div>
  );
};

export const CurToggle = ({ fx }) => {
  const [p, set] = usePrimary();
  return (
    <div style={{ display: "inline-flex", border: `1.5px solid ${G.border}`, borderRadius: 8, overflow: "hidden", flexShrink: 0 }}>
      {[["base", `${fx.base} first`], ["fc", fx.codes.filter(fx.rateOf).length === 1 ? `${fx.currency} first` : "Foreign first"]].map(([k, l]) => <button key={k} onClick={() => set(k)} style={{ padding: "5px 10px", fontSize: 10, fontWeight: 700, border: "none", cursor: "pointer", background: p === k ? G.dark : G.bg, color: p === k ? G.white : G.ink }}>{l}</button>)}
    </div>
  );
};

// Slim strip at the top of every exporter screen: today's rate both ways + the order switch.
export const FxStrip = ({ fx, ctx, note }) => {
  if (!fx.rate) return <NeedRate ctx={ctx} fx={fx} />;
  const ch = fx.prev ? (fx.rate - fx.prev) / fx.prev * 100 : 0, others = fx.codes.filter(c => c !== fx.currency && fx.rateOf(c));
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: G.pale, border: `1px solid ${G.border}`, borderRadius: 9, padding: "7px 12px", marginBottom: 12 }}>
      <span onClick={() => ctx.setTab("idr-pkr")} title="Open exchange rates" style={{ fontSize: 12, fontWeight: 800, color: G.dark, cursor: "pointer" }}>{fx.text()}</span>
      <span style={{ fontSize: 11, color: G.muted, fontWeight: 600 }}>{others.length ? others.slice(0, 3).map(c => fx.text(c)).join(" · ") : fx.inverse()}</span>
      <span style={{ fontSize: 10, fontWeight: 700, color: Math.abs(ch) < 0.005 ? G.muted : ch > 0 ? G.red : G.mid }}>{ch > 0 ? "▲" : ch < 0 ? "▼" : ""} {Math.abs(ch).toFixed(2)}% vs previous</span>
      {note && <span style={{ fontSize: 10, color: G.muted }}>{note}</span>}
      <div style={{ flex: 1 }} />
      <CurToggle fx={fx} />
    </div>
  );
};

export const Chips = ({ options, value, onChange }) => (
  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
    {options.map(o => { const [k, l] = Array.isArray(o) ? o : [o, o]; const on = value === k; return <button key={k} onClick={() => onChange(k)} style={{ padding: "5px 11px", borderRadius: 20, border: `1.5px solid ${on ? G.dark : G.border}`, background: on ? G.dark : G.bg, color: on ? G.white : G.ink, fontSize: 10, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>{l}</button>; })}
  </div>
);

// Wider dialog than the core Modal, for cost sheets and line-item forms.
export const BigModal = ({ title, onClose, children, width = 1000 }) => (
  <div role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
    <div style={{ background: G.white, borderRadius: 14, width: "100%", maxWidth: width, maxHeight: "94vh", overflow: "auto", boxShadow: "0 24px 80px rgba(0,0,0,0.35)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", background: G.dark, borderRadius: "14px 14px 0 0", position: "sticky", top: 0, zIndex: 2 }}>
        <h3 style={{ margin: 0, color: G.white, fontSize: 15, fontWeight: 700 }}>{title}</h3>
        <button onClick={onClose} aria-label="Close" style={{ background: "rgba(255,255,255,0.12)", border: "none", borderRadius: 7, cursor: "pointer", padding: "4px 9px", color: G.white, fontSize: 15 }}>✕</button>
      </div>
      <div style={{ padding: 18 }}>{children}</div>
    </div>
  </div>
);

export const InfoGrid = ({ items, cols = 4 }) => (
  <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols},1fr)`, gap: 8, marginBottom: 12 }}>
    {items.map(([k, v]) => <div key={k} style={{ background: G.pale, borderRadius: 7, padding: "8px 11px", minWidth: 0 }}><div style={{ fontSize: 8, fontWeight: 700, color: G.muted, textTransform: "uppercase", letterSpacing: "0.05em" }}>{k}</div><div style={{ fontSize: 12, fontWeight: 600, color: G.ink, overflow: "hidden", textOverflow: "ellipsis" }}>{v}</div></div>)}
  </div>
);

export const Row = ({ k, v, strong, color }) => (
  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: strong ? "8px 0" : "5px 0", borderBottom: strong ? "none" : `1px solid ${G.pale}`, fontWeight: strong ? 800 : 400, fontSize: strong ? 14 : 12 }}>
    <span style={{ color: strong ? G.ink : G.muted }}>{k}</span><span style={{ color: color || G.ink, fontWeight: strong ? 800 : 700, textAlign: "right" }}>{v}</span>
  </div>
);

// How a local delivery charge was worked out, in words.
export const localWorkings = (row, load) => {
  if (!row) return "No rate on file for this route";
  const { kg, cartons } = load, cur = localCurrency(row), show = v => fmtCur(v, cur), min = Number(row.min_charge) || 0;
  if (row.basis === "trip") { const trips = Math.max(1, Math.ceil(kg / (Number(row.capacity_kg) || Infinity))); return `${trips} trip${trips === 1 ? "" : "s"} × ${show(row.rate)}${row.capacity_kg ? ` (up to ${Number(row.capacity_kg).toLocaleString()} kg each)` : ""}`; }
  const n = row.basis === "kg" ? kg : cartons, v = n * row.rate, what = row.basis === "kg" ? `${Math.round(kg).toLocaleString()} kg` : `${cartons} carton${cartons === 1 ? "" : "s"}`;
  return `${what} × ${cur} ${row.rate}${v < localCost(row, load) ? ` = ${show(v)}, minimum ${show(min)} applies` : ""}`;
};

export const Empty = ({ children }) => <div style={{ padding: 18, fontSize: 12, color: G.muted, textAlign: "center" }}>{children}</div>;
export const Loading = () => <Empty>Loading…</Empty>;
export const ModePill = ({ mode }) => <Pill text={mode === "Sea" ? "🚢 Sea" : "✈ Air"} color={mode === "Sea" ? G.blue : G.purple} bg={mode === "Sea" ? G.sky : "#F3E5F5"} />;
export const slabLabel = r => (r.max_kg == null ? `${r.min_kg} kg +` : `${r.min_kg}–${r.max_kg} kg`);
export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const nextId = (rows, prefix, w = 3) => `${prefix}-${String(Math.max(0, ...rows.map(r => parseInt((String(r.id).match(new RegExp(`^${prefix}-(\\d+)$`)) || [])[1] || 0, 10)).filter(n => n < 1e6)) + 1).padStart(w, "0")}`;
