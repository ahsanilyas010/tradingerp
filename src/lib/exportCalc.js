// Pure calculation rules for the Exporter edition: buy abroad in any currency, ship, deliver. No React, no I/O,
// so the same functions drive the screens, the seed data and the checks.
//
// Money convention: "Base" is the currency the workspace keeps its books in, "Fc" the foreign currency of a document. A
// rate is always base per 1 unit of the foreign currency. `rateOf(code)` gives the rate of any currency, 0 when none is
// known yet, and 1 for the base currency itself.
import { CONFIG } from "./config.js";
import { roundMoney, halfUnit, isZero } from "./currency.js";

const num = v => Number(v) || 0;
export const round2 = n => Math.round(num(n) * 100) / 100;
const base = () => CONFIG.currency;
// Records saved before a currency could be chosen are in Rupiah.
export const OLD_CURRENCY = "IDR";
export const currencyOf = doc => doc?.currency || OLD_CURRENCY;

// ── Shared vocabulary ──
export const GOODS_TYPES = ["Garments & Textiles", "Cosmetics & Personal Care", "Food & Spices", "Handicrafts & Home"];
export const FREIGHT_MODES = ["Air", "Sea"];
export const ARRIVAL_CITIES = ["Lahore", "Karachi", "Islamabad"];
export const DELIVERY_CITIES = ["Lahore", "Islamabad", "Rawalpindi", "Karachi", "Faisalabad", "Peshawar", "Multan", "Sialkot", "Gujranwala"];
export const CONSIGNMENT_STAGES = ["Sourcing", "Packed", "With Cargo Co.", "In Transit", "Arrived", "Local Delivery", "Delivered"];
export const LOCAL_BASIS = { kg: "Per kg", carton: "Per carton", trip: "Flat per trip" };

// ── Currency ──
export const toBase = (fc, rate) => num(fc) * num(rate);
export const toFc = (amount, rate) => (num(rate) ? num(amount) / num(rate) : 0);
// An amount in one currency, in another.
export const convert = (amount, from, to, rateOf) => (from === to ? num(amount) : toFc(toBase(amount, rateOf(from)), rateOf(to)));
// A suggested price: near enough to be typed over, without a tail of digits.
export const suggestPrice = (amount, code) => roundMoney(Number(num(amount).toPrecision(4)), code);

