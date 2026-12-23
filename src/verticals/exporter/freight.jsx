// Exporter edition: freight companies with per-kg rate cards, and local delivery rates in the destination country.
import { useState, useMemo } from "react";
import { G, Inp, Sel, Btn, Modal, TblWrap, validNum } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Pill, useTable } from "../shared.jsx";
import { sbPost } from "../../data/mockApi.js";
import { fmt, fmtCur } from "../../lib/config.js";
import { quoteFreight, quoteLocal, costConsignment, toBase, currencyOf, localCurrency, FREIGHT_MODES, LOCAL_BASIS } from "../../lib/exportCalc.js";
import { usePrimary, dual, Money, FxStrip, Chips, Empty, Loading, ModePill, slabLabel, localWorkings, nextId } from "./common.jsx";
import { useFx, CurrencySel, NeedRate } from "../money.jsx";
import { listOf, options, startWith, country } from "../../lib/settings.js";

const goodsAll = () => ["General", ...listOf("goodsTypes")];
const BASIS_C = { kg: [G.blue, G.sky], carton: [G.purple, "#F3E5F5"], trip: [G.amber, "#FFF4E5"] };
const BasisPill = ({ b }) => <Pill text={LOCAL_BASIS[b] || b} color={BASIS_C[b]?.[0]} bg={BASIS_C[b]?.[1]} />;

