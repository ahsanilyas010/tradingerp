// Exporter edition: consignments from the supplier's country to the client's. Each line can travel with a different
// freight company and be forwarded to a different city; the cost sheet shows landed cost per unit.
import { useState, useMemo, useRef } from "react";
import { G, Inp, Sel, Btn, TblWrap, todayStr } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill, useTable } from "../shared.jsx";
import { sbPost } from "../../data/mockApi.js";
import { fmt, fmtCur, roundMoney } from "../../lib/config.js";
import { isZero } from "../../lib/currency.js";
import { openPrintable } from "../../lib/invoiceDoc.js";
import { celebrate } from "../../ui/motion.jsx";
import { costConsignment, quoteFreight, quoteLocal, latestPrices, toBase, toFc, convert, suggestPrice, currencyOf, FREIGHT_MODES, LOCAL_BASIS } from "../../lib/exportCalc.js";
import { usePrimary, dual, Money, FxStrip, Chips, BigModal, InfoGrid, Row, Empty, Loading, ModePill, slabLabel, localWorkings, esc, nextId } from "./common.jsx";
import { useFx, useRateField, rememberRate, CurrencySel } from "../money.jsx";
import { isDone, isFinished, nextStep, phaseOf, stepFilters, stepName, stepsOf, taken } from "../../lib/flows.js";
import { options, startWith, country, shipmentRef } from "../../lib/settings.js";

const STAGE_C = { Sourcing: [G.muted, "#EEF2F3"], Packed: [G.blue, G.sky], "With Cargo Co.": [G.purple, "#F3E5F5"], "In Transit": [G.blue, G.sky], Arrived: [G.amber, "#FFF4E5"], "Local Delivery": [G.amber, "#FFF4E5"], Delivered: [G.mid, G.pale] };
const FLOW = "consignment", inStock = c => isDone(FLOW, c, "stock_in"), nextName = c => nextStep(FLOW, c)?.name;
const StagePill = ({ c: row }) => { const [c, b] = STAGE_C[row.status] || [G.dark, G.pale]; return <Pill text={stepName(FLOW, row.status, row)} color={c} bg={b} />; };
const plusDays = (d, n) => !d ? "" : new Date(new Date(d).getTime() + n * 864e5).toISOString().slice(0, 10);