// One currency's history, oldest first, one rate a day (the last one set).
export function historyOf(history, code) {
  const byDay = new Map((history || []).filter(h => currencyOf({ currency: h.code }) === code).map(h => [h.date, h]));
  return [...byDay.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
export const historyId = (code, date) => `${code}|${date}`;
// Rate in force on a date: the latest history entry on or before it (history is oldest first).
export function rateOn(history, date, fallback = 0) {
  if (!history || !history.length) return fallback;
  const d = String(date || "").slice(0, 10);
  let hit = null;
  for (const h of history) { if (h.date <= d) hit = h; else break; }
  return (hit || history[0]).rate;
}

// ── Vendor invoices, advances and settlements ──
// What is owed is owed in the invoice's own currency. A purchase typed as one amount on the core Purchases screen has no
// foreign amount, so it is owed in the base currency.
export function invoiceFc(p) {
  if (p.total_fc != null && num(p.fx_rate)) return { currency: currencyOf(p), fc: num(p.total_fc), rate: num(p.fx_rate) };
  return { currency: base(), fc: num(p.total), rate: 1 };
}
export function paymentFc(pay) {
  if (pay.amount_fc != null && num(pay.fx_rate)) return { currency: currencyOf(pay), fc: num(pay.amount_fc), rate: num(pay.fx_rate) };
  return { currency: base(), fc: num(pay.amount), rate: 1 };
}

// Base value at which a payment against an invoice is booked: the invoice's own rate, and the last payment takes the
// exact remainder so the invoice nets to zero in the books.
export function bookPayment(inv, amountFc, paidFcBefore = 0, paidBaseBefore = 0) {
  const fc = num(amountFc);
  if (fc + num(paidFcBefore) >= num(inv.total_fc) - halfUnit(currencyOf(inv))) return Math.max(0, roundMoney(num(inv.total) - num(paidBaseBefore), base()));
  return roundMoney(fc * num(inv.fx_rate), base());
}

// Adds amounts up per currency: [{ currency, fc }], the largest group first and without empty ones.
export function byCurrency(rows, amount = r => r.fc) {
  const by = {};
  rows.forEach(r => { by[r.currency] = (by[r.currency] || 0) + amount(r); });
  return Object.entries(by).map(([currency, fc]) => ({ currency, fc })).filter(x => !isZero(x.fc, x.currency)).sort((a, b) => b.fc - a.fc);
}
export const sumBase = (parts, rateOf) => parts.reduce((s, x) => s + toBase(x.fc, rateOf(x.currency)), 0);

// Per-vendor position. `purchases` / `payments` are the core rows (snake or camel keys).
export function vendorLedger({ vendors, purchases, payments }) {
  const vid = r => r.vendorId || r.vendor_id;
  const made = payments.filter(p => p.type === "Made");
  return vendors.map(v => {
    const pays = made.filter(p => (p.partyId || p.party_id) === v.id).map(p => ({ ...p, refId: p.refId || p.ref_id || null, ...paymentFc(p) }));
    const invoices = purchases.filter(p => vid(p) === v.id).map(p => {
      const { currency, fc, rate } = invoiceFc(p);
      // `settles` is what a payment takes off the invoice, in the invoice's currency. A payment in another currency takes
      // off what it was booked at. FX result: base booked at the invoice rate minus base actually spent.
      const linked = pays.filter(x => x.refId === p.id).map(x => {
        const same = x.currency === currency, settles = same ? x.fc : num(x.amount) / rate;
        return { ...x, settles, fxDiff: same ? x.fc * (rate - x.rate) : num(x.amount) - x.fc * x.rate };
      });
      const sum = f => linked.reduce((s, x) => s + f(x), 0);
      const paidFc = sum(x => x.settles), balanceFc = Math.max(0, fc - paidFc);
      return { ...p, currency, fc, rate, paidFc, advanceFc: sum(x => (x.kind === "Advance" ? x.settles : 0)), paidBase: sum(x => num(x.amount)), balanceFc: balanceFc < 2 * halfUnit(currency) - 1e-9 ? 0 : balanceFc, fxDiff: sum(x => x.fxDiff), payments: linked };
    });
    return {
      vendor: v, invoices, payments: pays, openAdvances: pays.filter(p => !p.refId),
      invoiced: byCurrency(invoices), paid: byCurrency(pays), payable: byCurrency(invoices, i => i.balanceFc), openAdvance: byCurrency(pays.filter(p => !p.refId)),
      net: byCurrency([...invoices.map(i => ({ currency: i.currency, fc: i.balanceFc })), ...pays.filter(p => !p.refId).map(p => ({ currency: p.currency, fc: -p.fc }))]),
      fxDiff: invoices.reduce((s, i) => s + i.fxDiff, 0),
    };
  });
}

// Invoice lines ordered newest invoice first, and the latest price paid per product, in the currency it was paid in.
export function newestFirst(items, purchases) {
  const when = Object.fromEntries((purchases || []).map(p => [p.id, String(p.date || "")]));
  return (items || []).slice().sort((a, b) => (when[b.purchase_id] || "").localeCompare(when[a.purchase_id] || ""));
}
export function latestPrices(items, purchases) {
  const out = {};
  const by = new Map((purchases || []).map(p => [p.id, p]));
  newestFirst(items, purchases).forEach(it => { if (it.rate_fc != null && out[it.product_id] == null) out[it.product_id] = { price: num(it.rate_fc), purchase_id: it.purchase_id, currency: currencyOf(by.get(it.purchase_id)) }; });
  return out;
}

// ── Freight (international, per kg) ──
// Rate rows: { carrier_id, mode, city, goods, min_kg, max_kg, rate, currency, transit_days }.
// Lookup is company + mode + arrival city + goods type (falling back to "General"), then the
// weight slab. A load lighter than the smallest slab is charged at that slab's minimum weight.
export function pickFreightRate(rates, { carrier_id, mode, city, goods, kg }) {
  const pool = (rates || []).filter(r => r.carrier_id === carrier_id && r.mode === mode && r.city === city);
  if (!pool.length) return null;
  const own = pool.filter(r => r.goods === goods);
  const set = (own.length ? own : pool.filter(r => r.goods === "General")).slice().sort((a, b) => a.min_kg - b.min_kg);
  if (!set.length) return null;
  const w = num(kg);
  const row = set.find(r => w >= r.min_kg && (r.max_kg == null || w < r.max_kg)) || (w < set[0].min_kg ? set[0] : [...set].reverse().find(r => w >= r.min_kg));   // a gap between slabs uses the slab below it
  return { ...row, usedGeneral: !own.length && goods !== "General", floorKg: set[0].min_kg };
}

// Rank every company that can carry this load, by what it costs in the base currency. A rate in a currency without an
// exchange rate cannot be compared, so it is left out.
export function quoteFreight(rates, carriers, { mode, city, goods, kg }, rateOf) {
  return (carriers || []).map(c => {
    const row = pickFreightRate(rates, { carrier_id: c.id, mode, city, goods, kg });
    if (!row || !rateOf(currencyOf(row))) return null;
    const chargeable = Math.max(num(kg), row.floorKg), costFc = chargeable * num(row.rate);
    return { carrier: c, row, chargeable, currency: currencyOf(row), perKgFc: num(row.rate), costFc, costBase: toBase(costFc, rateOf(currencyOf(row))) };
  }).filter(Boolean).sort((a, b) => a.costBase - b.costBase);
}

// ── Local delivery in the destination country ──
// Rate rows: { transporter, from, to, basis: "kg" | "carton" | "trip", rate, min_charge, capacity_kg, currency }. Without a
// currency they are in the base currency. localCost is in the row's own currency.
export const localCurrency = row => row?.currency || base();
export function localCost(row, { kg, cartons }) {
  if (!row) return 0;
  const w = num(kg), c = num(cartons);
  if (w <= 0 && c <= 0) return 0;
  if (row.basis === "kg") return Math.max(num(row.min_charge), w * num(row.rate));
  if (row.basis === "carton") return Math.max(num(row.min_charge), c * num(row.rate));
  const trips = Math.max(1, Math.ceil(w / (num(row.capacity_kg) || Infinity)));
  return num(row.rate) * trips;
}
export const localTrips = (row, kg) => (row && row.basis === "trip" ? Math.max(1, Math.ceil(num(kg) / (num(row.capacity_kg) || Infinity))) : 0);
export function quoteLocal(localRates, { from, to, kg, cartons }, rateOf) {
  return (localRates || []).filter(r => r.from === from && r.to === to && rateOf(localCurrency(r)))
    .map(row => ({ row, cost: toBase(localCost(row, { kg, cartons }), rateOf(localCurrency(row))), trips: localTrips(row, kg) }))
    .sort((a, b) => a.cost - b.cost);
}

// ── Consignment costing ──
// Lines in one consignment may go with different freight companies and to different cities.
// Freight slab = total kg handed to that company. Other charges are shared by purchase value.
// Local delivery is costed per route (arrival city → final city) and shared by weight, or by
// cartons when the transporter charges per carton.
// The goods and the freight of one consignment are shown in its own currency. It is costed at the rates it was booked at
// (`c.fx_rate`, and `c.fx_rates` for any other currency it uses), or at `rateOf` with `atToday`.
export function costConsignment(c, { freightRates, localRates, rateOf: today, atToday = false }) {
  const currency = currencyOf(c);
  const rateOf = code => (code === base() ? 1 : atToday ? today(code) : code === currency ? num(c.fx_rate) : num(c.fx_rates?.[code]) || today(code));
  const rate = rateOf(currency), missing = new Set();
  const inFc = (amount, code) => { if (!rateOf(code)) missing.add(code); return convert(amount, code, currency, rateOf); };
  const lines = (c.lines || []).map(l => {
    const qty = num(l.qty);
    const kg = qty * num(l.unit_weight_kg);
    const cartons = Math.ceil(qty / Math.max(1, num(l.per_carton) || 1));
    return { ...l, qty, kg, cartons, purchaseFc: qty * num(l.unit_price_fc) };
  });
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

  // Freight
  const groupKg = {};
  lines.forEach(l => { groupKg[l.carrier_id] = (groupKg[l.carrier_id] || 0) + l.kg; });
  lines.forEach(l => {
    const g = groupKg[l.carrier_id] || 0;
    const row = pickFreightRate(freightRates, { carrier_id: l.carrier_id, mode: c.mode, city: c.arrival_city, goods: l.goods, kg: g });
    const manual = l.rate_override != null && l.rate_override !== "";
    l.freightRow = row;
    l.freightRateFc = manual ? num(l.rate_override) : row ? inFc(row.rate, currencyOf(row)) : 0;
    l.freightManual = manual;
    l.noRate = !manual && !row;
    const floor = row ? row.floorKg : 0;
    l.chargeableKg = g > 0 ? l.kg * Math.max(1, floor / g) : 0;
    l.freightFc = l.chargeableKg * l.freightRateFc;
  });

  // Other charges, shared by purchase value
  const chargesBase = sum(c.charges || [], ch => { const code = currencyOf(ch); if (!rateOf(code)) missing.add(code); return toBase(ch.amount, rateOf(code)); });
  const totalPurchaseFc = sum(lines, l => l.purchaseFc);
  lines.forEach(l => { l.otherBase = totalPurchaseFc ? chargesBase * (l.purchaseFc / totalPurchaseFc) : 0; });

  // Local delivery, per route
  const routes = {};
  lines.forEach(l => {
    const to = l.deliver_to || c.arrival_city;
    const key = `${to}|${l.local_rate_id || "auto"}`;
    (routes[key] = routes[key] || { to, rateId: l.local_rate_id || null, lines: [] }).lines.push(l);
  });
  const legs = Object.values(routes).map(r => {
    const kg = sum(r.lines, l => l.kg), cartons = sum(r.lines, l => l.cartons);
    let row = r.rateId ? (localRates || []).find(x => x.id === r.rateId) : null;
    if (!row) row = quoteLocal(localRates, { from: c.arrival_city, to: r.to, kg, cartons }, rateOf)[0]?.row || null;
    if (row && !rateOf(localCurrency(row))) missing.add(localCurrency(row));
    const cost = row ? toBase(localCost(row, { kg, cartons }), rateOf(localCurrency(row))) : 0;
    r.lines.forEach(l => {
      const share = row && row.basis === "carton" ? (cartons ? l.cartons / cartons : 0) : (kg ? l.kg / kg : 0);
      l.localBase = cost * share; l.localRow = row; l.localTo = r.to;
    });
    return { from: c.arrival_city, to: r.to, row, kg, cartons, cost, trips: localTrips(row, kg), auto: !r.rateId, missing: !row && r.to !== c.arrival_city };
  });

  lines.forEach(l => {
    l.purchaseBase = toBase(l.purchaseFc, rate);
    l.freightBase = toBase(l.freightFc, rate);
    l.landedBase = l.purchaseBase + l.freightBase + l.otherBase + l.localBase;
    l.landedFc = toFc(l.landedBase, rate);
    const q = l.qty || 1;
    l.unit = { purchaseBase: l.purchaseBase / q, freightBase: l.freightBase / q, otherBase: l.otherBase / q, localBase: l.localBase / q, landedBase: l.landedBase / q, landedFc: l.landedFc / q };
  });

  const byCarrier = Object.keys(groupKg).map(id => {
    const ls = lines.filter(l => l.carrier_id === id);
    return { carrier_id: id, kg: groupKg[id], chargeableKg: sum(ls, l => l.chargeableKg), freightFc: sum(ls, l => l.freightFc) };
  });
  const totals = {
    kg: sum(lines, l => l.kg), cartons: sum(lines, l => l.cartons), qty: sum(lines, l => l.qty),
    purchaseFc: totalPurchaseFc, purchaseBase: sum(lines, l => l.purchaseBase),
    freightFc: sum(lines, l => l.freightFc), freightBase: sum(lines, l => l.freightBase),
    otherBase: chargesBase, localBase: sum(legs, g => g.cost),
  };
  totals.landedBase = totals.purchaseBase + totals.freightBase + totals.otherBase + totals.localBase;
  totals.landedFc = toFc(totals.landedBase, rate);
  totals.freightPerKgFc = totals.kg ? totals.freightFc / totals.kg : 0;
  return { currency, rate, rateOf, missing: [...missing], lines, legs, byCarrier, totals };
}

// ── Landed cost per unit for every product ──
// Uses the most recent consignment that carried the product (optionally only lines delivered to
// `city`). Products that never shipped get an estimate: latest invoice price, cheapest company for
// a reference load, cheapest local route.
export function productLandedCosts({ products, consignments, freightRates, localRates, carriers, prices, rateOf, currency, basis = "today", city = "All", est }) {
  const costed = (consignments || []).slice().sort((a, b) => String(b.booked_on).localeCompare(String(a.booked_on)))
    .map(c => ({ c, r: costConsignment(c, { freightRates, localRates, rateOf, atToday: basis === "today" }) }));
  return (products || []).map(p => {
    const sell = num(p.trade_price);
    for (const { c, r } of costed) {
      const l = r.lines.find(x => x.product_id === p.id && (city === "All" || x.localTo === city));
      if (l) return finish({ product: p, source: "consignment", consignment: c, currency: r.currency, rate: r.rate, mode: c.mode, arrival: c.arrival_city, to: l.localTo, carrier_id: l.carrier_id, qty: l.qty, kg: l.kg, ...l.unit }, sell);
    }
    // Estimate
    const last = prices?.[p.id], rate = rateOf(currency);
    const w = num(p.weight_kg), to = city === "All" ? est.arrival : city;
    const fq = quoteFreight(freightRates, carriers, { mode: est.mode, city: est.arrival, goods: p.category, kg: est.kg }, rateOf)[0];
    const cartons = Math.ceil(est.kg / Math.max(0.01, w) / Math.max(1, num(p.per_carton) || 1));
    const lq = to === est.arrival ? null : quoteLocal(localRates, { from: est.arrival, to, kg: est.kg, cartons }, rateOf)[0];
    const purchaseBase = last && rateOf(last.currency) ? toBase(last.price, rateOf(last.currency)) : num(p.cost_price), freightBase = fq ? toBase(fq.perKgFc * w, rateOf(fq.currency)) : 0, localBase = lq ? lq.cost / est.kg * w : 0;
    const landedBase = purchaseBase + freightBase + localBase;
    return finish({ product: p, source: "estimate", consignment: null, currency, rate, mode: est.mode, arrival: est.arrival, to, carrier_id: fq?.carrier.id || null, qty: 0, kg: 0, purchaseBase, freightBase, otherBase: 0, localBase, landedBase, landedFc: toFc(landedBase, rate) }, sell);
  });
}
function finish(row, sell) {
  return { ...row, sell, marginBase: sell - row.landedBase, marginPct: sell ? (sell - row.landedBase) / sell * 100 : 0 };
}

/** A price typed in one currency, in another. 0 when a rate is missing, so that rupees are never read as dollars. */
export const movePrice = (amount, from, to, rateOf) => (from === to ? num(amount) : rateOf(from) > 0 && rateOf(to) > 0 ? suggestPrice(num(amount) * rateOf(from) / rateOf(to), to) : 0);
/**
 * A line of a form after its currency changed. It remembers the price as it was entered (`typed`), so going back to that
 * currency gives the same price again, not one that was rounded on the way. A price changed by hand counts as entered.
 */
export function moveLine(line, from, to, rateOf) {
  const { amount, currency } = line.typed && num(line.rate) === line.typed.shown ? line.typed : { amount: num(line.rate), currency: from }, shown = movePrice(amount, currency, to, rateOf);
  return { ...line, rate: shown, typed: { amount, currency, shown } };
}
/** The rate to invoice a quotation or order at: today's, if the client entered one since the document, or else its own. */
export const rateSince = (history, doc) => { const last = (history || []).at(-1); return last && last.date > doc.date ? last.rate : num(doc.fx_rate); };
