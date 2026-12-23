// Exporter edition: today's exchange rates, converter, rate history and the rate at each stage.
import { isDone, stepName } from "../../lib/flows.js";
import { useState, useMemo } from "react";
import { G, Sel, TblWrap } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Pill, useTable } from "../shared.jsx";
import { fmt, fmtCur } from "../../lib/config.js";
import { isZero, rateUnit, rateNumber, currencyName } from "../../lib/currency.js";
import { costConsignment, toBase, byCurrency, sumBase } from "../../lib/exportCalc.js";
import { usePrimary, dual, FxStrip, Row, Empty, Loading } from "./common.jsx";
import { useFx, RatesCard, Converter } from "../money.jsx";
import { useLedger } from "./vendors.jsx";

const History = ({ fx }) => {
  const [code, setCode] = useState(fx.currency), [range, setRange] = useState(90);
  const hist = fx.historyOf(code).slice(-range), unit = rateUnit(fx.rateOf(code)), show = v => rateNumber(v, unit);
  const lo = Math.min(...hist.map(h => h.rate)), hi = Math.max(...hist.map(h => h.rate)), mean = hist.reduce((s, h) => s + h.rate, 0) / (hist.length || 1);
  const W = 600, H = 150, pad = 8;
  const x = i => pad + i * (W - 2 * pad) / (hist.length - 1), y = v => (hi > lo ? H - pad - (v - lo) / (hi - lo) * (H - 2 * pad) : H / 2);
  const line = hist.map((h, i) => `${x(i).toFixed(1)},${y(h.rate).toFixed(1)}`).join(" ");
  return (
    <Card title={`Rate history (${fx.base} per ${code} ${unit.toLocaleString("en-PK")})`} right={<div style={{ display: "flex", gap: 4, alignItems: "center" }}><Sel aria-label="Currency shown" value={code} onChange={e => setCode(e.target.value)} style={{ width: 90 }}>{fx.codes.map(c => <option key={c}>{c}</option>)}</Sel>{[30, 90, 180].map(d => <button key={d} title={`The last ${d} rates`} onClick={() => setRange(d)} style={{ padding: "3px 9px", borderRadius: 14, border: "1.5px solid rgba(255,255,255,0.6)", background: range === d ? G.white : "transparent", color: range === d ? G.dark : G.white, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{d}</button>)}</div>}>
      {hist.length < 2 ? <Empty>{hist.length ? `One rate so far: ${fx.text(code)}, set on ${hist[0].date}.` : `No ${code} rate yet.`} The chart appears once there are two.</Empty> : <div style={{ padding: "12px 14px" }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height: 150, display: "block" }} role="img" aria-label={`${currencyName(code)} rate from ${hist[0].date}, between ${show(lo)} and ${show(hi)}`}>
          <line x1={pad} x2={W - pad} y1={y(mean)} y2={y(mean)} stroke={G.border} strokeDasharray="4 4" />
          <polygon points={`${pad},${H - pad} ${line} ${W - pad},${H - pad}`} fill={G.dark} opacity="0.08" />
          <polyline points={line} fill="none" stroke={G.dark} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: G.muted, fontWeight: 600, marginTop: 4 }}><span>{hist[0].date}</span><span>low {show(lo)} · average {show(mean)} · high {show(hi)}</span><span>{hist[hist.length - 1].date}</span></div>
      </div>}
    </Card>
  );
};

