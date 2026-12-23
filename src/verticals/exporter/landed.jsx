// Exporter edition: landed cost per unit for every product (goods + freight + other charges +
// local delivery inside Pakistan) and a what-if calculator.
import { useState, useMemo } from "react";
import { G, Inp, Sel, Btn, TblWrap } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill, useTable } from "../shared.jsx";
import { fmt } from "../../lib/config.js";
import { openPrintable } from "../../lib/invoiceDoc.js";
import { productLandedCosts, costConsignment, quoteFreight, quoteLocal, newestFirst, latestPrices, toIdr, fmtIdr, FREIGHT_MODES, LOCAL_BASIS } from "../../lib/exportCalc.js";
import { useFx, usePrimary, dual, Money, FxStrip, Chips, Row, Empty, Loading, ModePill, slabLabel, localWorkings, perK, esc } from "./common.jsx";
import { listOf, options, startWith } from "../../lib/settings.js";

const marginColor = m => (m < 0 ? [G.red, G.pink] : m < 15 ? [G.amber, "#FFF4E5"] : [G.mid, G.pale]);
const MarginPill = ({ m }) => { const [c, b] = marginColor(m); return <Pill text={`${m.toFixed(1)}%`} color={c} bg={b} />; };

export const LandedCostPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary();
  const [products, , loadingP] = useTable("products", [ctx.dataVersion]); const [cons] = useTable("consignments", [ctx.dataVersion]); const [carriers] = useTable("freight_carriers", [ctx.dataVersion]);
  const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]); const [pItems] = useTable("purchase_items", [ctx.dataVersion]);
  const [tab, setTab] = useState("products"); const [city, setCity] = useState("All"); const [basis, setBasis] = useState("today"); const [estMode, setEstMode] = useState("Sea");
  const [goods, setGoods] = useState("All"); const [q, setQ] = useState(""); const [pre, setPre] = useState(null);
  const items = useMemo(() => newestFirst(pItems, ctx.purchases), [pItems, ctx.purchases]);
  const rows = useMemo(() => (fx.rate && products.length ? productLandedCosts({ products, consignments: cons, freightRates: fr, localRates: lr, carriers, purchaseItems: items, fxToday: fx.rate, basis, city, est: { mode: estMode, arrival: estMode === "Sea" ? "Karachi" : "Lahore", kg: estMode === "Sea" ? 500 : 100 } }) : []), [products, cons, fr, lr, carriers, items, fx.rate, basis, city, estMode]);
  if (!fx.ready || (loadingP && !products.length)) return <Loading />;
  if (!products.length) return <Card title="Landed cost"><Empty>No products yet. Add them under Products to see what each one costs delivered.</Empty></Card>;
  const name = id => carriers.find(x => x.id === id)?.name || "—";
  const fil = rows.filter(r => (goods === "All" || r.product.category === goods) && (!q || r.product.name.toLowerCase().includes(q.toLowerCase())));
  const avg = fil.length ? fil.reduce((s, r) => s + r.marginPct, 0) / fil.length : 0;
  const low = [...fil].sort((a, b) => a.marginPct - b.marginPct)[0];
  const share = f => { const t = fil.reduce((s, r) => s + r.landedPkr, 0); return t ? fil.reduce((s, r) => s + f(r), 0) / t * 100 : 0; };
  const basedOn = r => (r.source === "consignment" ? `${r.consignment.id} · ${r.mode} → ${r.arrival}${r.to !== r.arrival ? ` → ${r.to}` : ""}` : `Estimate · ${r.mode} → ${r.arrival}${r.to !== r.arrival ? ` → ${r.to}` : ""}`);
  const print = () => openPrintable(`Landed cost per unit${city === "All" ? "" : ` — delivered to ${city}`}`, `<p class="muted">Rate: ${basis === "today" ? `today, Rp 1,000 = PKR ${perK(fx.rate)}` : "the rate on each consignment's booking date"}. Landed cost = goods + freight + other charges + local delivery in Pakistan.</p><table><tr><th>Product</th><th>Based on</th><th class="r">Goods</th><th class="r">Freight</th><th class="r">Other</th><th class="r">Local delivery</th><th class="r">Landed (PKR)</th><th class="r">Landed (Rp)</th><th class="r">Selling price</th><th class="r">Margin</th></tr>${fil.map(r => `<tr><td>${esc(r.product.name)}</td><td>${esc(basedOn(r))}</td><td class="r">${fmt(r.purchasePkr)}</td><td class="r">${fmt(r.freightPkr)}</td><td class="r">${fmt(r.otherPkr)}</td><td class="r">${fmt(r.localPkr)}</td><td class="r"><b>${fmt(r.landedPkr)}</b></td><td class="r">${fmtIdr(r.landedIdr)}</td><td class="r">${fmt(r.sell)}</td><td class="r">${r.marginPct.toFixed(1)}%</td></tr>`).join("")}</table>`);
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note="Landed cost = goods + freight + other charges + local delivery in Pakistan." />
      <Toolbar><Chips options={[["products", "Every product"], ["calc", "What-if calculator"]]} value={tab} onChange={setTab} /></Toolbar>
      {tab === "products" && <>
        <Toolbar>
          <Search value={q} onChange={setQ} placeholder="Search product…" />
          <Sel value={goods} onChange={e => setGoods(e.target.value)} style={{ width: 200 }}><option value="All">All goods types</option>{listOf("goodsTypes").map(g => <option key={g}>{g}</option>)}</Sel>
          <Sel value={city} onChange={e => setCity(e.target.value)} style={{ width: 190 }}><option value="All">Delivered to: latest</option>{listOf("deliveryCities").map(c => <option key={c} value={c}>Delivered to: {c}</option>)}</Sel>
          <Sel value={basis} onChange={e => setBasis(e.target.value)} style={{ width: 170 }}><option value="today">At today's rate</option><option value="booked">At booking-date rate</option></Sel>
          <Sel value={estMode} onChange={e => setEstMode(e.target.value)} style={{ width: 170 }}>{FREIGHT_MODES.map(m => <option key={m} value={m}>Estimates by {m.toLowerCase()}</option>)}</Sel>
          <Btn sm v="secondary" onClick={print}>🖨 Print</Btn>
          <Btn sm v="secondary" onClick={() => ctx.exportCsv("landed_cost.csv", fil.map(r => ({ product: r.product.name, goods: r.product.category, based_on: basedOn(r), buy: Math.round(r.purchasePkr), freight: Math.round(r.freightPkr), other: Math.round(r.otherPkr), local: Math.round(r.localPkr), landed_pkr: Math.round(r.landedPkr), landed_idr: Math.round(r.landedIdr), sell: r.sell, margin: r.marginPct.toFixed(1) })), [["product", "Product"], ["goods", "Goods type"], ["based_on", "Based on"], ["buy", "Goods PKR"], ["freight", "Freight PKR"], ["other", "Other PKR"], ["local", "Local delivery PKR"], ["landed_pkr", "Landed PKR"], ["landed_idr", "Landed IDR"], ["sell", "Selling price PKR"], ["margin", "Margin %"]])}>⬇ Export</Btn>
        </Toolbar>
        <Grid cols={4}>
          <Stat l="Products costed" v={fil.length} sub={`${fil.filter(r => r.source === "consignment").length} from consignments · ${fil.filter(r => r.source === "estimate").length} estimated`} />
          <Stat l="Average margin on landed cost" v={`${avg.toFixed(1)}%`} c={marginColor(avg)[0]} sub={(n => `${n} product${n === 1 ? "" : "s"} selling below landed cost`)(fil.filter(r => r.marginPct < 0).length)} />
          <Stat l="Freight share of landed cost" v={`${share(r => r.freightPkr).toFixed(1)}%`} sub={`local delivery ${share(r => r.localPkr).toFixed(1)}% · other ${share(r => r.otherPkr).toFixed(1)}%`} c={G.amber} />
          <Stat l="Thinnest margin" v={low ? `${low.marginPct.toFixed(1)}%` : "—"} sub={low?.product.name} c={G.red} />
        </Grid>
        <Card title={`Landed cost per unit${city === "All" ? "" : ` — delivered to ${city}`}`}>
          <TblWrap compact heads={["Product", "Based on", "Goods", "Freight", "Other", "Local delivery", "Landed cost / unit", "Selling price", "Margin", ""]} rows={fil.map(r => [
            <div><b style={{ fontSize: 11 }}>{r.product.name}</b><div style={{ fontSize: 9, color: G.muted }}>{r.product.category} · {r.product.weight_kg} kg</div></div>,
            <div style={{ whiteSpace: "nowrap" }}>{r.source === "consignment" ? <b style={{ fontSize: 11, color: G.dark }}>{r.consignment.id}</b> : <Pill text="Estimate" color={G.amber} bg="#FFF4E5" />}<div style={{ fontSize: 9, color: G.muted, marginTop: 2 }}>{r.mode} → {r.arrival}{r.to !== r.arrival ? ` → ${r.to}` : ""} · {name(r.carrier_id)}</div></div>,
            <Money pkr={r.purchasePkr} rate={r.rate} />,
            <Money pkr={r.freightPkr} rate={r.rate} />,
            <Money pkr={r.otherPkr} rate={r.rate} bold={false} />,
            r.localPkr > 0.5 ? <Money pkr={r.localPkr} rate={r.rate} bold={false} /> : <span style={{ color: G.muted }}>—</span>,
            <Money pkr={r.landedPkr} rate={r.rate} size={12} color={G.dark} />,
            <b style={{ fontSize: 11 }}>{fmt(r.sell)}</b>,
            <MarginPill m={r.marginPct} />,
            <Btn sm v="ghost" onClick={() => { setPre({ product_id: r.product.id, mode: r.mode, arrival: r.arrival, to: r.to }); setTab("calc"); }}>What-if</Btn>,
          ])} />
          <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted }}>Each product uses the latest consignment that carried it{city === "All" ? "" : ` to ${city}`}. Products with no such consignment are estimated from their latest invoice price, the cheapest company for a {estMode === "Sea" ? "500 kg sea" : "100 kg air"} load and the cheapest local route.</div>
        </Card>
      </>}
      {tab === "calc" && <Calculator key={pre ? `${pre.product_id}-${pre.to}` : "blank"} ctx={ctx} fx={fx} products={products} carriers={carriers} fr={fr} lr={lr} prices={latestPrices(pItems, ctx.purchases)} pre={pre} />}
    </div>
  );
};

