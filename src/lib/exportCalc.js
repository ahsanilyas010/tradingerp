// Pure calculation rules for the Exporter edition (Indonesia → Pakistan). No React, no I/O,
// so the same functions drive the screens, the seed data and the checks.
//
// Money convention: `rate` is always PKR per 1 IDR (a small number, about 0.017).
// Show it to people as "Rp 1,000 = PKR x" or "PKR 1 = Rp y", never with toFixed(2).

const num = v => Number(v) || 0;
export const round2 = n => Math.round(num(n) * 100) / 100;

// ── Shared vocabulary ──
export const GOODS_TYPES = ["Garments & Textiles", "Cosmetics & Personal Care", "Food & Spices", "Handicrafts & Home"];
export const FREIGHT_MODES = ["Air", "Sea"];
export const ARRIVAL_CITIES = ["Lahore", "Karachi", "Islamabad"];
export const PK_CITIES = ["Lahore", "Islamabad", "Rawalpindi", "Karachi", "Faisalabad", "Peshawar", "Multan", "Sialkot", "Gujranwala"];
export const CONSIGNMENT_STAGES = ["Sourcing", "Packed", "With Cargo Co.", "In Transit", "Arrived", "Local Delivery", "Delivered"];
export const LOCAL_BASIS = { kg: "Per kg", carton: "Per carton", trip: "Flat per trip" };

// ── Currency ──
export const fmtIdr = n => `Rp ${Math.round(num(n)).toLocaleString("en-PK")}`;
export const per1000 = rate => num(rate) * 1000;
export const idrPerPkr = rate => (num(rate) ? 1 / num(rate) : 0);
export const toPkr = (idr, rate) => num(idr) * num(rate);
export const toIdr = (pkr, rate) => (num(rate) ? num(pkr) / num(rate) : 0);
export const fmtRate = rate => `Rp 1,000 = PKR ${per1000(rate).toFixed(2)}`;
export const fmtRateInv = rate => `PKR 1 = Rp ${idrPerPkr(rate).toFixed(2)}`;

// Rate in force on a date: the latest history entry on or before it (history is oldest first).
export function rateOn(history, date, fallback = 0) {
  if (!history || !history.length) return fallback;
  const d = String(date || "").slice(0, 10);
  let hit = null;
  for (const h of history) { if (h.date <= d) hit = h; else break; }
  return (hit || history[0]).rate;
}

// ── Vendor invoices, advances and settlements ──
// Rupiah is the truth for what is owed. Rows created from the core screens carry no Rupiah
// fields, so their Rupiah value is derived from the PKR amount at that day's rate.
export function invoiceFc(p, history, fallback) {
  if (p.total_fc != null) return { fc: num(p.total_fc), rate: num(p.fx_rate) || rateOn(history, p.date, fallback), derived: false };
  const rate = rateOn(history, p.date, fallback);
  return { fc: toIdr(p.total, rate), rate, derived: true };
}
export function paymentFc(pay, history, fallback) {
  if (pay.amount_fc != null) return { fc: num(pay.amount_fc), rate: num(pay.fx_rate) || rateOn(history, pay.date, fallback), derived: false };
  const rate = rateOn(history, pay.date, fallback);
  return { fc: toIdr(pay.amount, rate), rate, derived: true };
}

// PKR value at which a payment against an invoice is booked: the invoice's own rate, and the
// last payment takes the exact remainder so the invoice nets to zero in the PKR books.
export function bookPaymentPkr(inv, amountFc, paidFcBefore = 0, paidPkrBefore = 0) {
  const fc = num(amountFc);
  if (fc + num(paidFcBefore) >= num(inv.total_fc) - 0.5) return Math.max(0, num(inv.total) - num(paidPkrBefore));
  return Math.round(fc * num(inv.fx_rate));
}

// Per-vendor position. `purchases` / `payments` are the core rows (snake or camel keys).
export function vendorLedger({ vendors, purchases, payments, history, today }) {
  const vid = r => r.vendorId || r.vendor_id;
  const made = payments.filter(p => p.type === "Made");
  return vendors.map(v => {
    const pays = made.filter(p => (p.partyId || p.party_id) === v.id).map(p => ({ ...p, refId: p.refId || p.ref_id || null, ...paymentFc(p, history, today) }));
    const invoices = purchases.filter(p => vid(p) === v.id).map(p => {
      const { fc, rate, derived } = invoiceFc(p, history, today);
      const linked = pays.filter(x => x.refId === p.id);
      const paidFc = linked.reduce((s, x) => s + x.fc, 0);
      const advanceFc = linked.filter(x => x.kind === "Advance").reduce((s, x) => s + x.fc, 0);
      const paidPkr = linked.reduce((s, x) => s + num(x.amount), 0);
      // FX result on what has been paid: PKR booked at the invoice rate minus PKR actually spent.
      const fxDiff = linked.reduce((s, x) => s + x.fc * (rate - x.rate), 0);
      const balanceFc = Math.max(0, fc - paidFc);
      return { ...p, fc, rate, derived, paidFc, advanceFc, paidPkr, balanceFc: balanceFc < 1 ? 0 : balanceFc, fxDiff, payments: linked };
    });
    const open = pays.filter(p => !p.refId);
    const invoicedFc = invoices.reduce((s, i) => s + i.fc, 0);
    const payableFc = invoices.reduce((s, i) => s + i.balanceFc, 0);
    const openAdvanceFc = open.reduce((s, p) => s + p.fc, 0);
    return {
      vendor: v, invoices, payments: pays, openAdvances: open,
      invoicedFc, paidFc: pays.reduce((s, p) => s + p.fc, 0), payableFc, openAdvanceFc,
      netFc: payableFc - openAdvanceFc,
      fxDiff: invoices.reduce((s, i) => s + i.fxDiff, 0),
    };
  });
}