export const RatesPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary(); const ledger = useLedger(ctx);
  const [cons] = useTable("consignments", [ctx.dataVersion]); const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]);
  const stages = useMemo(() => {
    const out = [];
    ledger.forEach(l => {
      l.invoices.filter(i => i.balanceFc > 0).forEach(i => out.push({ stage: "Vendor invoice to pay", ref: i.vendor_inv_no || i.id, who: l.vendor.name, date: i.date, currency: i.currency, fc: i.balanceFc, then: i.rate, paid: false }));
      l.openAdvances.forEach(a => out.push({ stage: "Advance paid, invoice awaited", ref: a.id, who: l.vendor.name, date: a.date, currency: a.currency, fc: a.fc, then: a.rate, paid: true }));
    });
    ctx.invoices.filter(i => i.due_fc > 0).forEach(i => out.push({ stage: "Customer invoice to collect", ref: i.id, who: i.custName, date: i.date, currency: i.currency, fc: i.due_fc, then: i.fx_rate, paid: true }));
    cons.filter(c => !isDone("consignment", c, "stock_in")).forEach(c => { const r = costConsignment(c, { freightRates: fr, localRates: lr, rateOf: fx.rateOf }); out.push({ stage: `Consignment · ${stepName("consignment", c.status, c)}`, ref: c.id, who: `${c.mode} → ${c.arrival_city}`, date: c.booked_on, currency: r.currency, fc: r.totals.purchaseFc + r.totals.freightFc, then: r.rate, paid: false }); });
    return out.filter(s => s.currency !== fx.base).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [ledger, cons, fr, lr, fx, ctx.invoices]);
  if (!fx.ready) return <Loading />;
  // What is still to pay in each foreign currency, less what the vendors already hold.
  const net = byCurrency(ledger.flatMap(l => l.net)).filter(x => x.currency !== fx.base && x.fc > 0), exposure = sumBase(net, fx.rateOf);
  const [a, b] = dual(p, { parts: net, base: exposure });
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note="Every document keeps the rate it was booked at." />
      <Grid cols={3}>
        <Stat l="Currencies" v={fx.codes.length} sub={`books kept in ${fx.base}`} c={G.dark} />
        <Stat l="Without a rate" v={fx.codes.filter(c => !fx.rateOf(c)).length} sub={fx.codes.filter(c => !fx.rateOf(c)).join(", ") || "all have one"} c={G.amber} />
        <Stat l="Still to pay abroad (net of advances)" v={a} sub={b} c={G.red} />
      </Grid>
      <div style={{ marginBottom: 14 }}><RatesCard ctx={ctx} fx={fx} extra={{ head: "Still to pay", cell: code => { const x = net.find(n => n.currency === code); return <span style={{ fontSize: 11 }}>{x ? fmtCur(x.fc, code) : "—"}</span>; } }} /></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 14, marginBottom: 14, alignItems: "start" }}><Converter fx={fx} /><History fx={fx} /></div>
      <Card title="The rate at each stage, compared with today" style={{ marginBottom: 14 }}>
        <TblWrap compact heads={["Stage", "Document", "Date", "Amount", "Rate then", `${fx.base} then`, `${fx.base} at today's rate`, "Difference"]} rows={stages.map(s => { const today = fx.rateOf(s.currency), then = toBase(s.fc, s.then), now = toBase(s.fc, today), d = now - then, none = !today || isZero(d, fx.base); const good = s.paid ? d > 0 : d < 0; return [
          <Pill text={s.stage} color={s.paid ? G.purple : s.stage.startsWith("Consignment") ? G.blue : G.red} bg={s.paid ? "#F3E5F5" : s.stage.startsWith("Consignment") ? G.sky : G.pink} />,
          <div><b style={{ fontSize: 11 }}>{s.ref}</b><div style={{ fontSize: 9, color: G.muted }}>{s.who}</div></div>,
          <span style={{ fontSize: 10, color: G.muted }}>{s.date}</span>,
          <b style={{ fontSize: 11 }}>{fmtCur(s.fc, s.currency)}</b>,
          <span style={{ fontSize: 11 }}>{fx.text(s.currency, s.then)}</span>,
          <span style={{ fontSize: 11 }}>{fmt(then)}</span>,
          <b style={{ fontSize: 11 }}>{today ? fmt(now) : "no rate today"}</b>,
          <span style={{ fontSize: 11, fontWeight: 700, color: none ? G.muted : good ? G.mid : G.red }}>{none ? "—" : `${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}${Math.abs(d / (then || 1)) >= 0.0005 ? ` (${Math.abs(d / then * 100).toFixed(1)}%)` : ""}`}</span>,
        ]; })} />
        {!stages.length && <Empty>Nothing open: no unpaid invoices, open advances or consignments on the way.</Empty>}
        <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted }}>Red means the move in the rate costs you {fx.base}; green means it works in your favour. For an advance already paid, or money a customer still owes you, a higher rate today is the good case.</div>
      </Card>
      <Card title="What a move in the rates does to what you still have to pay abroad" color={G.amber}><div style={{ padding: "10px 14px" }}>
        {exposure > 0 ? [-5, -2, 2, 5].map(m => <Row key={m} k={`${fx.base} ${m > 0 ? "gets weaker" : "gets stronger"} by ${Math.abs(m)}%`} v={<span style={{ color: m > 0 ? G.red : G.mid }}>{m > 0 ? "+" : "−"}{fmt(Math.abs(exposure * m / 100))}</span>} />) : <Empty>Nothing to pay abroad right now.</Empty>}
        <div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>Based on unpaid vendor invoices less open advances, at today's rates.</div>
      </div></Card>
    </div>
  );
};