// ── Freight companies and per-kg rates ──
export const FreightRatesPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary();
  const [carriers, reloadC, loadingC] = useTable("freight_carriers", [ctx.dataVersion]); const [addC, setAddC] = useState(false);
  const [rates, reload] = useTable("freight_rates", [ctx.dataVersion]);
  const [cons] = useTable("consignments", [ctx.dataVersion]); const [local] = useTable("local_rates", [ctx.dataVersion]);
  const [q, setQ] = useState({ goods: startWith("goodsTypes"), kg: 120, mode: "Air", city: startWith("arrivalCities", "Lahore") });
  const [sel, setSel] = useState({ carrier: "", mode: "" });
  const [edit, setEdit] = useState(null); const [add, setAdd] = useState(false);
  const paid = useMemo(() => { let kg = 0, cost = 0; cons.forEach(c => { const t = costConsignment(c, { freightRates: rates, localRates: local, rateOf: fx.rateOf }).totals; kg += t.kg; cost += t.freightBase; }); return kg ? cost / kg : 0; }, [cons, rates, local, fx]);
  const carrierForm = addC && <CarrierForm ctx={ctx} carriers={carriers} onClose={() => setAddC(false)} onSaved={id => { setAddC(false); setSel({ carrier: id, mode: "" }); reloadC(); }} />;
  if (!fx.ready || (loadingC && !carriers.length)) return <Loading />;
  if (!carriers.length) return <Card title="Freight companies"><Empty><div style={{ marginBottom: 12 }}>No freight companies yet. Add the cargo companies you ship with, then enter their rates per kg.</div><Btn sm onClick={() => setAddC(true)}>+ Add freight company</Btn></Empty>{carrierForm}</Card>;
  const quotes = quoteFreight(rates, carriers, { ...q, kg: Number(q.kg) || 0 }, fx.rateOf);
  const carrier = carriers.find(c => c.id === sel.carrier) || carriers[0];
  const mode = carrier.modes.includes(sel.mode) ? sel.mode : carrier.modes[0];
  const card = rates.filter(r => r.carrier_id === carrier.id && r.mode === mode);
  const slabs = [...new Map(card.map(r => [`${r.min_kg}|${r.max_kg}`, r])).values()].sort((a, b) => a.min_kg - b.min_kg);
  const goodsList = [...new Set([...goodsAll(), ...card.map(r => r.goods)])].filter(g => card.some(r => r.goods === g));
  const cities = [...new Set([...listOf("arrivalCities"), ...card.map(r => r.city)])].filter(c => card.some(r => r.city === c));
  // The cheapest way to bring in 100 kg of general goods, over every arrival city with a rate.
  const best = m => [...new Set(rates.filter(r => r.mode === m).map(r => r.city))].flatMap(city => quoteFreight(rates, carriers, { mode: m, city, goods: "General", kg: 100 }, fx.rateOf).slice(0, 1).map(x => ({ ...x, city }))).sort((a, b) => a.costBase - b.costBase)[0];
  const noRate = [...new Set(rates.map(currencyOf))].filter(c => !fx.rateOf(c) && c !== fx.currency);
  const bestAir = best("Air"), bestSea = best("Sea");
  const saveCell = async () => { const v = Number(edit.value); if (!(v > 0)) return setEdit(null); const r = rates.find(x => x.id === edit.id); await sbPost("upsert", { table: "freight_rates", label: "Freight rate", row: { ...r, rate: v } }); ctx.notify("✅ Rate updated"); setEdit(null); reload(); };
  const removeCell = async () => { await sbPost("remove", { table: "freight_rates", id: edit.id }); ctx.notify("Rate removed"); setEdit(null); reload(); };
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note={`Freight is quoted per kg; its value in ${fx.base} follows today's rate.`} />
      {noRate.map(c => <NeedRate key={c} ctx={ctx} fx={fx} code={c} />)}
      <Grid cols={4}>
        <Stat l="Freight companies" v={carriers.length} sub={`${rates.length} rates on file`} />
        {bestAir && (() => { const [a, b] = dual(p, { fc: bestAir.perKgFc, doc: fx.of(bestAir.currency) }); return <Stat l={`Cheapest air / kg (${bestAir.city}, 100 kg)`} v={a} sub={[b, bestAir.carrier.name].filter(Boolean).join(" · ")} c={G.purple} />; })()}
        {bestSea && (() => { const [a, b] = dual(p, { fc: bestSea.perKgFc, doc: fx.of(bestSea.currency) }); return <Stat l={`Cheapest sea / kg (${bestSea.city}, 100 kg)`} v={a} sub={[b, bestSea.carrier.name].filter(Boolean).join(" · ")} c={G.blue} />; })()}
        {(() => { const [a, b] = dual(p, { base: paid, doc: fx }); return <Stat l="Average paid / kg (all consignments)" v={a} sub={b} c={G.amber} />; })()}
      </Grid>
      <Card title="Compare companies for a load" color={G.blue} style={{ marginBottom: 14 }}>
        <div style={{ padding: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 12 }}>
            <Sel label="Type of goods" value={q.goods} onChange={e => setQ(s => ({ ...s, goods: e.target.value }))}>{goodsAll().map(g => <option key={g}>{g}</option>)}</Sel>
            <Inp label="Weight (kg)" type="number" value={q.kg} onChange={e => setQ(s => ({ ...s, kg: e.target.value }))} />
            <Sel label="Air or sea" value={q.mode} onChange={e => setQ(s => ({ ...s, mode: e.target.value }))}>{FREIGHT_MODES.map(m => <option key={m}>{m}</option>)}</Sel>
            <Sel label={`Arrival city in ${country("homeCountry")}`} value={q.city} onChange={e => setQ(s => ({ ...s, city: e.target.value }))}>{options("arrivalCities", q.city).map(c => <option key={c}>{c}</option>)}</Sel>
          </div>
          {quotes.length ? <TblWrap compact heads={["", "Company", "Weight slab", "Rate per kg", "Charged weight", "Freight cost", "Transit", "Notes"]} rows={quotes.map((x, i) => [
            i === 0 ? <Pill text="Cheapest" color={G.mid} bg={G.pale} /> : <span style={{ fontSize: 10, color: G.muted }}>+{((x.costBase / quotes[0].costBase - 1) * 100).toFixed(0)}%</span>,
            <b style={{ fontSize: 11 }}>{x.carrier.name}</b>,
            <span style={{ fontSize: 10, color: G.muted }}>{slabLabel(x.row)}</span>,
            <Money fc={x.perKgFc} doc={fx.of(x.currency)} />,
            <span style={{ fontSize: 11 }}>{Math.round(x.chargeable).toLocaleString()} kg</span>,
            <Money fc={x.costFc} doc={fx.of(x.currency)} size={12} color={i === 0 ? G.mid : G.ink} />,
            <span style={{ fontSize: 10, color: G.muted }}>{x.row.transit_days} days</span>,
            <span style={{ fontSize: 10, color: G.muted }}>{[x.row.usedGeneral && "general rate (no rate for this goods type)", x.chargeable > Number(q.kg) && `minimum ${x.row.floorKg} kg charged`].filter(Boolean).join(" · ") || "—"}</span>,
          ])} /> : <Empty>No company has a {q.mode.toLowerCase()} rate to {q.city}.</Empty>}
          {quotes.length > 1 && <div style={{ fontSize: 11, color: G.muted, marginTop: 8 }}>Choosing {quotes[0].carrier.name} over {quotes[quotes.length - 1].carrier.name} saves <b style={{ color: G.mid }}>{fmt(quotes[quotes.length - 1].costBase - quotes[0].costBase)}</b> on this load.</div>}
        </div>
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))", gap: 12, marginBottom: 14 }}>
        {carriers.map(c => { const on = c.id === carrier.id; const low = m => { const value = r => toBase(r.rate, fx.rateOf(currencyOf(r))), r = rates.filter(r => r.carrier_id === c.id && r.mode === m && r.goods === "General").sort((a, b) => value(a) - value(b))[0]; return r ? dual(p, { fc: Number(r.rate), doc: fx.of(currencyOf(r)) }) : ["No rate yet", "—"]; }; return (
          <div key={c.id} onClick={() => setSel({ carrier: c.id, mode: c.modes[0] })} className="td-card" style={{ background: G.card, borderRadius: 11, padding: 14, cursor: "pointer", boxShadow: "0 2px 10px rgba(15,23,42,0.07)", borderTop: `3px solid ${on ? G.dark : G.border}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}><div style={{ fontWeight: 800, fontSize: 13 }}>{c.name}</div><div style={{ display: "flex", gap: 4 }}>{c.modes.map(m => <ModePill key={m} mode={m} />)}</div></div>
            <div style={{ fontSize: 10, color: G.muted, margin: "3px 0 8px" }}>{c.hub} · {c.service}</div>
            <div style={{ display: "flex", gap: 6 }}>{c.modes.map(m => <div key={m} style={{ flex: 1, background: G.pale, borderRadius: 6, padding: "6px 8px" }}><div style={{ fontSize: 8, color: G.muted, fontWeight: 700 }}>{m.toUpperCase()} FROM / KG</div><div style={{ fontSize: 11, fontWeight: 800 }}>{low(m)[0]}</div><div style={{ fontSize: 9, color: G.muted }}>{low(m)[1]}</div></div>)}</div>
          </div>); })}
      </div>
      <Card title={`Rate card — ${carrier.name}`} right={<div style={{ display: "flex", gap: 6, alignItems: "center" }}>{carrier.modes.map(m => <button key={m} onClick={() => setSel({ carrier: carrier.id, mode: m })} style={{ padding: "4px 10px", borderRadius: 16, border: "1.5px solid rgba(255,255,255,0.6)", background: m === mode ? G.white : "transparent", color: m === mode ? G.dark : G.white, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{m}</button>)}<Btn sm v="secondary" onClick={() => setAddC(true)}>+ Add company</Btn><Btn sm v="secondary" onClick={() => setAdd(true)}>+ Add rate</Btn></div>}>
        <TblWrap compact heads={["Arrival city", "Type of goods", ...slabs.map(slabLabel), "Transit"]} rows={cities.flatMap(city => goodsList.map(goods => {
          const cells = slabs.map(s => card.find(r => r.city === city && r.goods === goods && r.min_kg === s.min_kg && r.max_kg === s.max_kg));
          return [<b style={{ fontSize: 11 }}>{city}</b>, <span style={{ fontSize: 11 }}>{goods}</span>, ...cells.map(r => !r ? <span style={{ color: G.muted }}>—</span> : edit?.id === r.id
            ? <div style={{ display: "flex", gap: 4, alignItems: "center" }}><input autoFocus type="number" value={edit.value} onChange={e => setEdit({ id: r.id, value: e.target.value })} onKeyDown={e => { if (e.key === "Enter") saveCell(); if (e.key === "Escape") setEdit(null); }} style={{ width: 90, border: `1.5px solid ${G.dark}`, borderRadius: 6, padding: "4px 6px", fontSize: 11 }} /><Btn sm onClick={saveCell}>Save</Btn><Btn sm v="danger" onClick={removeCell}>✕</Btn></div>
            : <div onClick={() => setEdit({ id: r.id, value: String(r.rate) })} title="Click to change this rate" style={{ cursor: "pointer" }}><Money fc={Number(r.rate)} doc={fx.of(currencyOf(r))} /></div>),
          <span style={{ fontSize: 10, color: G.muted }}>{cells.find(Boolean)?.transit_days ?? "—"} days</span>];
        }))} />
        <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted }}>Rate per kg. Click any rate to change it. Goods types without their own row are charged at the General rate. A load lighter than the first slab is charged at that slab's minimum weight.</div>
      </Card>
      {carrierForm}
      {add && <RateForm ctx={ctx} fx={fx} carriers={carriers} rates={rates} init={{ carrier_id: carrier.id, mode }} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload(); }} />}
    </div>
  );
};

const CarrierForm = ({ ctx, carriers, onClose, onSaved }) => {
  const [f, setF] = useState({ name: "", modes: "Air and sea", hub: "", service: "" });
  const save = async () => {
    const name = f.name.trim();
    if (!name) return ctx.notify("Enter the company name", "err");
    if (carriers.some(c => c.name.toLowerCase() === name.toLowerCase())) return ctx.notify(`${name} already exists`, "err");
    const id = nextId(carriers, "FC", 2);
    await sbPost("upsert", { table: "freight_carriers", label: "Freight company", row: { id, name, modes: f.modes === "Air and sea" ? ["Air", "Sea"] : [f.modes], hub: f.hub, service: f.service, vendor_id: null } });
    ctx.notify("✅ Freight company added"); onSaved(id);
  };
  return (
    <Modal title="Add freight company" onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Inp label="Company name" value={f.name} onChange={e => setF(s => ({ ...s, name: e.target.value }))} />
          <Sel label="Ships by" value={f.modes} onChange={e => setF(s => ({ ...s, modes: e.target.value }))}>{["Air and sea", ...FREIGHT_MODES].map(m => <option key={m}>{m}</option>)}</Sel>
          <Inp label="Based in" value={f.hub} onChange={e => setF(s => ({ ...s, hub: e.target.value }))} />
          <Inp label="Service (optional)" value={f.service} onChange={e => setF(s => ({ ...s, service: e.target.value }))} placeholder="e.g. Door to door" />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn onClick={save}>💾 Save company</Btn></div>
      </div>
    </Modal>
  );
};

const RateForm = ({ ctx, fx, carriers, rates, init, onClose, onSaved }) => {
  const [f, setF] = useState({ carrier_id: init.carrier_id, mode: init.mode, city: startWith("arrivalCities", "Lahore"), goods: "General", min_kg: 0, max_kg: "", rate: "", transit_days: 5, currency: rates.filter(r => r.carrier_id === init.carrier_id).map(currencyOf).pop() || fx.currency });
  const c = carriers.find(x => x.id === f.carrier_id);
  const save = async () => {
    if (!validNum(f.rate) || !(+f.rate > 0)) return ctx.notify("Enter the rate per kg", "err");
    if (f.max_kg !== "" && +f.max_kg <= +f.min_kg) return ctx.notify("The upper weight must be above the lower weight", "err");
    await sbPost("upsert", { table: "freight_rates", label: "Freight rate", row: { id: nextId(rates, "FR", 4), carrier_id: f.carrier_id, mode: f.mode, city: f.city, goods: f.goods, min_kg: +f.min_kg || 0, max_kg: f.max_kg === "" ? null : +f.max_kg, rate: +f.rate, currency: f.currency, transit_days: +f.transit_days || 0 } });
    ctx.notify("✅ Rate added"); onSaved();
  };
  return (
    <Modal title="➕ Add freight rate" onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Sel label="Freight company" value={f.carrier_id} onChange={e => { const n = carriers.find(x => x.id === e.target.value); setF(s => ({ ...s, carrier_id: e.target.value, mode: n.modes.includes(s.mode) ? s.mode : n.modes[0] })); }}>{carriers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</Sel>
          <Sel label="Air or sea" value={f.mode} onChange={e => setF(s => ({ ...s, mode: e.target.value }))}>{(c?.modes || FREIGHT_MODES).map(m => <option key={m}>{m}</option>)}</Sel>
          <Sel label="Arrival city" value={f.city} onChange={e => setF(s => ({ ...s, city: e.target.value }))}>{options("arrivalCities", f.city).map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="Type of goods" value={f.goods} onChange={e => setF(s => ({ ...s, goods: e.target.value }))}>{goodsAll().map(x => <option key={x}>{x}</option>)}</Sel>
          <Inp label="From weight (kg)" type="number" value={f.min_kg} onChange={e => setF(s => ({ ...s, min_kg: e.target.value }))} />
          <Inp label="Up to (kg, blank = no limit)" type="number" value={f.max_kg} onChange={e => setF(s => ({ ...s, max_kg: e.target.value }))} />
          <CurrencySel fx={fx} value={f.currency} onChange={v => setF(s => ({ ...s, currency: v }))} />
          <Inp label={`Rate per kg (${f.currency})`} aria-label="Rate per kg" type="number" value={f.rate} onChange={e => setF(s => ({ ...s, rate: e.target.value }))} />
          <Inp label="Transit days" type="number" value={f.transit_days} onChange={e => setF(s => ({ ...s, transit_days: e.target.value }))} />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn onClick={save}>💾 Save rate</Btn></div>
      </div>
    </Modal>
  );
};

// ── Local delivery in the destination country ──
export const LocalDeliveryPage = ({ ctx }) => {
  const fx = useFx(ctx);
  const [rows, reload] = useTable("local_rates", [ctx.dataVersion]);
  const [picked, setC] = useState({ from: "", to: "", kg: 300, cartons: 20 });
  const [chip, setFrom] = useState("All"); const [form, setForm] = useState(null);
  if (!fx.ready) return <Loading />;
  // Only routes with a rate can be compared, so the choice falls back to one that exists.
  const froms = [...new Set(rows.map(r => r.from))], from = froms.includes(chip) ? chip : "All";
  const start = froms.includes(picked.from) ? picked.from : froms[0], tos = [...new Set(rows.filter(r => r.from === start).map(r => r.to))];
  const c = { ...picked, from: start, to: tos.includes(picked.to) ? picked.to : tos.find(x => x !== start) || tos[0] };
  const load = { kg: Number(c.kg) || 0, cartons: Number(c.cartons) || 0 };
  const quotes = quoteLocal(rows, { from: c.from, to: c.to, ...load }, fx.rateOf);
  const list = rows.filter(r => from === "All" || r.from === from).sort((a, b) => a.from.localeCompare(b.from) || a.km - b.km || a.to.localeCompare(b.to) || a.transporter.localeCompare(b.transporter));
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note={`Delivery from the arrival city to your customers in ${country("homeCountry")}.`} />
      <Grid cols={4}>
        <Stat l="Routes covered" v={new Set(rows.map(r => `${r.from}>${r.to}`)).size} sub={froms.length ? `from ${froms.join(", ")}` : "no rates yet"} />
        <Stat l="Transporters" v={new Set(rows.map(r => r.transporter)).size} sub="per kg · per carton · flat per trip" c={G.blue} />
        <Stat l={quotes[0] ? `Cheapest ${c.from} → ${c.to}` : "Cheapest delivery"} v={quotes[0] ? fmt(quotes[0].cost) : "—"} sub={quotes[0]?.row.transporter || "no rate on file"} c={G.mid} />
        <Stat l="Dearest option" v={quotes.length ? fmt(quotes[quotes.length - 1].cost) : "—"} sub={quotes.length ? quotes[quotes.length - 1].row.transporter : ""} c={G.red} />
      </Grid>
      <Card title="Work out a local delivery" color={G.blue} style={{ marginBottom: 14 }}>
        <div style={{ padding: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 12 }}>
            <Sel label="Consignment arrives in" value={c.from} onChange={e => { const f = e.target.value; const t = [...new Set(rows.filter(r => r.from === f).map(r => r.to))]; setC(s => ({ ...s, from: f, to: t.includes(s.to) ? s.to : t.find(x => x !== f) || t[0] })); }}>{froms.map(x => <option key={x}>{x}</option>)}</Sel>
            <Sel label="Deliver to" value={c.to} onChange={e => setC(s => ({ ...s, to: e.target.value }))}>{tos.map(x => <option key={x}>{x}</option>)}</Sel>
            <Inp label="Weight (kg)" type="number" value={c.kg} onChange={e => setC(s => ({ ...s, kg: e.target.value }))} />
            <Inp label="Cartons" type="number" value={c.cartons} onChange={e => setC(s => ({ ...s, cartons: e.target.value }))} />
          </div>
          {quotes.length ? <TblWrap compact heads={["", "Transporter", "Charged", "How it is worked out", "Cost", "Per kg", "Transit"]} rows={quotes.map((x, i) => [
            i === 0 ? <Pill text="Cheapest" color={G.mid} bg={G.pale} /> : <span style={{ fontSize: 10, color: G.muted }}>+{quotes[0].cost ? ((x.cost / quotes[0].cost - 1) * 100).toFixed(0) : 0}%</span>,
            <b style={{ fontSize: 11 }}>{x.row.transporter}</b>,
            <BasisPill b={x.row.basis} />,
            <span style={{ fontSize: 10, color: G.muted }}>{localWorkings(x.row, load)}</span>,
            <Money base={x.cost} doc={localCurrency(x.row) === fx.base ? fx : fx.of(localCurrency(x.row))} size={12} color={i === 0 ? G.mid : G.ink} />,
            <span style={{ fontSize: 11 }}>{load.kg ? fmt(x.cost / load.kg) : "—"}</span>,
            <span style={{ fontSize: 10, color: G.muted }}>{x.row.transit_days} day{x.row.transit_days === 1 ? "" : "s"}</span>,
          ])} /> : <Empty>No transporter rate on file for {c.from} → {c.to}. Add one below.</Empty>}
          <div style={{ fontSize: 10, color: G.muted, marginTop: 8 }}>This cost is added to landed cost for goods forwarded from the arrival city, shared across the goods by weight (by cartons when charged per carton).</div>
        </div>
      </Card>
      <Card title="Local delivery rates" right={<Btn sm v="secondary" onClick={() => setForm({})}>+ Add route rate</Btn>}>
        <div style={{ padding: "10px 14px 0" }}><Chips options={["All", ...froms].map(x => [x, x === "All" ? "All arrival cities" : `From ${x}`])} value={from} onChange={setFrom} /></div>
        <TblWrap compact heads={["Route", "Distance", "Transporter", "Charged", "Rate", "Minimum", "Vehicle capacity", "Transit", ""]} rows={list.map(r => [
          <b style={{ fontSize: 11 }}>{r.from} → {r.to}</b>,
          <span style={{ fontSize: 10, color: G.muted }}>{r.km ? `${r.km} km` : "in city"}</span>,
          <span style={{ fontSize: 11 }}>{r.transporter}</span>,
          <BasisPill b={r.basis} />,
          <b style={{ fontSize: 11 }}>{fmtCur(r.rate, localCurrency(r))} <span style={{ fontWeight: 500, color: G.muted }}>/ {r.basis === "trip" ? "trip" : r.basis}</span></b>,
          <span style={{ fontSize: 11 }}>{r.min_charge ? fmtCur(r.min_charge, localCurrency(r)) : "—"}</span>,
          <span style={{ fontSize: 11 }}>{r.capacity_kg ? `${Number(r.capacity_kg).toLocaleString()} kg` : "—"}</span>,
          <span style={{ fontSize: 10, color: G.muted }}>{r.transit_days} day{r.transit_days === 1 ? "" : "s"}</span>,
          <Btn sm v="ghost" onClick={() => setForm(r)}>Edit</Btn>,
        ])} />
      </Card>
      {form && <LocalForm ctx={ctx} fx={fx} rows={rows} init={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
    </div>
  );
};

const LocalForm = ({ ctx, fx, rows, init, onClose, onSaved }) => {
  const [f, setF] = useState({ from: startWith("deliveryCities", "Lahore"), to: startWith("deliveryCities", "Islamabad"), transporter: "", basis: "kg", rate: "", min_charge: 0, capacity_kg: 1000, transit_days: 1, km: 0, currency: localCurrency(init.id ? init : rows[rows.length - 1]), ...init });
  const names = [...new Set(rows.map(r => r.transporter))];
  const save = async () => {
    if (!f.transporter.trim()) return ctx.notify("Enter the transporter", "err");
    if (!validNum(f.rate) || !(+f.rate > 0)) return ctx.notify("Enter the rate", "err");
    await sbPost("upsert", { table: "local_rates", label: "Local delivery rate", row: { id: f.id || nextId(rows, "LR"), from: f.from, to: f.to, km: +f.km || 0, transporter: f.transporter.trim(), basis: f.basis, rate: +f.rate, currency: f.currency, min_charge: f.basis === "trip" ? 0 : +f.min_charge || 0, capacity_kg: f.basis === "trip" ? +f.capacity_kg || 1000 : null, transit_days: +f.transit_days || 1 } });
    ctx.notify(f.id ? "✅ Rate updated" : "✅ Rate added"); onSaved();
  };
  const remove = async () => { await sbPost("remove", { table: "local_rates", id: f.id }); ctx.notify("Rate removed"); onSaved(); };
  return (
    <Modal title={f.id ? `✏️ ${f.from} → ${f.to}` : "➕ Add local delivery rate"} onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Sel label="From (arrival city)" value={f.from} onChange={e => setF(s => ({ ...s, from: e.target.value }))}>{options("deliveryCities", f.from).map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="To" value={f.to} onChange={e => setF(s => ({ ...s, to: e.target.value }))}>{options("deliveryCities", f.to).map(x => <option key={x}>{x}</option>)}</Sel>
          <Inp label="Transporter" list="td-transporters" value={f.transporter} onChange={e => setF(s => ({ ...s, transporter: e.target.value }))} />
          <datalist id="td-transporters">{names.map(n => <option key={n} value={n} />)}</datalist>
          <Sel label="Charged" value={f.basis} onChange={e => setF(s => ({ ...s, basis: e.target.value }))}>{Object.entries(LOCAL_BASIS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Sel>
          <CurrencySel fx={fx} value={f.currency} onChange={v => setF(s => ({ ...s, currency: v }))} />
          <Inp label={`Rate (${f.currency} ${f.basis === "trip" ? "per trip" : `per ${f.basis}`})`} type="number" value={f.rate} onChange={e => setF(s => ({ ...s, rate: e.target.value }))} />
          {f.basis === "trip" ? <Inp label="Vehicle capacity (kg)" type="number" value={f.capacity_kg ?? ""} onChange={e => setF(s => ({ ...s, capacity_kg: e.target.value }))} /> : <Inp label={`Minimum charge (${f.currency})`} type="number" value={f.min_charge} onChange={e => setF(s => ({ ...s, min_charge: e.target.value }))} />}
          <Inp label="Distance (km)" type="number" value={f.km} onChange={e => setF(s => ({ ...s, km: e.target.value }))} />
          <Inp label="Transit days" type="number" value={f.transit_days} onChange={e => setF(s => ({ ...s, transit_days: e.target.value }))} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>{f.id ? <Btn v="danger" onClick={remove}>Delete</Btn> : <span />}<div style={{ display: "flex", gap: 8 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn onClick={save}>💾 Save</Btn></div></div>
      </div>
    </Modal>
  );
};
