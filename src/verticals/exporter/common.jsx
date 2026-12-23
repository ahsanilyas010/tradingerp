// Shared building blocks for the Exporter edition screens: exchange-rate hook, dual-currency
// amounts (PKR and Rupiah always shown together), rate strip, small layout helpers.
import { useSyncExternalStore } from "react";
import { G } from "../../apt/AptCrm.jsx";
import { useTable, Pill } from "../shared.jsx";
import { fmt } from "../../lib/config.js";
import { fmtIdr, toPkr, toIdr, rateOn, per1000, idrPerPkr } from "../../lib/exportCalc.js";

// Which currency is shown first. Both are always shown; this only swaps the order.
let primary = "PKR";
const subs = new Set();
const subscribe = cb => { subs.add(cb); return () => subs.delete(cb); };
export const usePrimary = () => {
  const p = useSyncExternalStore(subscribe, () => primary);
  return [p, v => { primary = v; subs.forEach(f => f()); }];
};

// Today's rate (PKR per 1 IDR) and the dated history.
export function useFx(ctx) {
  const [rates] = useTable("fx_rates", [ctx.dataVersion]);
  const [history] = useTable("fx_history", [ctx.dataVersion]);
  const row = rates.find(r => r.code === "IDR");
  const rate = row?.rate || 0;
  return { rate, prev: row?.prev || rate, row, history, rateAt: d => rateOn(history, d, rate), ready: rate > 0 };
}

// [first, second] strings for an amount, in the preferred order. Give idr or pkr (or both).
export const dual = (p, { idr, pkr, rate, approx }) => {
  const a = fmt(pkr != null ? pkr : toPkr(idr, rate));
  const b = `${approx ? "≈ " : ""}${fmtIdr(idr != null ? idr : toIdr(pkr, rate))}`;
  return p === "PKR" ? [a, b] : [b, a];
};

export const Money = ({ idr, pkr, rate, approx, size = 11, bold = true, color, align }) => {
  const [p] = usePrimary();
  const [top, sub] = dual(p, { idr, pkr, rate, approx });
  return (
    <div style={{ lineHeight: 1.25, whiteSpace: "nowrap", textAlign: align }}>
      <div style={{ fontSize: size, fontWeight: bold ? 700 : 500, color: color || G.ink }}>{top}</div>
      <div style={{ fontSize: Math.max(9, size - 2), color: G.muted }}>{sub}</div>
    </div>
  );
};

export const perK = rate => per1000(rate).toFixed(2);

// Rate a document was booked at next to today's. For money still to be paid in Rupiah a higher
// rate today costs more PKR (red); a lower one costs less (green).
// Pass `paid` for money that has already left (an advance): there a higher rate today is the good case.
// Pass `neutral` for settled documents, where the move no longer matters.
export const RateCmp = ({ booked, today, paid, neutral }) => {
  const ch = booked ? (today - booked) / booked * 100 : 0;
  const flat = Math.abs(ch) < 0.05;
  const good = paid ? ch > 0 : ch < 0;
  return (
    <div style={{ lineHeight: 1.25, whiteSpace: "nowrap" }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: G.ink }}>{perK(booked)}</div>
      <div style={{ fontSize: 9, fontWeight: 700, color: flat || neutral ? G.muted : good ? G.mid : G.red }}>today {perK(today)} {flat ? "" : `${ch > 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(1)}%`}</div>
    </div>
  );
};

export const CurToggle = () => {
  const [p, set] = usePrimary();
  return (
    <div style={{ display: "inline-flex", border: `1.5px solid ${G.border}`, borderRadius: 8, overflow: "hidden", flexShrink: 0 }}>
      {[["PKR", "PKR first"], ["IDR", "Rp first"]].map(([k, l]) => <button key={k} onClick={() => set(k)} style={{ padding: "5px 10px", fontSize: 10, fontWeight: 700, border: "none", cursor: "pointer", background: p === k ? G.dark : G.bg, color: p === k ? G.white : G.ink }}>{l}</button>)}
    </div>
  );
};

// Slim strip at the top of every exporter screen: today's rate both ways + the order switch.
export const FxStrip = ({ fx, ctx, note }) => {
  const ch = fx.prev ? (fx.rate - fx.prev) / fx.prev * 100 : 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: G.pale, border: `1px solid ${G.border}`, borderRadius: 9, padding: "7px 12px", marginBottom: 12 }}>
      <span onClick={() => ctx.setTab("idr-pkr")} title="Open the IDR ⇄ PKR converter" style={{ fontSize: 12, fontWeight: 800, color: G.dark, cursor: "pointer" }}>Rp 1,000 = PKR {perK(fx.rate)}</span>
      <span style={{ fontSize: 11, color: G.muted, fontWeight: 600 }}>PKR 1 = Rp {idrPerPkr(fx.rate).toFixed(2)}</span>
      <span style={{ fontSize: 10, fontWeight: 700, color: Math.abs(ch) < 0.005 ? G.muted : ch > 0 ? G.red : G.mid }}>{ch > 0 ? "▲" : ch < 0 ? "▼" : ""} {Math.abs(ch).toFixed(2)}% vs previous</span>
      {note && <span style={{ fontSize: 10, color: G.muted }}>{note}</span>}
      <div style={{ flex: 1 }} />
      <CurToggle />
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
export const localWorkings = (row, { kg, cartons }) => {
  if (!row) return "No rate on file for this route";
  const k = Math.round(kg), min = Number(row.min_charge) || 0;
  if (row.basis === "kg") { const v = kg * row.rate; return `${k.toLocaleString()} kg × PKR ${row.rate}${v < min ? ` = ${fmt(v)}, minimum ${fmt(min)} applies` : ""}`; }
  if (row.basis === "carton") { const v = cartons * row.rate; return `${cartons} carton${cartons === 1 ? "" : "s"} × PKR ${row.rate}${v < min ? ` = ${fmt(v)}, minimum ${fmt(min)} applies` : ""}`; }
  const trips = Math.max(1, Math.ceil(kg / (Number(row.capacity_kg) || Infinity)));
  return `${trips} trip${trips === 1 ? "" : "s"} × ${fmt(row.rate)}${row.capacity_kg ? ` (up to ${Number(row.capacity_kg).toLocaleString()} kg each)` : ""}`;
};

export const Empty = ({ children }) => <div style={{ padding: 18, fontSize: 12, color: G.muted, textAlign: "center" }}>{children}</div>;
export const Loading = () => <Empty>Loading…</Empty>;
export const ModePill = ({ mode }) => <Pill text={mode === "Sea" ? "🚢 Sea" : "✈ Air"} color={mode === "Sea" ? G.blue : G.purple} bg={mode === "Sea" ? G.sky : "#F3E5F5"} />;
export const slabLabel = r => (r.max_kg == null ? `${r.min_kg} kg +` : `${r.min_kg}–${r.max_kg} kg`);
export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const nextId = (rows, prefix, w = 3) => `${prefix}-${String(Math.max(0, ...rows.map(r => parseInt((String(r.id).match(new RegExp(`^${prefix}-(\\d+)$`)) || [])[1] || 0, 10)).filter(n => n < 1e6)) + 1).padStart(w, "0")}`;
