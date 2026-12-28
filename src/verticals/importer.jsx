// Importer edition: shipments, landed cost, letters of credit, currencies, overseas suppliers.
import { useState, useMemo, useRef } from "react";
import { G, Badge, Inp, Sel, Btn, Kpi, Modal, TblWrap, todayStr, validNum } from "../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill, SPill, useTable } from "./shared.jsx";
import { sbPost } from "../data/mockApi.js";
import { fmt, fmtCur, dayStr, roundMoney } from "../lib/config.js";
import { esc, openPrintable } from "../lib/invoiceDoc.js";
import { Ship, Container, Coins, Globe } from "lucide-react";
import { importCharges, options, startWith, country, shipmentRef } from "../lib/settings.js";
import { isDone, nextStep, phaseOf, stepFilters, stepName, stepsOf, taken } from "../lib/flows.js";
import { splitLine, taxLabel } from "../lib/taxes.js";
import { useFx, useRateField, rememberRate, CurrencySel, RatesCard, Converter, NeedRate } from "./money.jsx";

const STAGE_C = { Quotation: [G.muted, "#EEF2F3"], "PI Confirmed": [G.blue, G.sky], Production: [G.purple, "#F3E5F5"], Shipped: [G.blue, G.sky], "At Port": [G.amber, "#FFF4E5"], Customs: [G.amber, "#FFF4E5"], Cleared: [G.mid, G.pale], "In Warehouse": [G.mid, G.pale] };
const FLOW = "shipment", inStock = r => isDone(FLOW, r, "stock_in"), stageName = r => stepName(FLOW, r.stage, r), nextName = r => nextStep(FLOW, r)?.name;
const inTransitNow = r => ["way", "here", "customs"].includes(phaseOf(FLOW, r));
const StagePill = ({ r }) => { const [c, b] = STAGE_C[r.stage] || [G.dark, G.pale]; return <Pill text={stageName(r)} color={c} bg={b} />; };

// Fields named *_pkr hold the workspace's own currency. The name is from when that was always PKR, and saved shipments use it.
// A shipment keeps its customs charges by name (`charges`). Older ones have three fixed fields instead.
const chargesOf = s => s.charges || [{ name: "Customs duty", amount: Number(s.duty_pkr || 0) }, { name: "Sales tax", amount: Number(s.sales_tax_pkr || 0) }, { name: "Advance income tax", amount: Number(s.income_tax_pkr || 0) }];
// The client's own charges on goods worth `value` on arrival. `qty` is for charges per unit.
const chargesOn = (value, qty, list) => splitLine(value, qty, list, false).amounts.map((amount, i) => ({ ...list[i], amount: roundMoney(amount) }));
export const landed = s => {
  const fx = Number(s.fx_rate || 1);
  const cif = (Number(s.fob_value) + Number(s.freight_fc || 0) + Number(s.insurance_fc || 0)) * fx;
  const charges = chargesOf(s), levies = charges.reduce((t, c) => t + Number(c.amount), 0), local = Number(s.clearing_pkr || 0) + Number(s.port_charges_pkr || 0) + Number(s.transport_pkr || 0);
  const total = cif + levies + local;
  return { cif, charges, levies, local, total, perUnit: s.total_qty ? total / s.total_qty : 0, fcTotal: Number(s.fob_value) + Number(s.freight_fc || 0) + Number(s.insurance_fc || 0) };
};

