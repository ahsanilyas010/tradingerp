// Exporter edition: landed cost per unit for every product (goods + freight + other charges +
// local delivery in the destination country) and a what-if calculator.
import { useState, useMemo } from "react";
import { G, Inp, Sel, Btn, TblWrap } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill, useTable } from "../shared.jsx";
import { fmt, fmtCur, roundMoney } from "../../lib/config.js";
import { isZero } from "../../lib/currency.js";
import { openPrintable } from "../../lib/invoiceDoc.js";
import { productLandedCosts, costConsignment, quoteFreight, quoteLocal, latestPrices, toFc, convert, suggestPrice, FREIGHT_MODES, LOCAL_BASIS } from "../../lib/exportCalc.js";
import { usePrimary, dual, Money, FxStrip, Chips, Row, Empty, Loading, ModePill, slabLabel, localWorkings, esc } from "./common.jsx";
import { useFx, useRateField, CurrencySel } from "../money.jsx";
import { listOf, options, startWith, country } from "../../lib/settings.js";

const marginColor = m => (m < 0 ? [G.red, G.pink] : m < 15 ? [G.amber, "#FFF4E5"] : [G.mid, G.pale]);
const MarginPill = ({ m }) => { const [c, b] = marginColor(m); return <Pill text={`${m.toFixed(1)}%`} color={c} bg={b} />; };