const Calculator = ({ ctx, fx, products, carriers, fr, lr, prices, pre }) => {
  const [p] = usePrimary();
  const first = products.find(x => x.id === pre?.product_id) || products[0];
  const seed = pr => ({ product_id: pr.id, price: String(prices[pr.id]?.price ?? Math.round(pr.cost_price / fx.rate / 500) * 500), weight: String(pr.weight_kg ?? 0.5), per_carton: String(pr.per_carton ?? 1) });
  const [c, setC] = useState({ ...seed(first), qty: "300", mode: pre?.mode || "Air", arrival: pre?.arrival || startWith("arrivalCities", "Lahore"), carrier: "auto", to: pre?.to || "Islamabad", local: "auto", otherIdr: "", otherPkr: "", rateK: perK(fx.rate), markup: "25" });
  const set = patch => setC(s => ({ ...s, ...patch }));
  const pr = products.find(x => x.id === c.product_id) || first;
  const rate = Number(c.rateK) / 1000 || fx.rate;
  const qty = Number(c.qty) || 0, kg = qty * (Number(c.weight) || 0), cartons = Math.ceil(qty / Math.max(1, Number(c.per_carton) || 1));
  const able = carriers.filter(x => x.modes.includes(c.mode));
  const fq = quoteFreight(fr, able, { mode: c.mode, city: c.arrival, goods: pr.category, kg }, rate);
  const toCities = [c.arrival, ...new Set(lr.filter(x => x.from === c.arrival && x.to !== c.arrival).map(x => x.to))];
  const to = toCities.includes(c.to) ? c.to : c.arrival;
  const lq = quoteLocal(lr, { from: c.arrival, to, kg, cartons });
  const carrierId = c.carrier !== "auto" && able.some(x => x.id === c.carrier) ? c.carrier : fq[0]?.carrier.id;
  const localId = c.local !== "auto" && lq.some(x => x.row.id === c.local) ? c.local : null;
  const r = costConsignment({ mode: c.mode, arrival_city: c.arrival, fx_rate: rate, lines: [{ product_id: pr.id, product_name: pr.name, goods: pr.category, qty, unit_weight_kg: Number(c.weight) || 0, per_carton: Number(c.per_carton) || 1, unit_price_fc: Number(c.price) || 0, carrier_id: carrierId, rate_override: null, deliver_to: to, local_rate_id: localId }], charges: [{ label: "Other (Rp)", amount: Number(c.otherIdr) || 0, currency: "IDR" }, { label: "Other (PKR)", amount: Number(c.otherPkr) || 0, currency: "PKR" }] }, { freightRates: fr, localRates: lr });
  const l = r.lines[0]; const u = l.unit; const leg = r.legs[0];
  const sellAt = u.landedPkr * (1 + (Number(c.markup) || 0) / 100);
  const margin = pr.trade_price ? (pr.trade_price - u.landedPkr) / pr.trade_price * 100 : 0;
  const parts = [["Goods (vendor price)", u.purchasePkr, G.dark], [`Freight · ${carriers.find(x => x.id === carrierId)?.name || "no company"}`, u.freightPkr, G.purple], ["Other charges", u.otherPkr, G.muted], [`Local delivery · ${c.arrival} → ${to}`, u.localPkr, G.blue]];
  const cats = [...new Set(products.map(x => x.category))];
  const print = () => openPrintable(`Landed cost estimate — ${pr.name}`, `<p>${qty.toLocaleString()} units · ${Math.round(kg)} kg · ${cartons} cartons · ${esc(c.mode)} to ${esc(c.arrival)}, delivered to ${esc(to)} · Rp 1,000 = PKR ${perK(rate)}</p><table><tr><th>Per unit</th><th class="r">PKR</th><th class="r">Rp</th><th class="r">Share</th></tr>${parts.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${fmt(v)}</td><td class="r">${fmtIdr(toIdr(v, rate))}</td><td class="r">${u.landedPkr ? (v / u.landedPkr * 100).toFixed(1) : 0}%</td></tr>`).join("")}<tr><td><b>Landed cost per unit</b></td><td class="r"><b>${fmt(u.landedPkr)}</b></td><td class="r"><b>${fmtIdr(u.landedIdr)}</b></td><td></td></tr><tr><td>Total for ${qty.toLocaleString()} units</td><td class="r">${fmt(r.totals.landedPkr)}</td><td class="r">${fmtIdr(r.totals.landedIdr)}</td><td></td></tr><tr><td>Selling price at ${Number(c.markup) || 0}% mark-up</td><td class="r">${fmt(sellAt)}</td><td class="r">${fmtIdr(toIdr(sellAt, rate))}</td><td></td></tr></table><p class="muted">Freight: ${esc(carriers.find(x => x.id === carrierId)?.name || "—")} at ${fmtIdr(l.freightRateIdr)} per kg (${l.freightRow ? slabLabel(l.freightRow) : "no rate"}). Local delivery: ${esc(leg?.row ? `${leg.row.transporter}, ${localWorkings(leg.row, leg)}` : "none")}.</p>`);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, alignItems: "start" }}>
      <Card title="Inputs" color={G.blue}><div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
        <Sel label="Product" value={pr.id} onChange={e => { const n = products.find(x => x.id === e.target.value); set(seed(n)); }}>{cats.map(g => <optgroup key={g} label={g}>{products.filter(x => x.category === g).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</Sel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Inp label="Quantity" type="number" value={c.qty} onChange={e => set({ qty: e.target.value })} />
          <Inp label="Vendor price / unit (Rp)" type="number" value={c.price} onChange={e => set({ price: e.target.value })} />
          <Inp label="Weight / unit (kg)" type="number" step="0.01" value={c.weight} onChange={e => set({ weight: e.target.value })} />
          <Inp label="Units per carton" type="number" value={c.per_carton} onChange={e => set({ per_carton: e.target.value })} />
          <Inp label="Rate (PKR / Rp 1,000)" type="number" step="0.01" value={c.rateK} onChange={e => set({ rateK: e.target.value })} />
          <Inp label="Mark-up %" type="number" value={c.markup} onChange={e => set({ markup: e.target.value })} />
        </div>
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>International freight (per kg)</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Sel label="Air or sea" value={c.mode} onChange={e => set({ mode: e.target.value, carrier: "auto" })}>{FREIGHT_MODES.map(m => <option key={m}>{m}</option>)}</Sel>
          <Sel label="Arrives at" value={c.arrival} onChange={e => set({ arrival: e.target.value, local: "auto" })}>{options("arrivalCities", c.arrival).map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="Freight company" value={able.some(x => x.id === c.carrier) ? c.carrier : "auto"} onChange={e => set({ carrier: e.target.value })}><option value="auto">Cheapest{fq[0] ? ` (${fq[0].carrier.name})` : ""}</option>{fq.map(x => <option key={x.carrier.id} value={x.carrier.id}>{x.carrier.name} · {fmtIdr(x.perKgIdr)}/kg</option>)}</Sel>
        </div>
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>Local delivery in Pakistan</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Sel label="Final city" value={to} onChange={e => set({ to: e.target.value, local: "auto" })}>{toCities.map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="Transporter" value={localId || "auto"} onChange={e => set({ local: e.target.value })}><option value="auto">{lq.length ? `Cheapest (${lq[0].row.transporter})` : "None needed"}</option>{lq.map(x => <option key={x.row.id} value={x.row.id}>{x.row.transporter} · {LOCAL_BASIS[x.row.basis].toLowerCase()} · {fmt(x.cost)}</option>)}</Sel>
        </div>
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>Other charges for the whole lot (optional)</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Inp label="Paid in Indonesia (Rp)" type="number" value={c.otherIdr} placeholder="Packing, export documents" onChange={e => set({ otherIdr: e.target.value })} />
          <Inp label="Paid in Pakistan (PKR)" type="number" value={c.otherPkr} placeholder="Customs, clearing" onChange={e => set({ otherPkr: e.target.value })} />
        </div>
      </div></Card>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Grid cols={2} mb={0}>
          {(() => { const [a, b] = dual(p, { pkr: u.landedPkr, rate }); return <Stat l="Landed cost per unit" v={a} sub={b} c={G.dark} />; })()}
          {(() => { const [a, b] = dual(p, { pkr: r.totals.landedPkr, rate }); return <Stat l={`Total for ${qty.toLocaleString()} units`} v={a} sub={b} c={G.amber} />; })()}
          {(() => { const [a, b] = dual(p, { pkr: sellAt, rate }); return <Stat l={`Selling price at ${Number(c.markup) || 0}% mark-up`} v={a} sub={b} c={G.mid} />; })()}
          <Stat l="Margin at current selling price" v={`${margin.toFixed(1)}%`} sub={`sells at ${fmt(pr.trade_price)}`} c={marginColor(margin)[0]} />
        </Grid>
        <Card title="Cost build-up per unit"><div style={{ padding: 14 }}>
          {parts.map(([k, v, col]) => { const s = u.landedPkr ? v / u.landedPkr : 0; return <div key={k} style={{ marginBottom: 9 }}><div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3, gap: 10 }}><span>{k}</span><b style={{ whiteSpace: "nowrap" }}>{fmt(v)} <span style={{ color: G.muted, fontWeight: 500 }}>· {fmtIdr(toIdr(v, rate))} ({(s * 100).toFixed(1)}%)</span></b></div><div style={{ height: 7, background: G.pale, borderRadius: 4 }}><div style={{ height: "100%", width: `${Math.min(100, s * 100)}%`, background: col, borderRadius: 4 }} /></div></div>; })}
          <div style={{ fontSize: 10, color: l.noRate ? G.red : G.muted, lineHeight: 1.6, marginTop: 8 }}>Freight: {Math.round(kg).toLocaleString()} kg{l.chargeableKg > kg + 0.01 ? ` (charged as ${Math.round(l.chargeableKg)} kg minimum)` : ""} × {fmtIdr(l.freightRateIdr)} per kg{l.freightRow ? `, slab ${slabLabel(l.freightRow)}${l.freightRow.usedGeneral ? ", general rate" : ""}` : " — no rate on file for this company"}.<br />Local delivery: {leg?.row ? `${leg.row.transporter}, ${localWorkings(leg.row, leg)} = ${fmt(leg.cost)}` : to === c.arrival ? "stays in the arrival city, no onward cost" : "no rate on file for this route"}.</div>
        </div></Card>
        <Card title="Compare your options for this load" color={G.purple}><div style={{ padding: "10px 14px" }}>
          <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginBottom: 4 }}>Freight companies · {c.mode} to {c.arrival}</div>
          {fq.length ? fq.map((x, i) => <Row key={x.carrier.id} k={`${x.carrier.name} · ${fmtIdr(x.perKgIdr)}/kg · ${x.row.transit_days} days${x.carrier.id === carrierId ? " ✓" : ""}`} v={<span style={{ color: i === 0 ? G.mid : G.ink }}>{fmt(x.costPkr)}</span>} />) : <Empty>No company offers {c.mode.toLowerCase()} to {c.arrival}.</Empty>}
          <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", margin: "10px 0 4px" }}>Local transporters · {c.arrival} → {to}</div>
          {lq.length ? lq.map((x, i) => <Row key={x.row.id} k={`${x.row.transporter} · ${LOCAL_BASIS[x.row.basis].toLowerCase()}${(localId ? x.row.id === localId : i === 0) ? " ✓" : ""}`} v={<span style={{ color: i === 0 ? G.mid : G.ink }}>{fmt(x.cost)}</span>} />) : <div style={{ fontSize: 11, color: G.muted }}>No onward delivery needed.</div>}
        </div></Card>
        <Btn v="secondary" onClick={print}>🖨 Print estimate</Btn>
      </div>
    </div>
  );
};