const ShipmentsPage = ({ ctx }) => {
  const fx = useFx(ctx);
  const [rows, reload] = useTable("shipments", [ctx.dataVersion]);
  const [q, setQ] = useState(""); const [stage, setStage] = useState("All"); const [view, setView] = useState(null); const [add, setAdd] = useState(false);
  const [f, setF] = useState({ vendor_id: "", origin_port: "Shanghai", size: startWith("containers", "40ft"), incoterm: "FOB", currency: "", dest_port: "", fob_value: "", freight_fc: "", eta: todayStr(), notes: "" });
  const last = [...rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const currency = f.currency || fx.currency, dest = f.dest_port || last?.dest_port || startWith("arrivalPorts", "Karachi (KICT)"), { rate, field: rateField } = useRateField(fx, currency);
  const [lines, setLines] = useState([]); const setLine = (i, patch) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const linesTotal = lines.reduce((s, l) => s + (+l.qty || 0) * (+l.price || 0), 0);
  const fil = rows.filter(r => (stage === "All" || r.stage === stage) && (!q || `${r.id} ${r.ref} ${r.vendor_name} ${r.container} ${r.bl_no}`.toLowerCase().includes(q.toLowerCase())));
  const inTransit = rows.filter(inTransitNow);
  const moving = useRef(new Set());                       // shipments being moved right now (blocks a double click)
  const advance = async r0 => {
    if (moving.current.has(r0.id)) return;
    moving.current.add(r0.id);
    try {
      const r = (await sbPost("list", { table: "shipments" }))?.find?.(x => x.id === r0.id) || r0;   // the latest stage, not the one on screen
      const step = nextStep(FLOW, r); if (!step) return;
      const upd = { ...r, ...taken(FLOW, r, step) }, receiving = step.does === "stock_in";
      const asksGd = step.id === "Cleared" || (receiving && !stepsOf(FLOW).some(s => s.id === "Cleared"));
      if (asksGd && !r.gd_no) upd.gd_no = (prompt("Goods Declaration (GD) number from customs. You can leave it empty.") || "").trim();
      if (receiving) {
        const known = new Set(((await sbPost("list", { table: "products" })) || []).map(p => p.id)), missing = (r.items || []).filter(it => !known.has(it.product_id)).map(it => it.product_name || it.product_id);
        if (missing.length) return ctx.notify(`Not marked ${step.name}: ${missing.join(", ")} no longer exist in Products. Nothing was received into stock.`, "err");
      }
      await sbPost("upsert", { table: "shipments", label: "Shipment", row: upd });
      if (receiving) {
        for (const it of r.items || []) await sbPost("adjust_stock", { pid: it.product_id, delta: it.qty, ordered: true, unit_cost: Number(it.unit_price_fc) * Number(r.fx_rate) });
        await ctx.loadData(true);
      }
      ctx.notify(receiving ? `📦 ${r.id} → ${step.name} · ${r.items?.length || 0} products received into stock` : `✅ ${r.id} → ${step.name}`);
      reload(); setView(v => (v?.id === r.id ? upd : v));
    } catch (e) { ctx.notify(`❌ ${e.message}`, "err"); reload(); } finally { moving.current.delete(r0.id); }
  };
  const save = async () => {
    if (lines.some(l => !l.product_id || !(+l.qty > 0) || !(+l.price > 0))) return ctx.notify("Each item needs a product, quantity and unit price", "err");
    const fobValue = lines.length ? linesTotal : f.fob_value;
    if (!f.vendor_id || !validNum(fobValue) || +fobValue <= 0) return ctx.notify("Select supplier and enter FOB value or items", "err");
    const v = ctx.vendors.find(x => x.id === f.vendor_id); if (!(rate > 0)) return ctx.notify(`Enter the exchange rate for ${currency}`, "err"); const fob = +fobValue, freight = +f.freight_fc || 0, insurance = roundMoney(fob * 0.01, currency), qty = lines.reduce((s, l) => s + +l.qty, 0);
    await sbPost("upsert", { table: "shipments", prefix: "SHP", label: "Shipment", row: { ...f, currency, fx_rate: rate, ref: shipmentRef(rows.length + 1), vendor_name: v?.name, dest_port: dest, container: "TBA", fob_value: fob, freight_fc: freight, insurance_fc: insurance, charges: chargesOn((fob + freight + insurance) * rate, qty, importCharges()), clearing_pkr: Number(last?.clearing_pkr) || 0, port_charges_pkr: Number(last?.port_charges_pkr) || 0, transport_pkr: Number(last?.transport_pkr) || 0, stage: "Quotation", etd: "", bl_no: "", gd_no: "", items: lines.map(l => ({ product_id: l.product_id, product_name: ctx.prodMap[l.product_id]?.name, qty: +l.qty, unit_price_fc: +l.price })), total_qty: qty, lc_id: null, created_at: new Date().toISOString() } });
    await rememberRate(fx, currency, rate);
    ctx.notify("✅ Shipment created"); setAdd(false); setLines([]); reload();
  };
  const print = r => { const l = landed(r); openPrintable(`Shipment ${r.id} — ${r.ref}`, `<p><b>Supplier:</b> ${r.vendor_name} · <b>Route:</b> ${r.origin_port} → ${r.dest_port} · <b>Container:</b> ${r.container} (${r.size}) · <b>B/L:</b> ${r.bl_no} · <b>Stage:</b> ${esc(stageName(r))}</p><table><tr><th>Item</th><th class="r">Qty</th><th class="r">Unit (${r.currency})</th></tr>${(r.items || []).map(i => `<tr><td>${i.product_name}</td><td class="r">${i.qty}</td><td class="r">${i.unit_price_fc}</td></tr>`).join("")}</table><h2>Landed Cost</h2><table>${[[`CIF value (${fx.base})`, l.cif], ...l.charges.map(c => [esc(c.name), c.amount]), ["Clearing, port & transport", l.local], ["TOTAL LANDED", l.total], ["Per unit", l.perUnit]].map(([k, v]) => `<tr><td>${k}</td><td class="r">${fmt(v)}</td></tr>`).join("")}</table>`); };
  return (
    <div>
      <Toolbar><Search value={q} onChange={setQ} placeholder="Search ref, supplier, container, B/L…" /><Sel value={stage} onChange={e => setStage(e.target.value)} style={{ width: 170 }}><option>All</option>{stepFilters(FLOW, rows).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Sel><Btn sm onClick={() => setAdd(true)}>+ New Shipment</Btn><Btn sm v="secondary" onClick={() => ctx.exportCsv("shipments.csv", rows.map(r => ({ ...r, stage: stageName(r), landed: roundMoney(landed(r).total) })), [["id", "ID"], ["ref", "Ref"], ["vendor_name", "Supplier"], ["container", "Container"], ["stage", "Stage"], ["currency", "Cur"], ["fob_value", "FOB"], ["eta", "ETA"], ["landed", `Landed ${fx.base}`]])}>⬇ Export</Btn></Toolbar>
      <Grid cols={4}><Stat l="Active Shipments" v={rows.filter(r => !inStock(r)).length} c={G.blue} /><Stat l="In Transit / At Port" v={inTransit.length} c={G.amber} sub={fmt(inTransit.reduce((s, r) => s + landed(r).total, 0)) + " landed value"} /><Stat l="FC Exposure (unpaid)" v={rows.filter(r => !inStock(r)).reduce((s, r) => s + landed(r).fcTotal * Number(r.fx_rate), 0) > 0 ? fmt(rows.filter(r => !inStock(r)).reduce((s, r) => s + landed(r).fcTotal * Number(r.fx_rate), 0)) : "—"} c={G.purple} /><Stat l="Landed This Quarter" v={fmt(rows.filter(r => inStock(r)).reduce((s, r) => s + landed(r).total, 0))} c={G.mid} /></Grid>
      <div style={{ display: "flex", gap: 6, marginBottom: 12, overflowX: "auto", paddingBottom: 4 }}>{stepsOf(FLOW).map(({ id: s, name: title }, i) => { const n = rows.filter(r => r.stage === s).length; return <div key={s} onClick={() => setStage(stage === s ? "All" : s)} style={{ flex: "1 0 110px", background: stage === s ? G.dark : G.card, color: stage === s ? G.white : G.ink, borderRadius: 9, padding: "8px 10px", cursor: "pointer", boxShadow: "0 1px 6px rgba(15,59,76,0.08)", borderLeft: `3px solid ${(STAGE_C[s] || [G.muted])[0]}` }}><div style={{ fontSize: 9, fontWeight: 700, opacity: 0.75 }}>{i + 1}. {title}</div><div style={{ fontSize: 16, fontWeight: 800 }}>{n}</div></div>; })}</div>
      <Card title="Shipment Pipeline">
        <TblWrap compact heads={["Ref", "Supplier", "Route", "Container", "Stage", "FOB (FC)", `Landed (${fx.base})`, "ETA", "Actions"]} rows={fil.map(r => [<div><b style={{ fontSize: 11, color: G.dark }}>{r.id}</b><div style={{ fontSize: 9, color: G.muted }}>{r.ref}</div></div>, <span style={{ fontSize: 11, fontWeight: 600 }}>{r.vendor_name}</span>, <span style={{ fontSize: 10, color: G.muted }}>{r.origin_port} → {r.dest_port}</span>, <div><span style={{ fontSize: 10, fontWeight: 700 }}>{r.container}</span><div style={{ fontSize: 9, color: G.muted }}>{r.size} · {r.incoterm}</div></div>, <StagePill r={r} />, <b style={{ fontSize: 11 }}>{fmtCur(r.fob_value, r.currency)}</b>, <b style={{ fontSize: 11, color: G.dark }}>{fmt(landed(r).total)}</b>, <span style={{ fontSize: 10, fontWeight: 700, color: r.eta < todayStr() && !inStock(r) && phaseOf(FLOW, r) !== "cleared" ? G.red : G.muted }}>{r.eta}</span>, <div style={{ display: "flex", gap: 4 }}><Btn sm v="ghost" onClick={() => setView(r)}>View</Btn>{nextName(r) && <Btn sm v="success" onClick={() => advance(r)}>→ {nextName(r)}</Btn>}</div>])} />
      </Card>
      {view && (() => { const l = landed(view); const lcs = []; return <Modal title={`🚢 ${view.id} — ${view.ref}`} onClose={() => setView(null)} wide>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 12 }}>{[["Supplier", view.vendor_name], ["Stage", stageName(view)], ["Container", `${view.container} (${view.size})`], ["Incoterm", view.incoterm], ["B/L No", view.bl_no || "—"], ["GD No", view.gd_no || "—"], ["ETD / ETA", `${view.etd || "—"} → ${view.eta}`], ["LC", view.lc_id || "Open account / TT"]].map(([k, v]) => <div key={k} style={{ background: G.pale, borderRadius: 7, padding: "8px 11px" }}><div style={{ fontSize: 8, fontWeight: 700, color: G.muted, textTransform: "uppercase" }}>{k}</div><div style={{ fontSize: 12, fontWeight: 600 }}>{v}</div></div>)}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 12 }}>
          <Card title="Items" color={G.mid}><TblWrap compact heads={["Product", "Qty", `Unit (${view.currency})`, "Landed/unit"]} rows={(view.items || []).map(i => [<span style={{ fontSize: 11 }}>{i.product_name}</span>, <b style={{ fontSize: 11 }}>{i.qty}</b>, <span style={{ fontSize: 11 }}>{i.unit_price_fc}</span>, <b style={{ fontSize: 11, color: G.dark }}>{fmt(i.unit_price_fc * Number(view.fx_rate) * (l.total / Math.max(1, l.fcTotal * Number(view.fx_rate))))}</b>])} />{!(view.items || []).length && <div style={{ padding: 14, fontSize: 11, color: G.muted }}>No items added yet.</div>}</Card>
          <Card title="Landed Cost Breakdown" color={G.amber}><div style={{ padding: 12, fontSize: 12 }}>{[["FOB + freight + insurance", `${fmtCur(l.fcTotal, view.currency)} · ${fx.text(view.currency, view.fx_rate)}`], [`CIF value (${fx.base})`, fmt(l.cif)], ...l.charges.map(c => [c.name, fmt(c.amount)]), ["Clearing + port + transport", fmt(l.local)]].map(([k, v]) => <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: `1px solid ${G.pale}` }}><span style={{ color: G.muted }}>{k}</span><b>{v}</b></div>)}<div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", fontWeight: 800, fontSize: 14 }}><span>Total landed</span><span style={{ color: G.dark }}>{fmt(l.total)}</span></div><div style={{ fontSize: 11, color: G.muted }}>Per unit: <b>{fmt(l.perUnit)}</b> · Duty+tax share: <b>{(l.levies / Math.max(1, l.total) * 100).toFixed(1)}%</b></div></div></Card>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12 }}><Btn v="secondary" onClick={() => print(view)}>🖨 Print Shipment Sheet</Btn><div style={{ display: "flex", gap: 8 }}>{nextName(view) && <Btn v="success" onClick={() => advance(view)}>→ {nextName(view)}</Btn>}<Btn v="secondary" onClick={() => setView(null)}>Close</Btn></div></div>
      </Modal>; })()}
      {add && <Modal title="🚢 New Shipment" onClose={() => setAdd(false)}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Sel label="Overseas Supplier" value={f.vendor_id} onChange={e => { const v = ctx.vendors.find(x => x.id === e.target.value); setF(p => ({ ...p, vendor_id: e.target.value, currency: v?.currency && v.currency !== fx.base ? v.currency : p.currency })); }}><option value="">— Select —</option>{ctx.vendors.map(v => <option key={v.id} value={v.id}>{v.name} ({v.country})</option>)}</Sel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Inp label="Origin Port" value={f.origin_port} onChange={e => setF(p => ({ ...p, origin_port: e.target.value }))} /><Sel label={`Arrives in ${country("homeCountry")} at`} value={dest} onChange={e => setF(p => ({ ...p, dest_port: e.target.value }))}>{!dest && <option value="">Add ports under Company Settings</option>}{options("arrivalPorts", dest).map(x => <option key={x}>{x}</option>)}</Sel><Sel label="Container" value={f.size} onChange={e => setF(p => ({ ...p, size: e.target.value }))}>{options("containers", f.size).map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="Incoterm" value={f.incoterm} onChange={e => setF(p => ({ ...p, incoterm: e.target.value }))}>{["FOB", "CIF", "CFR", "EXW", "DAP"].map(x => <option key={x}>{x}</option>)}</Sel><CurrencySel fx={fx} value={currency} onChange={v => setF(p => ({ ...p, currency: v }))} />
          <Inp label={`FOB Value (${currency})`} type="number" value={lines.length ? linesTotal : f.fob_value} readOnly={lines.length > 0} onChange={e => setF(p => ({ ...p, fob_value: e.target.value }))} /><Inp label={`Freight (${currency})`} type="number" value={f.freight_fc} onChange={e => setF(p => ({ ...p, freight_fc: e.target.value }))} />
          {rateField}<Inp label="ETA" type="date" value={f.eta} onChange={e => setF(p => ({ ...p, eta: e.target.value }))} />
        </div>
        {lines.map((l, i) => <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 0.7fr 1fr auto", gap: 8 }}><Sel value={l.product_id} onChange={e => setLine(i, { product_id: e.target.value })}><option value="">— Product —</option>{ctx.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel><Inp type="number" value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} placeholder="Qty" /><Inp type="number" value={l.price} onChange={e => setLine(i, { price: e.target.value })} placeholder={`Unit price (${currency})`} /><Btn sm v="ghost" onClick={() => setLines(ls => ls.filter((_, k) => k !== i))}>✕</Btn></div>)}
        <div><Btn sm v="ghost" onClick={() => setLines(ls => [...ls, { product_id: "", qty: "", price: "" }])}>+ Add item</Btn> <span style={{ fontSize: 11, color: G.muted }}>Items go into stock when the shipment reaches the warehouse.</span></div>
        <div style={{ fontSize: 11, color: G.muted }}>{importCharges().length ? `${importCharges().map(taxLabel).join(", ")} are estimated on the value on arrival. Change them under Company Settings.` : "No customs charges are set up. Add them under Company Settings."}</div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={() => setAdd(false)}>Cancel</Btn><Btn onClick={save}>💾 Create</Btn></div></div></Modal>}
    </div>
  );
};

const LandedCostPage = ({ ctx }) => {
  const fx = useFx(ctx), [currency, setCurrency] = useState(""), code = currency || fx.currency, [booked, setBooked] = useState(null);
  const { rate, field: rateField } = useRateField(fx, code, { initial: booked });
  const [rows] = useTable("shipments", [ctx.dataVersion]);
  const [sel, setSel] = useState("");
  const [f, setF] = useState({ fob: "", freight: "", insurance: "", qty: "", clearing: "", port: "", transport: "", margin: 25 });
  const load = id => { setSel(id); const s = rows.find(r => r.id === id); if (s) { setCurrency(s.currency); setBooked({ currency: s.currency, rate: Number(s.fx_rate) }); setF({ fob: s.fob_value, freight: s.freight_fc, insurance: s.insurance_fc, qty: s.total_qty || 1, clearing: s.clearing_pkr, port: s.port_charges_pkr, transport: s.transport_pkr, margin: 25 }); } };
  const n = k => Number(f[k]) || 0;
  // The rates start as the client's own and can be tried out here without changing anything.
  const [rates, setRates] = useState({}), list = importCharges().map(c => ({ ...c, rate: rates[c.id] ?? c.rate }));
  const cif = (n("fob") + n("freight") + n("insurance")) * rate; const charges = chargesOn(cif, n("qty"), list), levies = charges.reduce((s, c) => s + c.amount, 0); const local = n("clearing") + n("port") + n("transport"); const total = cif + levies + local; const unit = total / Math.max(1, n("qty")); const sell = unit * (1 + n("margin") / 100);
  const F = (k, label, step) => <Inp label={label} type="number" step={step} value={f[k]} onChange={e => setF(p => ({ ...p, [k]: e.target.value }))} />;
  const share = v => (total ? v / total : 0);
  const rowsOut = [["CIF value", cif, share(cif)], ...charges.map(c => [c.name, c.amount, share(c.amount)]), ["Clearing / port / transport", local, share(local)]];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
      <Card title="Inputs" color={G.blue}><div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
        <Sel label="Load from shipment (optional)" value={sel} onChange={e => load(e.target.value)}><option value="">— Manual entry —</option>{rows.map(r => <option key={r.id} value={r.id}>{r.id} · {r.vendor_name}</option>)}</Sel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>{F("fob", `FOB value (${code})`)}{F("freight", `Freight (${code})`)}{F("insurance", `Insurance (${code})`)}<CurrencySel fx={fx} value={code} onChange={v => { setBooked(null); setCurrency(v); }} />{F("qty", "Total units")}{F("margin", "Target margin %")}</div>
        {rateField}
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>Customs charges</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>{importCharges().map(c => <Inp key={c.id} label={`${c.name} ${c.kind === "unit" ? "per unit" : "%"}`} type="number" step="0.5" value={rates[c.id] ?? c.rate} onChange={e => setRates(r => ({ ...r, [c.id]: e.target.value }))} />)}</div>
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>Local charges ({fx.base})</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>{F("clearing", "Clearing agent")}{F("port", "Port / terminal")}{F("transport", "Transport")}</div>
      </div></Card>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Grid cols={2} mb={0}><Stat l="Total Landed Cost" v={fmt(total)} c={G.dark} /><Stat l="Landed Cost / Unit" v={fmt(unit)} c={G.amber} /><Stat l={`Selling Price @ ${n("margin")}%`} v={fmt(sell)} c={G.mid} /><Stat l="Levies share of cost" v={`${(levies / Math.max(1, total) * 100).toFixed(1)}%`} c={G.red} /></Grid>
        <Card title="Cost Build-up"><div style={{ padding: 14 }}>{rowsOut.map(([k, v, p]) => <div key={k} style={{ marginBottom: 9 }}><div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}><span>{k}</span><b>{fmt(v)} <span style={{ color: G.muted, fontWeight: 500 }}>({(p * 100).toFixed(1)}%)</span></b></div><div style={{ height: 7, background: G.pale, borderRadius: 4 }}><div style={{ height: "100%", width: `${p * 100}%`, background: G.dark, borderRadius: 4 }} /></div></div>)}<div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>Formula: CIF = (FOB + freight + insurance) × exchange rate; {charges.map(c => `${c.name} on CIF${c.compound ? " plus the charges before it" : ""}; `)}plus local charges.</div></div></Card>
        <Btn v="secondary" onClick={() => openPrintable("Landed Cost Estimate", `<table>${rowsOut.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${fmt(v)}</td></tr>`).join("")}<tr><td><b>Total landed</b></td><td class="r"><b>${fmt(total)}</b></td></tr><tr><td>Per unit (${n("qty")} units)</td><td class="r">${fmt(unit)}</td></tr><tr><td>Selling price @ ${n("margin")}% margin</td><td class="r">${fmt(sell)}</td></tr></table>`)}>🖨 Print Estimate</Btn>
      </div>
    </div>
  );
};

const LcPage = ({ ctx }) => {
  const [rows, reload] = useTable("lcs", [ctx.dataVersion]); const fx = useFx(ctx);
  const [add, setAdd] = useState(false); const [f, setF] = useState({ number: "", bank: startWith("banks", "Meezan"), beneficiary: "", currency: "", amount: "", margin_pct: 20, expiry: todayStr() });
  const rate = fx.rateOf, currency = f.currency || fx.currency, noRate = [...new Set(rows.filter(r => r.status !== "Settled").map(r => r.currency))].filter(c => !rate(c));
  const setStatus = async (r, status) => { await sbPost("upsert", { table: "lcs", label: "LC", row: { ...r, status } }); ctx.notify(`✅ ${r.id} ${status}`); reload(); };
  const save = async () => { if (!f.beneficiary || !validNum(f.amount) || +f.amount <= 0) return ctx.notify("Enter beneficiary and amount", "err"); await sbPost("upsert", { table: "lcs", prefix: "LC", label: "LC", row: { ...f, currency, amount: +f.amount, status: "Open", issue_date: todayStr(), shipment_id: null } }); ctx.notify("✅ LC opened"); setAdd(false); reload(); };
  const open = rows.filter(r => r.status !== "Settled");
  return (
    <div>
      <Toolbar><div style={{ flex: 1 }} /><Btn sm onClick={() => setAdd(true)}>+ Open LC</Btn></Toolbar>
      {fx.ready && noRate.map(c => <NeedRate key={c} ctx={ctx} fx={fx} code={c} />)}
      <Grid cols={4}><Stat l="Open LCs" v={open.length} c={G.blue} /><Stat l={`Open LC Value (${fx.base})`} v={fmt(open.reduce((s, r) => s + r.amount * rate(r.currency), 0))} c={G.purple} /><Stat l="Cash Margin Held" v={fmt(open.reduce((s, r) => s + r.amount * rate(r.currency) * r.margin_pct / 100, 0))} c={G.amber} /><Stat l="Expiring in 30 days" v={open.filter(r => r.expiry <= dayStr(Date.now() + 30 * 864e5)).length} c={G.red} /></Grid>
      <Card title="Letters of Credit"><TblWrap compact heads={["LC", "Number", "Bank", "Beneficiary", "Amount", `In ${fx.base}`, "Margin", "Issued", "Expiry", "Status", "Actions"]} rows={rows.map(r => [<b style={{ fontSize: 11, color: G.dark }}>{r.id}</b>, <span style={{ fontSize: 10 }}>{r.number}</span>, <span style={{ fontSize: 10, color: G.muted }}>{r.bank}</span>, <span style={{ fontSize: 11, fontWeight: 600 }}>{r.beneficiary}</span>, <b style={{ fontSize: 11 }}>{fmtCur(r.amount, r.currency)}</b>, <span style={{ fontSize: 11 }}>{rate(r.currency) ? fmt(r.amount * rate(r.currency)) : "no rate yet"}</span>, <span style={{ fontSize: 10 }}>{r.margin_pct}%</span>, <span style={{ fontSize: 10, color: G.muted }}>{r.issue_date}</span>, <span style={{ fontSize: 10, fontWeight: 700, color: r.expiry < todayStr() && r.status !== "Settled" ? G.red : G.muted }}>{r.expiry}</span>, <SPill s={r.status} />, <div style={{ display: "flex", gap: 4 }}>{r.status === "Open" && <Btn sm v="secondary" onClick={() => setStatus(r, "Documents Received")}>Docs Received</Btn>}{r.status === "Documents Received" && <Btn sm v="success" onClick={() => setStatus(r, "Settled")}>Settle</Btn>}</div>])} /></Card>
      {add && <Modal title="📜 Open Letter of Credit" onClose={() => setAdd(false)}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}><div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}><Inp label="LC number from the bank" value={f.number} onChange={e => setF(p => ({ ...p, number: e.target.value }))} /><Sel label="Issuing Bank" value={f.bank} onChange={e => setF(p => ({ ...p, bank: e.target.value }))}>{options("banks", f.bank).map(b => <option key={b}>{b}</option>)}</Sel><Sel label="Beneficiary" value={f.beneficiary} onChange={e => setF(p => ({ ...p, beneficiary: e.target.value }))}><option value="">— Supplier —</option>{ctx.vendors.filter(v => v.country !== country("homeCountry")).map(v => <option key={v.id}>{v.name}</option>)}</Sel><CurrencySel fx={fx} value={currency} onChange={v => setF(p => ({ ...p, currency: v }))} /><Inp label="Amount" type="number" value={f.amount} onChange={e => setF(p => ({ ...p, amount: e.target.value }))} /><Inp label="Cash Margin %" type="number" value={f.margin_pct} onChange={e => setF(p => ({ ...p, margin_pct: +e.target.value }))} /><Inp label="Expiry" type="date" value={f.expiry} onChange={e => setF(p => ({ ...p, expiry: e.target.value }))} /></div><div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={() => setAdd(false)}>Cancel</Btn><Btn onClick={save}>💾 Open LC</Btn></div></div></Modal>}
    </div>
  );
};

const CurrenciesPage = ({ ctx }) => {
  const fx = useFx(ctx); const [ships] = useTable("shipments", [ctx.dataVersion]);
  const exposure = {}; ships.filter(s => !inStock(s) && s.currency !== fx.base).forEach(s => { exposure[s.currency] = (exposure[s.currency] || 0) + landed(s).fcTotal; });
  const total = Object.entries(exposure).reduce((sum, [c, v]) => sum + v * fx.rateOf(c), 0);
  if (!fx.ready) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))", gap: 14, alignItems: "start" }}>
      <RatesCard ctx={ctx} fx={fx} extra={{ head: "On open shipments", cell: c => <span style={{ fontSize: 11 }}>{exposure[c] ? `${fmtCur(exposure[c], c)}${fx.rateOf(c) ? ` ≈ ${fmt(exposure[c] * fx.rateOf(c))}` : ""}` : "—"}</span> }} />
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Converter fx={fx} />
        <Card title="What a move in the rates does to open shipments" color={G.amber}><div style={{ padding: 14, fontSize: 12 }}>{[-5, -2, 2, 5].map(p => <div key={p} style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: `1px solid ${G.pale}` }}><span>{fx.base} {p > 0 ? "weakens" : "strengthens"} {Math.abs(p)}%</span><b style={{ color: p > 0 ? G.red : G.mid }}>{p > 0 ? "+" : "−"}{fmt(Math.abs(total * p / 100))}</b></div>)}<div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>Impact on the {fx.base} cost of goods not yet landed.</div></div></Card>
      </div>
    </div>
  );
};

const SuppliersPage = ({ ctx }) => {
  const fx = useFx(ctx);
  const [ships] = useTable("shipments", [ctx.dataVersion]);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(280px,1fr))", gap: 12 }}>
      {ctx.vendors.map(v => { const ap = ctx.ap.find(a => a.vendorId === v.id) || {}; const vs = ships.filter(s => s.vendor_id === v.id); return <div key={v.id} style={{ background: G.card, borderRadius: 11, padding: 16, boxShadow: "0 2px 10px rgba(15,59,76,0.07)", borderLeft: `4px solid ${v.country === country("homeCountry") ? G.muted : G.blue}` }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}><div style={{ fontWeight: 800, fontSize: 13 }}>{v.name}</div><Pill text={v.country} color={v.country === country("homeCountry") ? G.muted : G.blue} bg={v.country === country("homeCountry") ? "#EEF2F3" : G.sky} /></div>
        <div style={{ fontSize: 10, color: G.muted, margin: "3px 0 10px" }}>{v.category} · {v.contact} · trades in {v.currency || fx.base}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6 }}>{[["Shipments", vs.length], ["Active", vs.filter(s => !inStock(s)).length], ["AP Due", fmt(ap.balance || 0)]].map(([l, x]) => <div key={l} style={{ background: G.pale, borderRadius: 6, padding: "6px 5px", textAlign: "center" }}><div style={{ fontSize: 10, fontWeight: 700 }}>{x}</div><div style={{ fontSize: 8, color: G.muted }}>{l}</div></div>)}</div>
        <div style={{ marginTop: 8, display: "flex", gap: 6 }}><Btn sm v="ghost" onClick={() => ctx.setModal({ t: "editVendor", d: v })}>✏️ Edit</Btn>{(ap.balance || 0) > 0 && <Btn sm v="danger" onClick={() => ctx.setModal({ t: "vendorPayment", d: { vendorId: v.id } })}>Pay</Btn>}</div>
      </div>; })}
    </div>
  );
};

const DashboardExtra = ({ ctx }) => {
  const [ships] = useTable("shipments", [ctx.dataVersion]); const [lcs] = useTable("lcs", [ctx.dataVersion]);
  const transit = ships.filter(inTransitNow); const next = [...ships].filter(s => !inStock(s) && phaseOf(FLOW, s) !== "cleared").sort((a, b) => a.eta.localeCompare(b.eta))[0];
  return <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 12 }}><Kpi label="Containers in Transit" value={transit.length} sub={`${ships.filter(s => phaseOf(FLOW, s) === "customs").length} at customs`} color={G.blue} icon={Ship} /><Kpi label="Landed Value in Transit" value={fmt(transit.reduce((s, r) => s + landed(r).total, 0))} color={G.amber} icon={Container} /><Kpi label="Open LCs" value={lcs.filter(l => l.status !== "Settled").length} sub={lcs.filter(l => l.status === "Open").length + " awaiting docs"} color={G.purple} icon={Globe} /><Kpi label="Next Arrival" value={next ? next.eta : "—"} sub={next ? `${next.id} · ${next.vendor_name}` : ""} color={G.mid} icon={Coins} /></div>;
};

export const IMPORTER = {
  navGroups: [{ group: "Import Operations", items: [{ id: "shipments", label: "Shipments" }, { id: "landedcost", label: "Landed Cost" }, { id: "lcs", label: "Letters of Credit" }, { id: "currencies", label: "Currencies & FX" }, { id: "suppliers", label: "Overseas Suppliers" }] }],
  pages: { shipments: ShipmentsPage, landedcost: LandedCostPage, lcs: LcPage, currencies: CurrenciesPage, suppliers: SuppliersPage },
  DashboardExtra,
};