export const LandedCostPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary();
  const [products, , loadingP] = useTable("products", [ctx.dataVersion]); const [cons] = useTable("consignments", [ctx.dataVersion]); const [carriers] = useTable("freight_carriers", [ctx.dataVersion]);
  const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]); const [pItems] = useTable("purchase_items", [ctx.dataVersion]);
  const [tab, setTab] = useState("products"); const [city, setCity] = useState("All"); const [basis, setBasis] = useState("today"); const [estMode, setEstMode] = useState("Sea");
  const [goods, setGoods] = useState("All"); const [q, setQ] = useState(""); const [pre, setPre] = useState(null);
  const [estCity, setEstCity] = useState("");
  const prices = useMemo(() => latestPrices(pItems, ctx.purchases), [pItems, ctx.purchases]), arrival = estCity || startWith("arrivalCities", estMode === "Sea" ? "Karachi" : "Lahore");
  const rows = useMemo(() => productLandedCosts({ products, consignments: cons, freightRates: fr, localRates: lr, carriers, prices, rateOf: fx.rateOf, currency: fx.currency, basis, city, est: { mode: estMode, arrival, kg: estMode === "Sea" ? 500 : 100 } }), [products, cons, fr, lr, carriers, prices, fx, basis, city, estMode, arrival]);
  if (!fx.ready || (loadingP && !products.length)) return <Loading />;
  if (!products.length) return <Card title="Landed cost"><Empty>No products yet. Add them under Products to see what each one costs delivered.</Empty></Card>;
  const name = id => carriers.find(x => x.id === id)?.name || "—";
  const fil = rows.filter(r => (goods === "All" || r.product.category === goods) && (!q || r.product.name.toLowerCase().includes(q.toLowerCase())));
  const avg = fil.length ? fil.reduce((s, r) => s + r.marginPct, 0) / fil.length : 0;
  const low = [...fil].sort((a, b) => a.marginPct - b.marginPct)[0];
  const share = f => { const t = fil.reduce((s, r) => s + r.landedBase, 0); return t ? fil.reduce((s, r) => s + f(r), 0) / t * 100 : 0; };
  const basedOn = r => (r.source === "consignment" ? `${r.consignment.id} · ${r.mode} → ${r.arrival}${r.to !== r.arrival ? ` → ${r.to}` : ""}` : `Estimate · ${r.mode} → ${r.arrival}${r.to !== r.arrival ? ` → ${r.to}` : ""}`);
  const print = () => openPrintable(`Landed cost per unit${city === "All" ? "" : ` — delivered to ${city}`}`, `<p class="muted">Rate: ${basis === "today" ? `today, ${esc(fx.text())}` : "the rate on each consignment's booking date"}. Landed cost = goods + freight + other charges + local delivery in ${esc(country("homeCountry"))}.</p><table><tr><th>Product</th><th>Based on</th><th class="r">Goods</th><th class="r">Freight</th><th class="r">Other</th><th class="r">Local delivery</th><th class="r">Landed (${fx.base})</th><th class="r">Landed (foreign)</th><th class="r">Selling price</th><th class="r">Margin</th></tr>${fil.map(r => `<tr><td>${esc(r.product.name)}</td><td>${esc(basedOn(r))}</td><td class="r">${fmt(r.purchaseBase)}</td><td class="r">${fmt(r.freightBase)}</td><td class="r">${fmt(r.otherBase)}</td><td class="r">${fmt(r.localBase)}</td><td class="r"><b>${fmt(r.landedBase)}</b></td><td class="r">${fmtCur(r.landedFc, r.currency)}</td><td class="r">${fmt(r.sell)}</td><td class="r">${r.marginPct.toFixed(1)}%</td></tr>`).join("")}</table>`);
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note={`Landed cost = goods + freight + other charges + local delivery in ${country("homeCountry")}.`} />
      <Toolbar><Chips options={[["products", "Every product"], ["calc", "What-if calculator"]]} value={tab} onChange={setTab} /></Toolbar>
      {tab === "products" && <>
        <Toolbar>
          <Search value={q} onChange={setQ} placeholder="Search product…" />
          <Sel value={goods} onChange={e => setGoods(e.target.value)} style={{ width: 200 }}><option value="All">All goods types</option>{listOf("goodsTypes").map(g => <option key={g}>{g}</option>)}</Sel>
          <Sel value={city} onChange={e => setCity(e.target.value)} style={{ width: 190 }}><option value="All">Delivered to: latest</option>{listOf("deliveryCities").map(c => <option key={c} value={c}>Delivered to: {c}</option>)}</Sel>
          <Sel value={basis} onChange={e => setBasis(e.target.value)} style={{ width: 170 }}><option value="today">At today's rate</option><option value="booked">At booking-date rate</option></Sel>
          <Sel value={estMode} onChange={e => setEstMode(e.target.value)} style={{ width: 170 }}>{FREIGHT_MODES.map(m => <option key={m} value={m}>Estimates by {m.toLowerCase()}</option>)}</Sel>
          <Sel aria-label="Estimates arrive at" value={arrival} onChange={e => setEstCity(e.target.value)} style={{ width: 170 }}>{options("arrivalCities", arrival).map(c => <option key={c} value={c}>Estimates via {c}</option>)}</Sel>
          <Btn sm v="secondary" onClick={print}>🖨 Print</Btn>
          <Btn sm v="secondary" onClick={() => ctx.exportCsv("landed_cost.csv", fil.map(r => ({ product: r.product.name, goods: r.product.category, based_on: basedOn(r), buy: roundMoney(r.purchaseBase), freight: roundMoney(r.freightBase), other: roundMoney(r.otherBase), local: roundMoney(r.localBase), landed: roundMoney(r.landedBase), currency: r.currency, landed_fc: roundMoney(r.landedFc, r.currency), sell: r.sell, margin: r.marginPct.toFixed(1) })), [["product", "Product"], ["goods", "Goods type"], ["based_on", "Based on"], ["buy", `Goods ${fx.base}`], ["freight", `Freight ${fx.base}`], ["other", `Other ${fx.base}`], ["local", `Local delivery ${fx.base}`], ["landed", `Landed ${fx.base}`], ["currency", "Currency"], ["landed_fc", "Landed in that currency"], ["sell", `Selling price ${fx.base}`], ["margin", "Margin %"]])}>⬇ Export</Btn>
        </Toolbar>
        <Grid cols={4}>
          <Stat l="Products costed" v={fil.length} sub={`${fil.filter(r => r.source === "consignment").length} from consignments · ${fil.filter(r => r.source === "estimate").length} estimated`} />
          <Stat l="Average margin on landed cost" v={`${avg.toFixed(1)}%`} c={marginColor(avg)[0]} sub={(n => `${n} product${n === 1 ? "" : "s"} selling below landed cost`)(fil.filter(r => r.marginPct < 0).length)} />
          <Stat l="Freight share of landed cost" v={`${share(r => r.freightBase).toFixed(1)}%`} sub={`local delivery ${share(r => r.localBase).toFixed(1)}% · other ${share(r => r.otherBase).toFixed(1)}%`} c={G.amber} />
          <Stat l="Thinnest margin" v={low ? `${low.marginPct.toFixed(1)}%` : "—"} sub={low?.product.name} c={G.red} />
        </Grid>
        <Card title={`Landed cost per unit${city === "All" ? "" : ` — delivered to ${city}`}`}>
          <TblWrap compact heads={["Product", "Based on", "Goods", "Freight", "Other", "Local delivery", "Landed cost / unit", "Selling price", "Margin", ""]} rows={fil.map(r => [
            <div><b style={{ fontSize: 11 }}>{r.product.name}</b><div style={{ fontSize: 9, color: G.muted }}>{r.product.category} · {r.product.weight_kg} kg</div></div>,
            <div style={{ whiteSpace: "nowrap" }}>{r.source === "consignment" ? <b style={{ fontSize: 11, color: G.dark }}>{r.consignment.id}</b> : <Pill text="Estimate" color={G.amber} bg="#FFF4E5" />}<div style={{ fontSize: 9, color: G.muted, marginTop: 2 }}>{r.mode} → {r.arrival}{r.to !== r.arrival ? ` → ${r.to}` : ""} · {name(r.carrier_id)}</div></div>,
            <Money base={r.purchaseBase} doc={r} />,
            <Money base={r.freightBase} doc={r} />,
            <Money base={r.otherBase} doc={r} bold={false} />,
            !isZero(r.localBase, fx.base) ? <Money base={r.localBase} doc={r} bold={false} /> : <span style={{ color: G.muted }}>—</span>,
            <Money base={r.landedBase} doc={r} size={12} color={G.dark} />,
            <b style={{ fontSize: 11 }}>{fmt(r.sell)}</b>,
            <MarginPill m={r.marginPct} />,
            <Btn sm v="ghost" onClick={() => { setPre({ product_id: r.product.id, mode: r.mode, arrival: r.arrival, to: r.to }); setTab("calc"); }}>What-if</Btn>,
          ])} />
          <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted }}>Each product uses the latest consignment that carried it{city === "All" ? "" : ` to ${city}`}. Products with no such consignment are estimated from their latest invoice price, the cheapest company for a {estMode === "Sea" ? "500 kg sea" : "100 kg air"} load and the cheapest local route.</div>
        </Card>
      </>}
      {tab === "calc" && <Calculator key={pre ? `${pre.product_id}-${pre.to}` : "blank"} ctx={ctx} fx={fx} products={products} carriers={carriers} fr={fr} lr={lr} prices={prices} pre={pre} />}
    </div>
  );
};