export const ConsignmentsPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary();
  const [rows, reload] = useTable("consignments", [ctx.dataVersion]);
  const [carriers] = useTable("freight_carriers", [ctx.dataVersion]); const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]);
  const [q, setQ] = useState(""); const [stage, setStage] = useState("All"); const [viewId, setViewId] = useState(null); const [form, setForm] = useState(null);
  const moving_ = useRef(new Set());                      // consignments being moved right now (blocks a double click)
  const costed = useMemo(() => rows.map(c => ({ c, r: costConsignment(c, { freightRates: fr, localRates: lr, rateOf: fx.rateOf }) })).sort((a, b) => String(b.c.booked_on).localeCompare(String(a.c.booked_on))), [rows, fr, lr, fx]);
  if (!fx.ready) return <Loading />;
  const name = id => carriers.find(x => x.id === id)?.name || id;
  const fil = costed.filter(({ c }) => (stage === "All" || c.status === stage) && (!q || `${c.id} ${c.ref} ${c.doc_no} ${c.arrival_city} ${(c.lines || []).map(l => l.product_name).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const moving = costed.filter(({ c }) => phaseOf(FLOW, c));
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const allKg = sum(costed, x => x.r.totals.kg), allFreight = sum(costed, x => x.r.totals.freightBase);
  const advance = async c0 => {
    if (moving_.current.has(c0.id)) return;
    moving_.current.add(c0.id);
    try {
      const c = (await sbPost("list", { table: "consignments" }))?.find?.(x => x.id === c0.id) || c0;   // the latest stage, not the one on screen
      const step = nextStep(FLOW, c); if (!step) return;
      const receiving = step.does === "stock_in";
      const lines = (c.lines || []).map(l => ({ ...l }));
      // Receive the stock first, line by line, and only take the step if every line went in.
      if (receiving) {
        const known = new Set(((await sbPost("list", { table: "products" })) || []).map(p => p.id));
        const missing = lines.filter(l => !l.received && !known.has(l.product_id)).map(l => l.product_name || l.product_id);
        if (missing.length) return ctx.notify(`Not marked ${step.name}: ${missing.join(", ")} no longer exist in Products. Nothing was received into stock.`, "err");
        // Each line that goes into stock is flagged `received` and saved straight away, so if a later line fails the
        // next click only receives the lines that are still missing and nothing is counted twice.
        const failed = [];
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].received) continue;
          try {
            await sbPost("adjust_stock", { pid: lines[i].product_id, delta: Number(lines[i].qty), ordered: true, purchase_id: lines[i].purchase_id, unit_cost: toBase(lines[i].unit_price_fc, c.fx_rate) });
            lines[i] = { ...lines[i], received: true };
            await sbPost("upsert", { table: "consignments", label: "Consignment", row: { ...c, lines } });
          } catch { failed.push(lines[i].product_name || lines[i].product_id); break; }
        }
        if (failed.length) { await ctx.loadData(true); reload(); return ctx.notify(`Not marked ${step.name}: stock could not be updated for ${failed.join(", ")}. Lines already received are remembered, so click again once it is fixed and nothing is counted twice.`, "err"); }
      }
      await sbPost("upsert", { table: "consignments", label: "Consignment", row: { ...c, lines, ...taken(FLOW, c, step), ...(receiving ? { delivered_on: todayStr() } : {}) } });
      if (receiving) { await ctx.loadData(true); ctx.notify(`📦 ${c.id} → ${step.name} · ${(c.lines || []).length} products received into stock`); celebrate(); }
      else ctx.notify(`✅ ${c.id} → ${step.name}`);
      reload();
    } finally { moving_.current.delete(c0.id); }
  };
  const view = viewId ? rows.find(c => c.id === viewId) : null;
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note="Each consignment is costed at the rate of its booking date." />
      <Toolbar>
        <Search value={q} onChange={setQ} placeholder="Search consignment, AWB / B/L, product…" />
        <Sel value={stage} onChange={e => setStage(e.target.value)} style={{ width: 170 }}><option>All</option>{stepFilters(FLOW, rows).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Sel>
        <Btn sm onClick={() => setForm({})}>+ New Consignment</Btn>
        <Btn sm v="secondary" onClick={() => ctx.exportCsv("consignments.csv", fil.map(({ c, r }) => ({ id: c.id, ref: c.ref, mode: c.mode, arrival: c.arrival_city, status: stepName(FLOW, c.status, c), booked: c.booked_on, eta: c.eta, kg: Math.round(r.totals.kg), cartons: r.totals.cartons, currency: r.currency, rate: r.rate, goods: roundMoney(r.totals.purchaseBase), freight: roundMoney(r.totals.freightBase), other: roundMoney(r.totals.otherBase), local: roundMoney(r.totals.localBase), landed: roundMoney(r.totals.landedBase), landed_fc: roundMoney(r.totals.landedFc, r.currency) })), [["id", "Consignment"], ["ref", "Ref"], ["mode", "Mode"], ["arrival", "Arrival city"], ["status", "Stage"], ["booked", "Booked"], ["eta", "ETA"], ["kg", "Kg"], ["cartons", "Cartons"], ["goods", `Goods ${fx.base}`], ["freight", `Freight ${fx.base}`], ["other", `Other ${fx.base}`], ["local", `Local delivery ${fx.base}`], ["landed", `Landed ${fx.base}`], ["currency", "Currency"], ["rate", `Rate (${fx.base} per 1)`], ["landed_fc", "Landed in that currency"]])}>⬇ Export</Btn>
      </Toolbar>
      <Grid cols={4}>
        <Stat l="Active consignments" v={costed.filter(x => !isFinished(FLOW, x.c)).length} sub={`${costed.length} in total`} c={G.blue} />
        <Stat l="On the move" v={`${Math.round(sum(moving, x => x.r.totals.kg)).toLocaleString()} kg`} sub={`${moving.length} consignments · ${sum(moving, x => x.r.totals.cartons)} cartons`} c={G.purple} />
        {(() => { const [a, b] = dual(p, { base: sum(moving, x => x.r.totals.landedBase), doc: fx }); return <Stat l="Landed value on the move" v={a} sub={b} c={G.amber} />; })()}
        {(() => { const [a, b] = dual(p, { base: allKg ? allFreight / allKg : 0, doc: fx }); return <Stat l="Average freight per kg" v={a} sub={b} c={G.mid} />; })()}
      </Grid>
      <div style={{ display: "flex", gap: 6, marginBottom: 12, overflowX: "auto", paddingBottom: 4 }}>{stepsOf(FLOW).map(({ id: s, name: title }, i) => { const n = rows.filter(r => r.status === s).length; const on = stage === s; return <div key={s} onClick={() => setStage(on ? "All" : s)} style={{ flex: "1 0 110px", background: on ? G.dark : G.card, color: on ? G.white : G.ink, borderRadius: 9, padding: "8px 10px", cursor: "pointer", boxShadow: "0 1px 6px rgba(15,23,42,0.08)", borderLeft: `3px solid ${(STAGE_C[s] || [G.muted])[0]}` }}><div style={{ fontSize: 9, fontWeight: 700, opacity: 0.75 }}>{i + 1}. {title}</div><div style={{ fontSize: 16, fontWeight: 800 }}>{n}</div></div>; })}</div>
      <Card title="Consignments">
        <TblWrap compact heads={["Consignment", "Route / ETA", "Stage", "Load", "Freight companies", "Freight", "Local delivery", "Landed total", ""]} rows={fil.map(({ c, r }) => [
          <div><b style={{ fontSize: 11, color: G.dark }}>{c.id}</b><div style={{ fontSize: 9, color: G.muted }}>{c.ref}</div></div>,
          <div style={{ whiteSpace: "nowrap" }}><ModePill mode={c.mode} /><div style={{ fontSize: 10, color: G.muted, marginTop: 2 }}>{c.origin} → {c.arrival_city}</div><div style={{ fontSize: 9, fontWeight: 700, color: c.eta < todayStr() && phaseOf(FLOW, c) === "way" ? G.red : G.muted }}>ETA {c.eta}</div></div>,
          <StagePill c={c} />,
          <div style={{ fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{Math.round(r.totals.kg).toLocaleString()} kg<div style={{ fontSize: 9, color: G.muted, fontWeight: 500 }}>{r.totals.cartons} cartons · {(c.lines || []).length} products</div></div>,
          <div style={{ fontSize: 10, lineHeight: 1.4 }}>{r.byCarrier.map(b => <div key={b.carrier_id} style={{ whiteSpace: "nowrap" }}><b>{name(b.carrier_id)}</b> <span style={{ color: G.muted }}>{Math.round(b.kg)} kg @ {fmtCur(b.chargeableKg ? b.freightFc / b.chargeableKg : 0, r.currency)}</span></div>)}</div>,
          <Money fc={r.totals.freightFc} doc={r} />,
          r.totals.localBase > 0 ? <Money base={r.totals.localBase} doc={r} /> : <span style={{ color: G.muted }}>—</span>,
          <Money base={r.totals.landedBase} doc={r} size={12} color={G.dark} />,
          <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}><Btn sm v="ghost" onClick={() => setViewId(c.id)}>Cost sheet</Btn>{nextName(c) && <Btn sm v="success" onClick={() => advance(c)}>→ {nextName(c)}</Btn>}</div>,
        ])} />
        {!fil.length && <Empty>No consignments match.</Empty>}
      </Card>
      {view && <ConsignmentView ctx={ctx} fx={fx} c={view} carriers={carriers} fr={fr} lr={lr} onClose={() => setViewId(null)} onAdvance={() => advance(view)} onEdit={() => { setForm(view); setViewId(null); }} />}
      {form && <ConsignmentForm ctx={ctx} fx={fx} rows={rows} carriers={carriers} fr={fr} lr={lr} init={form} onClose={() => setForm(null)} onSaved={id => { setForm(null); reload(); setViewId(id); }} />}
    </div>
  );
};

// Costs in a currency nobody has entered a rate for cannot be added up.
const NoRates = ({ r }) => (r.missing.length ? <span style={{ fontSize: 11, fontWeight: 700, color: G.red }}>No rate for {r.missing.join(", ")}: those costs are not in the total. Enter it under Exchange Rates.</span> : null);

const freightNote = l => [l.freightManual ? "manual rate" : l.freightRow ? slabLabel(l.freightRow) : "no rate on file", l.freightRow?.usedGeneral && !l.freightManual && "general rate", l.chargeableKg > l.kg + 0.01 && "minimum weight"].filter(Boolean).join(" · ");

// What a consignment costs on top of the goods. Nothing pays or records it by itself, so it can be put into Expenses here,
// once: the entry's number is made from the consignment's.
const extraCosts = (c, t) => [
  { id: `EXP-${c.id}-FREIGHT`, category: "International Freight", amount: roundMoney(t.freightBase) },
  { id: `EXP-${c.id}-OTHER`, category: "Packing & Handling", amount: roundMoney(t.otherBase), notes: (c.charges || []).map(ch => ch.label).join(", ") },
  { id: `EXP-${c.id}-LOCAL`, category: `Local Delivery (${country("homeCountry")})`, amount: roundMoney(t.localBase) },
].filter(x => x.amount > 0);

const ConsignmentView = ({ ctx, fx, c, carriers, fr, lr, onClose, onAdvance, onEdit }) => {
  const [basis, setBasis] = useState("booked");
  const cost = atToday => costConsignment(c, { freightRates: fr, localRates: lr, rateOf: fx.rateOf, atToday });
  const booked = cost(false), today = cost(true), r = basis === "today" ? today : booked, move = today.totals.landedBase - booked.totals.landedBase;
  const t = r.totals; const name = id => carriers.find(x => x.id === id)?.name || id;
  const costs = extraCosts(c, booked.totals), open = costs.filter(x => !ctx.expenses.some(e => e.id === x.id));
  const total = open.reduce((s, x) => s + x.amount, 0); const [busy, setBusy] = useState(false);
  const recordCosts = async () => {
    if (!confirm(`Record these as expenses today?\n\n${open.map(x => `${x.category}: ${fmt(x.amount)}`).join("\n")}\n\nCancel if you already typed them in under Expenses.`)) return;
    setBusy(true);
    try {
      for (const x of open) await sbPost("upsert_expense", { expense: { ...x, date: todayStr(), notes: [c.id, x.notes].filter(Boolean).join(" · ") } });
      await ctx.loadData(true); ctx.notify(`✅ ${fmt(total)} recorded under Expenses`);
    } catch (e) { ctx.notify(`❌ ${e.message}`, "err"); } finally { setBusy(false); }
  };
  const pct = v => (t.landedBase ? `${(v / t.landedBase * 100).toFixed(1)}%` : "—");
  const print = () => openPrintable(`Consignment cost sheet ${c.id} — ${c.ref}`, `<p><b>${esc(c.mode)}</b> · ${esc(c.origin)} → ${esc(c.arrival_city)} · ${esc(c.doc_no || "")} · Stage: ${esc(stepName(FLOW, c.status, c))} · Booked ${esc(c.booked_on)} · ETA ${esc(c.eta)}</p><p class="muted">Costed at ${esc(fx.text(r.currency, r.rate))} (${basis === "today" ? "today's rate" : "rate on booking date"})</p><table><tr><th>Product</th><th class="r">Qty</th><th class="r">Kg</th><th>Freight company</th><th class="r">Rate / kg</th><th>Deliver to</th><th class="r">Goods / unit</th><th class="r">Freight / unit</th><th class="r">Other / unit</th><th class="r">Local / unit</th><th class="r">Landed / unit (${fx.base})</th><th class="r">Landed / unit (${r.currency})</th></tr>${r.lines.map(l => `<tr><td>${esc(l.product_name)}</td><td class="r">${l.qty}</td><td class="r">${Math.round(l.kg)}</td><td>${esc(name(l.carrier_id))}</td><td class="r">${fmtCur(l.freightRateFc, r.currency)}</td><td>${esc(l.localTo)}</td><td class="r">${fmt(l.unit.purchaseBase)}</td><td class="r">${fmt(l.unit.freightBase)}</td><td class="r">${fmt(l.unit.otherBase)}</td><td class="r">${fmt(l.unit.localBase)}</td><td class="r"><b>${fmt(l.unit.landedBase)}</b></td><td class="r">${fmtCur(l.unit.landedFc, r.currency)}</td></tr>`).join("")}</table><h2>Cost build-up</h2><table>${[["Goods (vendor invoices)", t.purchaseBase], ["International freight", t.freightBase], ["Other charges", t.otherBase], [`Local delivery in ${esc(country("homeCountry"))}`, t.localBase]].map(([k, v]) => `<tr><td>${k}</td><td class="r">${fmt(v)}</td><td class="r">${fmtCur(toFc(v, r.rate), r.currency)}</td></tr>`).join("")}<tr><td><b>Total landed</b></td><td class="r"><b>${fmt(t.landedBase)}</b></td><td class="r"><b>${fmtCur(t.landedFc, r.currency)}</b></td></tr></table><h2>Local delivery</h2><table><tr><th>Route</th><th>Transporter</th><th>Workings</th><th class="r">Cost</th></tr>${r.legs.map(g => `<tr><td>${esc(g.from)} → ${esc(g.to)}</td><td>${esc(g.row?.transporter || "—")}</td><td>${esc(g.row ? localWorkings(g.row, g) : g.from === g.to ? "Stays in the arrival city" : "No rate on file")}</td><td class="r">${fmt(g.cost)}</td></tr>`).join("")}</table>`);
  return (
    <BigModal title={`📦 ${c.id} — ${c.ref}`} onClose={onClose} width={1120}>
      <InfoGrid items={[["Stage", <StagePill c={c} />], ["Mode / route", `${c.mode} · ${c.origin} → ${c.arrival_city}`], ["AWB / B/L", c.doc_no || "—"], ["Booked / ETA", `${c.booked_on} → ${c.eta}`], ["Rate on booking", fx.text(r.currency, booked.rate)], ["Today's rate", fx.text(r.currency)], ["Load", `${Math.round(t.kg).toLocaleString()} kg · ${t.cartons} cartons`], ["Landed total", <Money base={t.landedBase} doc={r} size={12} />]]} />
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}><span style={{ fontSize: 11, fontWeight: 700, color: G.muted }}>Cost at</span><Chips options={[["booked", "Booking rate"], ["today", "Today's rate"]]} value={basis} onChange={setBasis} />{basis === "today" && !isZero(move, fx.base) && !today.missing.length && <span style={{ fontSize: 11, fontWeight: 700, color: move > 0 ? G.red : G.mid }}>{move > 0 ? "▲" : "▼"} {fmt(Math.abs(move))} vs booking rate</span>}<NoRates r={r} /></div>
      <Card title="Landed cost per unit" color={G.mid} style={{ marginBottom: 12 }}>
        <TblWrap compact heads={["Product", "Qty / weight", "Freight company", "Delivered to", "Goods / unit", "Freight / unit", "Other / unit", "Local / unit", "Landed / unit"]} rows={r.lines.map(l => [
          <div><b style={{ fontSize: 11 }}>{l.product_name}</b><div style={{ fontSize: 9, color: G.muted }}>{l.goods}{l.purchase_id ? ` · ${l.purchase_id}` : ""}</div></div>,
          <div style={{ fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" }}>{l.qty.toLocaleString()} pcs<div style={{ fontSize: 9, color: G.muted, fontWeight: 500 }}>{Math.round(l.kg)} kg · {l.cartons} ctn</div></div>,
          <div style={{ whiteSpace: "nowrap" }}><b style={{ fontSize: 11 }}>{name(l.carrier_id)}</b><div style={{ fontSize: 9, color: l.noRate ? G.red : G.muted }}>{fmtCur(l.freightRateFc, r.currency)}/kg · {freightNote(l)}</div></div>,
          <div style={{ whiteSpace: "nowrap" }}><b style={{ fontSize: 11 }}>{l.localTo}</b><div style={{ fontSize: 9, color: G.muted }}>{l.localRow ? `${l.localRow.transporter} · ${LOCAL_BASIS[l.localRow.basis].toLowerCase()}` : l.localTo === c.arrival_city ? "arrival city" : "no rate on file"}</div></div>,
          <Money base={l.unit.purchaseBase} doc={r} />,
          <Money base={l.unit.freightBase} doc={r} />,
          <Money base={l.unit.otherBase} doc={r} bold={false} />,
          <Money base={l.unit.localBase} doc={r} bold={false} />,
          <Money base={l.unit.landedBase} doc={r} size={12} color={G.dark} />,
        ])} />
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Card title="Cost build-up" color={G.amber}><div style={{ padding: "10px 14px" }}>
          <Row k={`Goods (vendor invoices) · ${pct(t.purchaseBase)}`} v={<Money fc={t.purchaseFc} doc={r} align="right" />} />
          {r.byCarrier.map(b => <Row key={b.carrier_id} k={`Freight · ${name(b.carrier_id)} · ${Math.round(b.kg)} kg${b.chargeableKg > b.kg + 0.01 ? ` (charged ${Math.round(b.chargeableKg)} kg)` : ""}`} v={<Money fc={b.freightFc} doc={r} align="right" />} />)}
          {(c.charges || []).map((ch, i) => <Row key={i} k={ch.label} v={<Money fc={ch.amount} currency={currencyOf(ch)} rate={r.rateOf(currencyOf(ch))} align="right" />} />)}
          <Row k={`Local delivery in ${country("homeCountry")} · ${pct(t.localBase)}`} v={<Money base={t.localBase} doc={r} align="right" />} />
          <Row strong k="Total landed" v={<Money base={t.landedBase} doc={r} size={14} align="right" color={G.dark} />} />
          <div style={{ fontSize: 10, color: G.muted }}>Freight is {pct(t.freightBase)} of landed cost · {fmt(t.kg ? t.landedBase / t.kg : 0)} landed per kg</div>
        </div></Card>
        <Card title={`Local delivery in ${country("homeCountry")}`} color={G.blue}><div style={{ padding: "10px 14px" }}>
          {r.legs.map((g, i) => { const alt = g.row && !g.auto ? quoteLocal(lr, g, r.rateOf)[0] : null; return <div key={i} style={{ padding: "7px 0", borderBottom: `1px solid ${G.pale}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><b style={{ fontSize: 12 }}>{g.from} → {g.to}</b><b style={{ fontSize: 12, color: g.missing ? G.red : G.ink }}>{g.from === g.to && !g.row ? "No onward cost" : fmt(g.cost)}</b></div>
            <div style={{ fontSize: 10, color: g.missing ? G.red : G.muted }}>{Math.round(g.kg)} kg · {g.cartons} cartons{g.row ? ` · ${g.row.transporter} (${LOCAL_BASIS[g.row.basis].toLowerCase()}${g.auto ? ", cheapest" : ", chosen"}) · ${localWorkings(g.row, g)}` : g.missing ? " · no transporter rate on file for this route" : ""}</div>
            {alt && alt.cost < g.cost - 1 && <div style={{ fontSize: 10, fontWeight: 700, color: G.amber }}>{alt.row.transporter} would cost {fmt(alt.cost)}, saving {fmt(g.cost - alt.cost)}</div>}
          </div>; })}
          <div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>Shared across the goods on each route by weight (by cartons when charged per carton).</div>
        </div></Card>
      </div>
      {costs.length > 0 && <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12, background: open.length ? "#FFF4E5" : G.pale, borderRadius: 9, padding: "10px 14px", fontSize: 12 }}>
        {open.length ? <><span>Freight, delivery and other charges of <b>{fmt(total)}</b> are not in your profit yet. Profit counts them once they are under Expenses.</span><Btn sm disabled={busy} onClick={recordCosts}>Record as expenses</Btn></> : <span>Freight, delivery and other charges are recorded under Expenses.</span>}
      </div>}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 12, flexWrap: "wrap" }}><div style={{ display: "flex", gap: 8 }}><Btn v="secondary" onClick={print}>🖨 Print cost sheet</Btn>{!inStock(c) && <Btn v="ghost" onClick={onEdit}>✏️ Edit</Btn>}</div><div style={{ display: "flex", gap: 8 }}>{nextName(c) && <Btn v="success" onClick={onAdvance}>→ {nextName(c)}</Btn>}<Btn v="secondary" onClick={onClose}>Close</Btn></div></div>
    </BigModal>
  );
};