// Invoice lines ordered newest invoice first, and the latest Rupiah price paid per product.
export function newestFirst(items, purchases) {
  const when = Object.fromEntries((purchases || []).map(p => [p.id, String(p.date || "")]));
  return (items || []).slice().sort((a, b) => (when[b.purchase_id] || "").localeCompare(when[a.purchase_id] || ""));
}
export function latestPrices(items, purchases) {
  const out = {};
  newestFirst(items, purchases).forEach(it => { if (it.rate_fc != null && out[it.product_id] == null) out[it.product_id] = { price: num(it.rate_fc), purchase_id: it.purchase_id }; });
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
export const rateInIdr = (row, fx) => (row.currency === "PKR" ? toIdr(row.rate, fx) : num(row.rate));

// Rank every company that can carry this load.
export function quoteFreight(rates, carriers, { mode, city, goods, kg }, fx) {
  return (carriers || []).map(c => {
    const row = pickFreightRate(rates, { carrier_id: c.id, mode, city, goods, kg });
    if (!row) return null;
    const chargeable = Math.max(num(kg), row.floorKg);
    const perKgIdr = rateInIdr(row, fx);
    return { carrier: c, row, chargeable, perKgIdr, costIdr: chargeable * perKgIdr, costPkr: toPkr(chargeable * perKgIdr, fx) };
  }).filter(Boolean).sort((a, b) => a.costIdr - b.costIdr);
}

// ── Local delivery inside Pakistan (PKR) ──
// Rate rows: { transporter, from, to, basis: "kg" | "carton" | "trip", rate, min_charge, capacity_kg }.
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
export function quoteLocal(localRates, { from, to, kg, cartons }) {
  return (localRates || []).filter(r => r.from === from && r.to === to)
    .map(row => ({ row, cost: localCost(row, { kg, cartons }), trips: localTrips(row, kg) }))
    .sort((a, b) => a.cost - b.cost);
}

// ── Consignment costing ──
// Lines in one consignment may go with different freight companies and to different cities.
// Freight slab = total kg handed to that company. Other charges are shared by purchase value.
// Local delivery is costed per route (arrival city → final city) and shared by weight, or by
// cartons when the transporter charges per carton.
export function costConsignment(c, { freightRates, localRates, fx }) {
  const rate = num(fx) || num(c.fx_rate);
  const lines = (c.lines || []).map(l => {
    const qty = num(l.qty);
    const kg = qty * num(l.unit_weight_kg);
    const cartons = Math.ceil(qty / Math.max(1, num(l.per_carton) || 1));
    return { ...l, qty, kg, cartons, purchaseIdr: qty * num(l.unit_price_fc) };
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
    l.freightRateIdr = manual ? num(l.rate_override) : row ? rateInIdr(row, rate) : 0;
    l.freightManual = manual;
    l.noRate = !manual && !row;
    const floor = row ? row.floorKg : 0;
    l.chargeableKg = g > 0 ? l.kg * Math.max(1, floor / g) : 0;
    l.freightIdr = l.chargeableKg * l.freightRateIdr;
  });

  // Other charges, shared by purchase value
  const chargesPkr = sum(c.charges || [], ch => (ch.currency === "PKR" ? num(ch.amount) : toPkr(ch.amount, rate)));
  const totalPurchaseIdr = sum(lines, l => l.purchaseIdr);
  lines.forEach(l => { l.otherPkr = totalPurchaseIdr ? chargesPkr * (l.purchaseIdr / totalPurchaseIdr) : 0; });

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
    if (!row) row = quoteLocal(localRates, { from: c.arrival_city, to: r.to, kg, cartons })[0]?.row || null;
    const cost = localCost(row, { kg, cartons });
    r.lines.forEach(l => {
      const share = row && row.basis === "carton" ? (cartons ? l.cartons / cartons : 0) : (kg ? l.kg / kg : 0);
      l.localPkr = cost * share; l.localRow = row; l.localTo = r.to;
    });
    return { from: c.arrival_city, to: r.to, row, kg, cartons, cost, trips: localTrips(row, kg), auto: !r.rateId, missing: !row && r.to !== c.arrival_city };
  });

  lines.forEach(l => {
    l.purchasePkr = toPkr(l.purchaseIdr, rate);
    l.freightPkr = toPkr(l.freightIdr, rate);
    l.landedPkr = l.purchasePkr + l.freightPkr + l.otherPkr + l.localPkr;
    l.landedIdr = toIdr(l.landedPkr, rate);
    const q = l.qty || 1;
    l.unit = { purchasePkr: l.purchasePkr / q, freightPkr: l.freightPkr / q, otherPkr: l.otherPkr / q, localPkr: l.localPkr / q, landedPkr: l.landedPkr / q, landedIdr: l.landedIdr / q };
  });

  const byCarrier = Object.keys(groupKg).map(id => {
    const ls = lines.filter(l => l.carrier_id === id);
    return { carrier_id: id, kg: groupKg[id], chargeableKg: sum(ls, l => l.chargeableKg), freightIdr: sum(ls, l => l.freightIdr) };
  });
  const totals = {
    kg: sum(lines, l => l.kg), cartons: sum(lines, l => l.cartons), qty: sum(lines, l => l.qty),
    purchaseIdr: totalPurchaseIdr, purchasePkr: sum(lines, l => l.purchasePkr),
    freightIdr: sum(lines, l => l.freightIdr), freightPkr: sum(lines, l => l.freightPkr),
    otherPkr: chargesPkr, localPkr: sum(legs, g => g.cost),
  };
  totals.landedPkr = totals.purchasePkr + totals.freightPkr + totals.otherPkr + totals.localPkr;
  totals.landedIdr = toIdr(totals.landedPkr, rate);
  totals.freightPerKgIdr = totals.kg ? totals.freightIdr / totals.kg : 0;
  return { rate, lines, legs, byCarrier, totals };
}