const Calculator = ({ ctx, fx, products, carriers, fr, lr, prices, pre }) => {
  const [p] = usePrimary();
  const first = products.find(x => x.id === pre?.product_id) || products[0];
  const [currency, setCur] = useState(fx.currency), { rate, field: rateField } = useRateField(fx, currency);
  const rateOf = code => (code === currency ? rate : fx.rateOf(code));
  const priceIn = (pr, code) => { const last = prices[pr.id], from = last?.currency || fx.base, amount = last ? last.price : pr.cost_price; return from === code ? String(amount) : rateOf(from) && rateOf(code) ? String(suggestPrice(convert(amount, from, code, rateOf), code)) : ""; };
  const seed = pr => ({ product_id: pr.id, price: priceIn(pr, currency), weight: String(pr.weight_kg ?? 0.5), per_carton: String(pr.per_carton ?? 1) });
  const [c, setC] = useState({ ...seed(first), qty: "300", mode: pre?.mode || "Air", arrival: pre?.arrival || startWith("arrivalCities", "Lahore"), carrier: "auto", to: pre?.to || startWith("deliveryCities", "Islamabad"), local: "auto", otherFc: "", otherBase: "", markup: "25" });
  const set = patch => setC(s => ({ ...s, ...patch }));
  const pr = products.find(x => x.id === c.product_id) || first;
  const setCurrency = code => { set({ price: priceIn(pr, code) }); setCur(code); };
  const qty = Number(c.qty) || 0, kg = qty * (Number(c.weight) || 0), cartons = Math.ceil(qty / Math.max(1, Number(c.per_carton) || 1));
  const able = carriers.filter(x => x.modes.includes(c.mode));
  const fq = quoteFreight(fr, able, { mode: c.mode, city: c.arrival, goods: pr.category, kg }, rateOf);
  const toCities = [c.arrival, ...new Set(lr.filter(x => x.from === c.arrival && x.to !== c.arrival).map(x => x.to))];
  const to = toCities.includes(c.to) ? c.to : c.arrival;
  const lq = quoteLocal(lr, { from: c.arrival, to, kg, cartons }, rateOf);
  const carrierId = c.carrier !== "auto" && able.some(x => x.id === c.carrier) ? c.carrier : fq[0]?.carrier.id;
  const localId = c.local !== "auto" && lq.some(x => x.row.id === c.local) ? c.local : null;
  const r = costConsignment({ mode: c.mode, arrival_city: c.arrival, currency, fx_rate: rate, lines: [{ product_id: pr.id, product_name: pr.name, goods: pr.category, qty, unit_weight_kg: Number(c.weight) || 0, per_carton: Number(c.per_carton) || 1, unit_price_fc: Number(c.price) || 0, carrier_id: carrierId, rate_override: null, deliver_to: to, local_rate_id: localId }], charges: [{ label: "Other", amount: Number(c.otherFc) || 0, currency }, { label: "Other", amount: Number(c.otherBase) || 0, currency: fx.base }] }, { freightRates: fr, localRates: lr, rateOf });
  const l = r.lines[0]; const u = l.unit; const leg = r.legs[0];
  const sellAt = u.landedBase * (1 + (Number(c.markup) || 0) / 100);
  const margin = pr.trade_price ? (pr.trade_price - u.landedBase) / pr.trade_price * 100 : 0;
  const parts = [["Goods (vendor price)", u.purchaseBase, G.dark], [`Freight · ${carriers.find(x => x.id === carrierId)?.name || "no company"}`, u.freightBase, G.purple], ["Other charges", u.otherBase, G.muted], [`Local delivery · ${c.arrival} → ${to}`, u.localBase, G.blue]];
  const cats = [...new Set(products.map(x => x.category))];
  const print = () => openPrintable(`Landed cost estimate — ${pr.name}`, `<p>${qty.toLocaleString()} units · ${Math.round(kg)} kg · ${cartons} cartons · ${esc(c.mode)} to ${esc(c.arrival)}, delivered to ${esc(to)} · ${esc(fx.text(currency, rate))}</p><table><tr><th>Per unit</th><th class="r">${fx.base}</th><th class="r">${currency}</th><th class="r">Share</th></tr>${parts.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${fmt(v)}</td><td class="r">${fmtCur(toFc(v, rate), currency)}</td><td class="r">${u.landedBase ? (v / u.landedBase * 100).toFixed(1) : 0}%</td></tr>`).join("")}<tr><td><b>Landed cost per unit</b></td><td class="r"><b>${fmt(u.landedBase)}</b></td><td class="r"><b>${fmtCur(u.landedFc, currency)}</b></td><td></td></tr><tr><td>Total for ${qty.toLocaleString()} units</td><td class="r">${fmt(r.totals.landedBase)}</td><td class="r">${fmtCur(r.totals.landedFc, currency)}</td><td></td></tr><tr><td>Selling price at ${Number(c.markup) || 0}% mark-up</td><td class="r">${fmt(sellAt)}</td><td class="r">${fmtCur(toFc(sellAt, rate), currency)}</td><td></td></tr></table><p class="muted">Freight: ${esc(carriers.find(x => x.id === carrierId)?.name || "—")} at ${fmtCur(l.freightRateFc, currency)} per kg (${l.freightRow ? slabLabel(l.freightRow) : "no rate"}). Local delivery: ${esc(leg?.row ? `${leg.row.transporter}, ${localWorkings(leg.row, leg)}` : "none")}.</p>`);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, alignItems: "start" }}>
      <Card title="Inputs" color={G.blue}><div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
        <Sel label="Product" value={pr.id} onChange={e => { const n = products.find(x => x.id === e.target.value); set(seed(n)); }}>{cats.map(g => <optgroup key={g} label={g}>{products.filter(x => x.category === g).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</Sel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Inp label="Quantity" type="number" value={c.qty} onChange={e => set({ qty: e.target.value })} />
          <Inp label={`Vendor price / unit (${currency})`} type="number" value={c.price} onChange={e => set({ price: e.target.value })} />
          <Inp label="Weight / unit (kg)" type="number" step="0.01" value={c.weight} onChange={e => set({ weight: e.target.value })} />
          <Inp label="Units per carton" type="number" value={c.per_carton} onChange={e => set({ per_carton: e.target.value })} />
          <Inp label="Mark-up %" type="number" value={c.markup} onChange={e => set({ markup: e.target.value })} />
          <CurrencySel fx={fx} value={currency} onChange={setCurrency} />
        </div>
        {rateField}
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>International freight (per kg)</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
          <Sel label="Air or sea" value={c.mode} onChange={e => set({ mode: e.target.value, carrier: "auto" })}>{FREIGHT_MODES.map(m => <option key={m}>{m}</option>)}</Sel>
          <Sel label="Arrives at" value={c.arrival} onChange={e => set({ arrival: e.target.value, local: "auto" })}>{options("arrivalCities", c.arrival).map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="Freight company" value={able.some(x => x.id === c.carrier) ? c.carrier : "auto"} onChange={e => set({ carrier: e.target.value })}><option value="auto">Cheapest{fq[0] ? ` (${fq[0].carrier.name})` : ""}</option>{fq.map(x => <option key={x.carrier.id} value={x.carrier.id}>{x.carrier.name} · {fmtCur(x.perKgFc, x.currency)}/kg</option>)}</Sel>
        </div>
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>Local delivery in {country("homeCountry")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Sel label="Final city" value={to} onChange={e => set({ to: e.target.value, local: "auto" })}>{toCities.map(x => <option key={x}>{x}</option>)}</Sel>
          <Sel label="Transporter" value={localId || "auto"} onChange={e => set({ local: e.target.value })}><option value="auto">{lq.length ? `Cheapest (${lq[0].row.transporter})` : "None needed"}</option>{lq.map(x => <option key={x.row.id} value={x.row.id}>{x.row.transporter} · {LOCAL_BASIS[x.row.basis].toLowerCase()} · {fmt(x.cost)}</option>)}</Sel>
        </div>
        <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginTop: 4 }}>Other charges for the whole lot (optional)</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <Inp label={`Paid in ${country("sourceCountry")} (${currency})`} type="number" value={c.otherFc} placeholder="Packing, export documents" onChange={e => set({ otherFc: e.target.value })} />
          <Inp label={`Paid in ${country("homeCountry")} (${fx.base})`} type="number" value={c.otherBase} placeholder="Customs, clearing" onChange={e => set({ otherBase: e.target.value })} />
        </div>
      </div></Card>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <Grid cols={2} mb={0}>
          {(() => { const [a, b] = dual(p, { base: u.landedBase, doc: r }); return <Stat l="Landed cost per unit" v={a} sub={b} c={G.dark} />; })()}
          {(() => { const [a, b] = dual(p, { base: r.totals.landedBase, doc: r }); return <Stat l={`Total for ${qty.toLocaleString()} units`} v={a} sub={b} c={G.amber} />; })()}
          {(() => { const [a, b] = dual(p, { base: sellAt, doc: r }); return <Stat l={`Selling price at ${Number(c.markup) || 0}% mark-up`} v={a} sub={b} c={G.mid} />; })()}
          <Stat l="Margin at current selling price" v={`${margin.toFixed(1)}%`} sub={`sells at ${fmt(pr.trade_price)}`} c={marginColor(margin)[0]} />
        </Grid>
        <Card title="Cost build-up per unit"><div style={{ padding: 14 }}>
          {parts.map(([k, v, col]) => { const s = u.landedBase ? v / u.landedBase : 0; return <div key={k} style={{ marginBottom: 9 }}><div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3, gap: 10 }}><span>{k}</span><b style={{ whiteSpace: "nowrap" }}>{fmt(v)} <span style={{ color: G.muted, fontWeight: 500 }}>· {fmtCur(toFc(v, rate), currency)} ({(s * 100).toFixed(1)}%)</span></b></div><div style={{ height: 7, background: G.pale, borderRadius: 4 }}><div style={{ height: "100%", width: `${Math.min(100, s * 100)}%`, background: col, borderRadius: 4 }} /></div></div>; })}
          <div style={{ fontSize: 10, color: l.noRate ? G.red : G.muted, lineHeight: 1.6, marginTop: 8 }}>Freight: {Math.round(kg).toLocaleString()} kg{l.chargeableKg > kg + 0.01 ? ` (charged as ${Math.round(l.chargeableKg)} kg minimum)` : ""} × {fmtCur(l.freightRateFc, currency)} per kg{l.freightRow ? `, slab ${slabLabel(l.freightRow)}${l.freightRow.usedGeneral ? ", general rate" : ""}` : " — no rate on file for this company"}.<br />Local delivery: {leg?.row ? `${leg.row.transporter}, ${localWorkings(leg.row, leg)} = ${fmt(leg.cost)}` : to === c.arrival ? "stays in the arrival city, no onward cost" : "no rate on file for this route"}.</div>
        </div></Card>
        <Card title="Compare your options for this load" color={G.purple}><div style={{ padding: "10px 14px" }}>
          <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", marginBottom: 4 }}>Freight companies · {c.mode} to {c.arrival}</div>
          {fq.length ? fq.map((x, i) => <Row key={x.carrier.id} k={`${x.carrier.name} · ${fmtCur(x.perKgFc, x.currency)}/kg · ${x.row.transit_days} days${x.carrier.id === carrierId ? " ✓" : ""}`} v={<span style={{ color: i === 0 ? G.mid : G.ink }}>{fmt(x.costBase)}</span>} />) : <Empty>No company offers {c.mode.toLowerCase()} to {c.arrival}.</Empty>}
          <div style={{ fontSize: 10, fontWeight: 800, color: G.muted, textTransform: "uppercase", margin: "10px 0 4px" }}>Local transporters · {c.arrival} → {to}</div>
          {lq.length ? lq.map((x, i) => <Row key={x.row.id} k={`${x.row.transporter} · ${LOCAL_BASIS[x.row.basis].toLowerCase()}${(localId ? x.row.id === localId : i === 0) ? " ✓" : ""}`} v={<span style={{ color: i === 0 ? G.mid : G.ink }}>{fmt(x.cost)}</span>} />) : <div style={{ fontSize: 11, color: G.muted }}>No onward delivery needed.</div>}
        </div></Card>
        <Btn v="secondary" onClick={print}>🖨 Print estimate</Btn>
      </div>
    </div>
  );
};