// Where the last consignment by this mode left from.
const originFor = (rows, mode) => rows.filter(c => c.mode === mode && c.origin).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]?.origin || startWith("shippingPoints", mode === "Air" ? "Jakarta (CGK)" : "Tanjung Priok");
const blankLine = city => ({ product_id: "", product_name: "", goods: "", qty: "", unit_weight_kg: 0, per_carton: 1, purchase_id: null, unit_price_fc: "", carrier_id: "auto", rate_override: "", deliver_to: city, local_rate_id: "" });

const ConsignmentForm = ({ ctx, fx, rows, carriers, fr, lr, init, onClose, onSaved }) => {
  const [products] = useTable("products", [ctx.dataVersion]); const [pItems] = useTable("purchase_items", [ctx.dataVersion]);
  const editing = !!init.id;
  const [f, setF] = useState({ mode: init.mode || "Air", currency: editing ? currencyOf(init) : fx.currency, origin: init.origin || originFor(rows, "Air"), ref: init.ref || "", arrival_city: init.arrival_city || startWith("arrivalCities", "Lahore"), booked_on: init.booked_on || todayStr(), doc_no: init.doc_no || "", notes: init.notes || "" });
  const [lines, setLines] = useState(() => (init.lines?.length ? init.lines.map(l => ({ ...l, qty: String(l.qty), unit_price_fc: String(l.unit_price_fc), rate_override: l.rate_override ?? "", local_rate_id: l.local_rate_id || "" })) : [blankLine(f.arrival_city)]));
  const [charges, setCharges] = useState(() => (init.charges?.length ? init.charges.map(c => ({ ...c, amount: String(c.amount) })) : [{ label: "Packing & cartons", amount: "", currency: f.currency }]));
  const [busy, setBusy] = useState(false);
  const prices = useMemo(() => latestPrices(pItems, ctx.purchases), [pItems, ctx.purchases]);
  const onDay = code => fx.rateAt(code, f.booked_on);
  const { rate, field: rateField } = useRateField({ ...fx, rateOf: onDay }, f.currency, { label: "Rate", initial: editing ? { currency: currencyOf(init), rate: init.fx_rate } : null });
  const rateOf = code => (code === fx.base ? 1 : code === f.currency ? rate : Number(init.fx_rates?.[code]) || onDay(code));
  // A new currency restates the prices already on the form. Without a rate that is impossible, so they are typed again.
  const setCurrency = currency => {
    const restate = v => (v === "" || v == null ? "" : rateOf(currency) && rate ? String(suggestPrice(convert(v, f.currency, currency, rateOf), currency)) : "");
    setLines(ls => ls.map(l => ({ ...l, unit_price_fc: restate(l.unit_price_fc), rate_override: restate(l.rate_override) })));
    setCharges(cs => cs.map(c => (c.amount ? c : { ...c, currency })));
    setF(s => ({ ...s, currency }));
  };
  const priceOf = pr => { const last = prices[pr.id], from = last?.currency || fx.base, amount = last ? last.price : pr.cost_price; return from === f.currency ? amount : rateOf(from) && rate ? suggestPrice(convert(amount, from, f.currency, rateOf), f.currency) : ""; };
  const able = carriers.filter(c => c.modes.includes(f.mode));
  const cats = [...new Set(products.map(x => x.category))];
  const setLine = (i, patch) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const pickProduct = (i, id) => { const pr = products.find(x => x.id === id); if (!pr) return setLine(i, { product_id: "", product_name: "" }); setLine(i, { product_id: id, product_name: pr.name, goods: pr.category, unit_weight_kg: pr.weight_kg || 0, per_carton: pr.per_carton || 1, unit_price_fc: String(priceOf(pr)), purchase_id: prices[id]?.purchase_id || null }); };
  const toCities = [f.arrival_city, ...new Set(lr.filter(x => x.from === f.arrival_city && x.to !== f.arrival_city).map(x => x.to))];
  // Draft with "cheapest" choices resolved, used for the live preview and for saving.
  const draft = useMemo(() => {
    const good = lines.filter(l => l.product_id && Number(l.qty) > 0);
    const totalKg = good.reduce((s, l) => s + Number(l.qty) * Number(l.unit_weight_kg), 0);
    return {
      mode: f.mode, arrival_city: f.arrival_city, currency: f.currency, fx_rate: rate, fx_rates: Object.fromEntries(fx.codes.filter(c => c !== f.currency && rateOf(c)).map(c => [c, rateOf(c)])),
      lines: good.map(l => ({ ...l, qty: Number(l.qty), unit_price_fc: Number(l.unit_price_fc) || 0, rate_override: l.rate_override === "" ? null : Number(l.rate_override), local_rate_id: l.local_rate_id || null, deliver_to: toCities.includes(l.deliver_to) ? l.deliver_to : f.arrival_city,
        carrier_id: l.carrier_id !== "auto" && able.some(c => c.id === l.carrier_id) ? l.carrier_id : quoteFreight(fr, able, { mode: f.mode, city: f.arrival_city, goods: l.goods, kg: totalKg }, rateOf)[0]?.carrier.id || able[0]?.id })),
      charges: charges.filter(c => c.label && Number(c.amount) > 0).map(c => ({ ...c, amount: Number(c.amount) })),
    };
  }, [lines, charges, f.mode, f.arrival_city, f.currency, f.booked_on, fx, rate, fr, carriers, lr]); // eslint-disable-line
  const r = costConsignment(draft, { freightRates: fr, localRates: lr, rateOf });
  const name = id => carriers.find(x => x.id === id)?.name || "—";
  const save = async () => {
    if (!draft.lines.length) return ctx.notify("Add at least one product with a quantity", "err");
    if (draft.lines.some(l => !(l.unit_price_fc > 0)) && !confirm("A product has no price, so its cost would be 0. Save anyway?")) return;
    if (!(rate > 0)) return ctx.notify(`Enter the exchange rate for ${f.currency}`, "err");
    setBusy(true);
    const id = init.id || nextId(rows, "CSG");
    const transit = f.mode === "Air" ? 5 : 30;
    await sbPost("upsert", { table: "consignments", label: "Consignment", row: { ...(editing ? init : {}), id, ref: f.ref.trim() || shipmentRef(id.slice(4)), mode: f.mode, origin: f.origin, arrival_city: f.arrival_city, status: init.status || "Sourcing", booked_on: f.booked_on, etd: plusDays(f.booked_on, 2), eta: plusDays(f.booked_on, 2 + transit), doc_no: f.doc_no, currency: draft.currency, fx_rate: rate, fx_rates: draft.fx_rates, lines: draft.lines, charges: draft.charges, notes: f.notes, created_at: init.created_at || new Date().toISOString() } });
    await rememberRate(fx, f.currency, rate);
    ctx.notify(editing ? `✅ ${id} updated` : `✅ ${id} created`); onSaved(id);
  };
  const fld = (w, grow = 1) => ({ flex: `${grow} 1 ${w}px`, minWidth: 0 });
  return (
    <BigModal title={editing ? `✏️ Edit ${init.id}` : "📦 New Consignment"} onClose={onClose} width={1120}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 12 }}>
        <Sel label="Air or sea" value={f.mode} onChange={e => { const mode = e.target.value; setF(s => ({ ...s, mode, origin: originFor(rows, mode) })); }}>{FREIGHT_MODES.map(m => <option key={m}>{m}</option>)}</Sel>
        <Sel label={`Leaves ${country("sourceCountry")} from`} value={f.origin} onChange={e => setF(s => ({ ...s, origin: e.target.value }))}>{!f.origin && <option value="">Add places under Company Settings</option>}{options("shippingPoints", f.origin).map(c => <option key={c}>{c}</option>)}</Sel>
        <Sel label={`Arrives in ${country("homeCountry")} at`} value={f.arrival_city} onChange={e => { const city = e.target.value; setF(s => ({ ...s, arrival_city: city })); setLines(ls => ls.map(l => ({ ...l, deliver_to: l.deliver_to === f.arrival_city ? city : l.deliver_to, local_rate_id: "" }))); }}>{options("arrivalCities", f.arrival_city).map(c => <option key={c}>{c}</option>)}</Sel>
        <Inp label="Booking date" type="date" value={f.booked_on} disabled={editing} onChange={e => setF(s => ({ ...s, booked_on: e.target.value }))} />
        <Inp label="AWB / B/L number" value={f.doc_no} onChange={e => setF(s => ({ ...s, doc_no: e.target.value }))} placeholder="Optional" />
        <Inp label="Your reference" value={f.ref} onChange={e => setF(s => ({ ...s, ref: e.target.value }))} placeholder={shipmentRef(nextId(rows, "CSG").slice(4))} />
        <CurrencySel fx={fx} value={f.currency} disabled={editing} onChange={setCurrency} />
        {rateField}
      </div>
      <Card title="Goods, freight company and final city per line" color={G.mid} style={{ marginBottom: 12 }}>
        <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
          {lines.map((l, i) => { const routeRates = lr.filter(x => x.from === f.arrival_city && x.to === l.deliver_to); return (
            <div key={i} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", paddingBottom: 10, borderBottom: `1px solid ${G.pale}` }}>
              <Sel label="Product" style={fld(230, 2)} value={l.product_id} onChange={e => pickProduct(i, e.target.value)}><option value="">— Select —</option>{cats.map(c => <optgroup key={c} label={c}>{products.filter(x => x.category === c).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</Sel>
              <Inp label="Qty" type="number" style={fld(70)} value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} />
              <Inp label={`Price / unit (${f.currency})`} type="number" style={fld(105)} value={l.unit_price_fc} onChange={e => setLine(i, { unit_price_fc: e.target.value })} />
              <Sel label="Freight company" style={fld(150)} value={able.some(c => c.id === l.carrier_id) ? l.carrier_id : "auto"} onChange={e => setLine(i, { carrier_id: e.target.value })}><option value="auto">Cheapest for these goods</option>{able.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel>
              <Inp label={`Agreed rate / kg (${f.currency})`} type="number" style={fld(105)} value={l.rate_override} placeholder="rate card" onChange={e => setLine(i, { rate_override: e.target.value })} />
              <Sel label="Deliver to" style={fld(110)} value={toCities.includes(l.deliver_to) ? l.deliver_to : f.arrival_city} onChange={e => setLine(i, { deliver_to: e.target.value, local_rate_id: "" })}>{toCities.map(c => <option key={c}>{c}</option>)}</Sel>
              <Sel label="Transporter" style={fld(150)} value={l.local_rate_id} onChange={e => setLine(i, { local_rate_id: e.target.value })}><option value="">{routeRates.length ? "Cheapest" : "None needed"}</option>{routeRates.map(x => <option key={x.id} value={x.id}>{x.transporter} ({LOCAL_BASIS[x.basis].toLowerCase()})</option>)}</Sel>
              <Btn sm v="ghost" onClick={() => setLines(ls => (ls.length > 1 ? ls.filter((_, k) => k !== i) : ls))}>✕</Btn>
            </div>); })}
          <div><Btn sm v="secondary" onClick={() => setLines(ls => [...ls, blankLine(f.arrival_city)])}>+ Add product</Btn></div>
        </div>
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, alignItems: "start" }}>
        <Card title="Other charges (optional)" color={G.muted}>
          <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            {charges.map((ch, i) => <div key={i} style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <Inp style={{ flex: 2 }} value={ch.label} placeholder="e.g. Packing, export documents, customs & clearing" onChange={e => setCharges(cs => cs.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} />
              <Inp style={{ flex: 1 }} type="number" value={ch.amount} placeholder="Amount" onChange={e => setCharges(cs => cs.map((x, k) => (k === i ? { ...x, amount: e.target.value } : x)))} />
              <CurrencySel fx={fx} label="" style={{ width: 84 }} value={currencyOf(ch)} onChange={currency => setCharges(cs => cs.map((x, k) => (k === i ? { ...x, currency } : x)))} />
              <Btn sm v="ghost" onClick={() => setCharges(cs => cs.filter((_, k) => k !== i))}>✕</Btn>
            </div>)}
            <div><Btn sm v="secondary" onClick={() => setCharges(cs => [...cs, { label: "", amount: "", currency: f.currency }])}>+ Add charge</Btn></div>
            <div style={{ fontSize: 10, color: G.muted }}>Shared across the goods by purchase value.</div>
          </div>
        </Card>
        <Card title={f.currency === fx.base ? "Cost preview" : `Cost preview at ${fx.text(f.currency, rate)}`} color={G.amber}>
          <div style={{ padding: "10px 14px" }}>
            <NoRates r={r} />
            {r.lines.length ? <>
              {r.lines.map((l, i) => <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "5px 0", borderBottom: `1px solid ${G.pale}` }}><div style={{ minWidth: 0 }}><div style={{ fontSize: 11, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.product_name}</div><div style={{ fontSize: 9, color: l.noRate ? G.red : G.muted }}>{name(l.carrier_id)} {fmtCur(l.freightRateFc, r.currency)}/kg · {freightNote(l)} · to {l.localTo}{l.localRow ? ` by ${l.localRow.transporter}` : ""}</div></div><Money base={l.unit.landedBase} doc={r} align="right" /></div>)}
              <Row k={`Goods · ${Math.round(r.totals.kg)} kg · ${r.totals.cartons} cartons`} v={fmt(r.totals.purchaseBase)} />
              <Row k="Freight" v={fmt(r.totals.freightBase)} /><Row k="Other charges" v={fmt(r.totals.otherBase)} /><Row k="Local delivery" v={fmt(r.totals.localBase)} />
              <Row strong k="Total landed" v={<Money base={r.totals.landedBase} doc={r} size={14} align="right" color={G.dark} />} />
            </> : <Empty>Pick a product and quantity to see landed cost per unit.</Empty>}
          </div>
        </Card>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={save}>💾 {editing ? "Save changes" : "Create consignment"}</Btn></div>
    </BigModal>
  );
};
