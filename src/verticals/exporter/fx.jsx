// Exporter edition: IDR ⇄ PKR converter, today's rate, rate history and the rate at each stage.
import { useState, useMemo } from "react";
import { G, Inp, Btn, TblWrap, todayStr } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Pill, useTable } from "../shared.jsx";
import { sbPost } from "../../data/mockApi.js";
import { fmt } from "../../lib/config.js";
import { costConsignment, toPkr, toIdr, fmtIdr, idrPerPkr } from "../../lib/exportCalc.js";
import { useFx, usePrimary, dual, FxStrip, Chips, Row, Empty, Loading, perK } from "./common.jsx";
import { useLedger } from "./vendors.jsx";

const QUICK = { IDR: [100000, 1000000, 10000000, 100000000], PKR: [1000, 10000, 100000, 1000000] };

export const IdrPkrPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary(); const ledger = useLedger(ctx, fx);
  const [cons] = useTable("consignments", [ctx.dataVersion]); const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]);
  const [amt, setAmt] = useState("1000000"); const [from, setFrom] = useState("IDR"); const [custom, setCustom] = useState("");
  const [newRate, setNewRate] = useState(""); const [range, setRange] = useState(90);
  const stages = useMemo(() => {
    if (!fx.rate) return [];
    const out = [];
    ledger.forEach(l => {
      l.invoices.filter(i => i.balanceFc > 0).forEach(i => out.push({ stage: "Vendor invoice to pay", ref: i.vendor_inv_no || i.id, who: l.vendor.name, date: i.date, idr: i.balanceFc, then: i.rate, paid: false }));
      l.openAdvances.forEach(a => out.push({ stage: "Advance paid, invoice awaited", ref: a.id, who: l.vendor.name, date: a.date, idr: a.fc, then: a.rate, paid: true }));
    });
    cons.filter(c => c.status !== "Delivered").forEach(c => { const t = costConsignment(c, { freightRates: fr, localRates: lr }).totals; out.push({ stage: `Consignment · ${c.status}`, ref: c.id, who: `${c.mode} → ${c.arrival_city}`, date: c.booked_on, idr: t.purchaseIdr + t.freightIdr, then: c.fx_rate, paid: false }); });
    return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [ledger, cons, fr, lr, fx.rate]);
  if (!fx.ready) return <Loading />;
  const rate = Number(custom) > 0 ? Number(custom) / 1000 : fx.rate;
  const n = Number(amt) || 0;
  const out = from === "IDR" ? toPkr(n, rate) : toIdr(n, rate);
  const show = (v, cur) => (cur === "IDR" ? fmtIdr(v) : fmt(v));
  const to = from === "IDR" ? "PKR" : "IDR";
  const hist = fx.history.slice(-range);
  const lo = Math.min(...hist.map(h => h.rate)), hi = Math.max(...hist.map(h => h.rate)), mean = hist.reduce((s, h) => s + h.rate, 0) / (hist.length || 1);
  const W = 600, H = 150, pad = 8;
  const x = i => (hist.length > 1 ? pad + i * (W - 2 * pad) / (hist.length - 1) : W / 2), y = v => (hi > lo ? H - pad - (v - lo) / (hi - lo) * (H - 2 * pad) : H / 2);
  const line = hist.map((h, i) => `${x(i).toFixed(1)},${y(h.rate).toFixed(1)}`).join(" ");
  const ch = fx.prev ? (fx.rate - fx.prev) / fx.prev * 100 : 0;
  const payable = ledger.reduce((s, l) => s + l.payableFc, 0), openAdv = ledger.reduce((s, l) => s + l.openAdvanceFc, 0);
  const exposure = Math.max(0, payable - openAdv);
  const setRate = async () => {
    const k = Number(newRate);
    if (!(k >= 1 && k <= 100)) return ctx.notify("Enter PKR per Rp 1,000, for example 16.80", "err");
    await sbPost("upsert", { table: "fx_rates", key: "code", label: "Exchange rate", row: { ...fx.row, prev: fx.rate, rate: k / 1000 } });
    await sbPost("upsert", { table: "fx_history", key: "date", label: "Exchange rate history", row: { date: todayStr(), rate: k / 1000 } });
    ctx.notify(`✅ Today's rate set: Rp 1,000 = PKR ${k.toFixed(2)}`); setNewRate(""); ctx.bump();
  };
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note="The rate is set by hand; every document keeps the rate it was booked at." />
      <Grid cols={4}>
        <Stat l="Rp 1,000 in PKR" v={`PKR ${perK(fx.rate)}`} sub={`${ch >= 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(2)}% vs previous`} c={G.dark} />
        <Stat l="PKR 1 in Rupiah" v={`Rp ${idrPerPkr(fx.rate).toFixed(2)}`} sub={`PKR 1,000 = ${fmtIdr(toIdr(1000, fx.rate))}`} c={G.blue} />
        <Stat l={`Range, last ${range} days`} v={`${perK(lo)} – ${perK(hi)}`} sub={`average ${perK(mean)}`} c={G.purple} />
        {(() => { const [a, b] = dual(p, { idr: exposure, rate: fx.rate }); return <Stat l="Rupiah still to pay (net of advances)" v={a} sub={b} c={G.red} />; })()}
      </Grid>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14, alignItems: "start" }}>
        <Card title="Converter" color={G.blue}><div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
            <Inp label={`Amount in ${from === "IDR" ? "Rupiah (Rp)" : "PKR"}`} type="number" value={amt} onChange={e => setAmt(e.target.value)} style={{ flex: 1 }} />
            <Btn v="secondary" onClick={() => { setFrom(to); setAmt(String(Math.round(out))); }}>⇄ Swap</Btn>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{QUICK[from].map(v => <button key={v} onClick={() => setAmt(String(v))} style={{ padding: "4px 10px", borderRadius: 16, border: `1.5px solid ${G.border}`, background: Number(amt) === v ? G.dark : G.bg, color: Number(amt) === v ? G.white : G.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{show(v, from)}</button>)}</div>
          <div style={{ background: G.pale, borderRadius: 10, padding: 16, textAlign: "center" }}>
            <div style={{ fontSize: 11, color: G.muted, fontWeight: 700 }}>{show(n, from)} =</div>
            <div data-testid="fx-result" style={{ fontSize: 26, fontWeight: 800, color: G.dark }}>{show(out, to)}</div>
            <div style={{ fontSize: 10, color: G.muted, marginTop: 2 }}>at Rp 1,000 = PKR {perK(rate)} · PKR 1 = Rp {idrPerPkr(rate).toFixed(2)}{Number(custom) > 0 ? " (your own rate)" : " (today's rate)"}</div>
          </div>
          <Inp label="Try another rate (PKR per Rp 1,000, optional)" type="number" step="0.01" value={custom} placeholder={perK(fx.rate)} onChange={e => setCustom(e.target.value)} />
          <TblWrap compact heads={["Rupiah", "= PKR", "", "PKR", "= Rupiah"]} rows={QUICK.IDR.map((v, i) => [<span style={{ fontSize: 11 }}>{fmtIdr(v)}</span>, <b style={{ fontSize: 11 }}>{fmt(toPkr(v, rate))}</b>, "", <span style={{ fontSize: 11 }}>{fmt(QUICK.PKR[i])}</span>, <b style={{ fontSize: 11 }}>{fmtIdr(toIdr(QUICK.PKR[i], rate))}</b>])} />
        </div></Card>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Rate history (PKR per Rp 1,000)" right={<div style={{ display: "flex", gap: 4 }}>{[30, 90, 180].map(d => <button key={d} onClick={() => setRange(d)} style={{ padding: "3px 9px", borderRadius: 14, border: "1.5px solid rgba(255,255,255,0.6)", background: range === d ? G.white : "transparent", color: range === d ? G.dark : G.white, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{d}d</button>)}</div>}>
            <div style={{ padding: "12px 14px" }}>
              <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height: 150, display: "block" }} role="img" aria-label={`Exchange rate over the last ${range} days, between ${perK(lo)} and ${perK(hi)}`}>
                <line x1={pad} x2={W - pad} y1={y(mean)} y2={y(mean)} stroke={G.border} strokeDasharray="4 4" />
                <polygon points={`${pad},${H - pad} ${line} ${W - pad},${H - pad}`} fill={G.dark} opacity="0.08" />
                <polyline points={line} fill="none" stroke={G.dark} strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </svg>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: G.muted, fontWeight: 600, marginTop: 4 }}><span>{hist[0]?.date}</span><span>low {perK(lo)} · average {perK(mean)} · high {perK(hi)}</span><span>{hist[hist.length - 1]?.date}</span></div>
            </div>
          </Card>
          <Card title="Set today's rate" color={G.amber}><div style={{ padding: 14, display: "flex", gap: 8, alignItems: "flex-end" }}>
            <Inp label="PKR per Rp 1,000" type="number" step="0.01" value={newRate} placeholder={perK(fx.rate)} onChange={e => setNewRate(e.target.value)} style={{ flex: 1 }} />
            <Btn onClick={setRate}>Set rate</Btn>
          </div><div style={{ padding: "0 14px 12px", fontSize: 10, color: G.muted }}>New invoices, advances and consignments use this rate. Documents already booked keep their own.</div></Card>
        </div>
      </div>
      <Card title="The rate at each stage, compared with today" style={{ marginBottom: 14 }}>
        <TblWrap compact heads={["Stage", "Document", "Date", "Rupiah amount", "Rate then", "PKR then", "PKR at today's rate", "Difference"]} rows={stages.map(s => { const then = toPkr(s.idr, s.then), now = toPkr(s.idr, fx.rate), d = now - then; const good = s.paid ? d > 0 : d < 0; return [
          <Pill text={s.stage} color={s.paid ? G.purple : s.stage.startsWith("Consignment") ? G.blue : G.red} bg={s.paid ? "#F3E5F5" : s.stage.startsWith("Consignment") ? G.sky : G.pink} />,
          <div><b style={{ fontSize: 11 }}>{s.ref}</b><div style={{ fontSize: 9, color: G.muted }}>{s.who}</div></div>,
          <span style={{ fontSize: 10, color: G.muted }}>{s.date}</span>,
          <b style={{ fontSize: 11 }}>{fmtIdr(s.idr)}</b>,
          <span style={{ fontSize: 11 }}>{perK(s.then)}</span>,
          <span style={{ fontSize: 11 }}>{fmt(then)}</span>,
          <b style={{ fontSize: 11 }}>{fmt(now)}</b>,
          <span style={{ fontSize: 11, fontWeight: 700, color: Math.abs(d) < 1 ? G.muted : good ? G.mid : G.red }}>{Math.abs(d) < 1 ? "—" : `${d > 0 ? "+" : "−"}${fmt(Math.abs(d))}${Math.abs(d / (then || 1)) >= 0.0005 ? ` (${Math.abs(d / then * 100).toFixed(1)}%)` : ""}`}</span>,
        ]; })} />
        {!stages.length && <Empty>Nothing open: no unpaid invoices, open advances or consignments on the way.</Empty>}
        <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted }}>Red means the move in the rate costs you PKR; green means it works in your favour. For an advance already paid, a higher rate today is the good case.</div>
      </Card>
      <Card title="What a move in the rate does to the Rupiah you still have to pay" color={G.amber}><div style={{ padding: "10px 14px" }}>
        {exposure > 0 ? [-5, -2, 2, 5].map(m => <Row key={m} k={`Rupiah ${m > 0 ? "gets dearer" : "gets cheaper"} by ${Math.abs(m)}% (Rp 1,000 = PKR ${perK(fx.rate * (1 + m / 100))})`} v={<span style={{ color: m > 0 ? G.red : G.mid }}>{m > 0 ? "+" : "−"}{fmt(Math.abs(toPkr(exposure, fx.rate) * m / 100))}</span>} />) : <Empty>No net Rupiah payable right now.</Empty>}
        <div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>Based on unpaid vendor invoices of {fmtIdr(payable)} less open advances of {fmtIdr(openAdv)}.</div>
      </div></Card>
    </div>
  );
};