// ── Landed cost per unit for every product ──
// Uses the most recent consignment that carried the product (optionally only lines delivered to
// `city`). Products that never shipped get an estimate: latest invoice price, cheapest company for
// a reference load, cheapest local route.
export function productLandedCosts({ products, consignments, freightRates, localRates, carriers, purchaseItems, fxToday, basis = "today", city = "All", est = { mode: "Air", arrival: "Lahore", kg: 100 } }) {
  const costed = (consignments || []).slice().sort((a, b) => String(b.booked_on).localeCompare(String(a.booked_on)))
    .map(c => ({ c, r: costConsignment(c, { freightRates, localRates, fx: basis === "today" ? fxToday : c.fx_rate }) }));
  const lastPrice = {};
  (purchaseItems || []).forEach(it => { if (it.rate_fc != null && lastPrice[it.product_id] == null) lastPrice[it.product_id] = num(it.rate_fc); });
  return (products || []).map(p => {
    const sell = num(p.trade_price);
    for (const { c, r } of costed) {
      const l = r.lines.find(x => x.product_id === p.id && (city === "All" || x.localTo === city));
      if (l) return finish({ product: p, source: "consignment", consignment: c, rate: r.rate, mode: c.mode, arrival: c.arrival_city, to: l.localTo, carrier_id: l.carrier_id, qty: l.qty, kg: l.kg, ...l.unit }, sell);
    }
    // Estimate
    const rate = fxToday;
    const w = num(p.weight_kg), to = city === "All" ? est.arrival : city;
    const priceIdr = lastPrice[p.id] != null ? lastPrice[p.id] : toIdr(p.cost_price, rate);
    const fq = quoteFreight(freightRates, carriers, { mode: est.mode, city: est.arrival, goods: p.category, kg: est.kg }, rate)[0];
    const cartons = Math.ceil(est.kg / Math.max(0.01, w) / Math.max(1, num(p.per_carton) || 1));
    const lq = to === est.arrival ? null : quoteLocal(localRates, { from: est.arrival, to, kg: est.kg, cartons })[0];
    const purchasePkr = toPkr(priceIdr, rate), freightPkr = fq ? toPkr(fq.perKgIdr * w, rate) : 0, localPkr = lq ? lq.cost / est.kg * w : 0;
    const landedPkr = purchasePkr + freightPkr + localPkr;
    return finish({ product: p, source: "estimate", consignment: null, rate, mode: est.mode, arrival: est.arrival, to, carrier_id: fq?.carrier.id || null, qty: 0, kg: 0, purchasePkr, freightPkr, otherPkr: 0, localPkr, landedPkr, landedIdr: toIdr(landedPkr, rate) }, sell);
  });
}
function finish(row, sell) {
  return { ...row, sell, marginPkr: sell - row.landedPkr, marginPct: sell ? (sell - row.landedPkr) / sell * 100 : 0 };
}
