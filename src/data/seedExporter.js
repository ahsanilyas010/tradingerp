// Sample data for the Exporter edition (Indonesia → Pakistan): exchange-rate history,
// Rupiah-native vendor invoices with advances and settlements, freight rate cards,
// local delivery rates and consignments. Called from buildSeed. Everything is fictional.
import { bookPaymentPkr, rateOn, GOODS_TYPES } from "../lib/exportCalc.js";

export function makeExporterSeed({ profile, db, rnd, pick, int, chance, pad, now, DAY, ymd, iso, payments, nextPayId, nextItemId }) {
  const yy = new Date(now).getFullYear();

  // Exchange-rate history: PKR per 1 IDR, oldest first, ending today.
  const history = [];
  let r = 0.01668;
  for (let d = 200; d >= 0; d--) {
    r = Math.min(0.0179, Math.max(0.0161, r * (1 + (rnd() - 0.46) * 0.009)));
    history.push({ date: ymd(now - d * DAY), rate: Math.round(r * 1e6) / 1e6 });
  }
  const fxAt = date => rateOn(history, date);
  const today = history[history.length - 1].rate;

  // Vendor invoices in Rupiah. An advance is often paid before the invoice date; the balance is
  // settled later. Each payment keeps the rate of the day it was paid.
  function purchases(purchaseRows, purchaseItems) {
    const byGoods = {};
    db.products.forEach(p => (byGoods[p.category] = byGoods[p.category] || []).push(p));
    for (let i = 0; i < 38; i++) {
      const age = int(3, 170);
      const vi = int(0, 5);
      const v = db.vendors[vi];
      const id = `PO-${pad(i + 1, 3)}`;
      const date = ymd(now - age * DAY);
      const fx = fxAt(date);
      const pool = byGoods[profile.vendorGoods[vi]];
      let totalFc = 0;
      const used = new Set();
      for (let k = 0, n = int(2, 4); k < n; k++) {
        const p = pick(pool);
        if (used.has(p.id)) continue;
        used.add(p.id);
        const qty = int(8, 50) * 10;
        const rateFc = Math.round(p.cost_price / fx / 500) * 500;
        const lineFc = qty * rateFc;
        totalFc += lineFc;
        purchaseItems.push({ id: nextItemId(), purchase_id: id, product_id: p.id, product_name: p.name, qty, unit: "pcs", rate_fc: rateFc, total_fc: lineFc, rate: Math.round(rateFc * fx * 100) / 100, total: Math.round(lineFc * fx), weight_kg: p.weight_kg, notes: "" });
      }
      const code = v.name.split(" ").filter(w => w.length > 2)[0].slice(0, 3).toUpperCase();
      const inv = { id, date, vendor_id: v.id, total: Math.round(totalFc * fx), notes: `Vendor Inv #${int(1000, 9999)}`, status: age > 10 ? "Received" : "Ordered", currency: "IDR", total_fc: totalFc, fx_rate: fx, vendor_inv_no: `INV/${code}/${yy}/${pad(int(100, 999))}`, due_date: ymd(now - (age - 30) * DAY) };
      purchaseRows.push(inv);
      let paidFc = 0, paidPkr = 0;
      const pay = (kind, fc, daysBack, note) => {
        const d = ymd(now - Math.max(0, daysBack) * DAY);
        const amount = bookPaymentPkr(inv, fc, paidFc, paidPkr);
        payments.push({ id: nextPayId(), date: d, type: "Made", party_id: v.id, ref_id: id, amount, notes: note, method: "Bank Transfer (TT)", currency: "IDR", amount_fc: fc, fx_rate: fxAt(d), kind, bank_ref: `TT-${int(100000, 999999)}` });
        paidFc += fc; paidPkr += amount;
      };
      if (chance(0.55)) pay("Advance", Math.max(1e5, Math.round(totalFc * pick([0.3, 0.4, 0.5]) / 1e5) * 1e5), age + int(5, 20), "Advance against proforma");
      const settle = age > 40 ? chance(0.8) : age > 15 ? chance(0.45) : false;
      if (settle) pay("Settlement", totalFc - paidFc, age - int(3, Math.min(30, age - 1)), "Balance settled");
    }
    // Advances already sent for orders that have not been invoiced yet.
    [0, 2, 3, 5].forEach(vi => {
      const v = db.vendors[vi];
      const d = ymd(now - int(2, 16) * DAY);
      const fx = fxAt(d);
      const fc = int(15, 60) * 1e6;
      payments.push({ id: nextPayId(), date: d, type: "Made", party_id: v.id, ref_id: null, amount: Math.round(fc * fx), notes: `Advance against proforma PI-${int(1000, 9999)}, invoice awaited`, method: "Bank Transfer (TT)", currency: "IDR", amount_fc: fc, fx_rate: fx, kind: "Advance", bank_ref: `TT-${int(100000, 999999)}` });
    });
  }

  function ops() {
    db.fx_history = history;
    db.fx_rates = [{ code: "IDR", name: "Indonesian Rupiah", rate: today, prev: history[history.length - 2].rate }];

    // ── Freight companies and their per-kg rate cards ──
    // Rate depends on company, air/sea, arrival city, type of goods and weight slab.
    const vendorId = name => db.vendors.find(v => v.name === name)?.id || null;
    const carriers = [
      { id: "FC-1", name: "Lintas Nusa Cargo", modes: ["Air", "Sea"], hub: "Jakarta (CGK) · Tanjung Priok", service: "Door to door, clearance included", air: 98000, sea: 24000, airDays: 5, seaDays: 30, goods: ["General", "Cosmetics & Personal Care", "Food & Spices"] },
      { id: "FC-2", name: "Samudra Raya Freight", modes: ["Sea"], hub: "Tanjung Priok", service: "Sea consolidation, weekly sailing", sea: 19500, seaDays: 34, goods: ["General", "Food & Spices", "Handicrafts & Home"] },
      { id: "FC-3", name: "Merapi Air Express", modes: ["Air"], hub: "Jakarta (CGK)", service: "Express air, three flights a week", air: 112000, airDays: 3, goods: ["General", ...GOODS_TYPES] },
      { id: "FC-4", name: "Selat Sunda Logistics", modes: ["Air", "Sea"], hub: "Surabaya (SUB) · Tanjung Perak", service: "Economy air and sea", air: 91000, sea: 21500, airDays: 7, seaDays: 28, goods: ["General", "Cosmetics & Personal Care", "Handicrafts & Home"] },
    ];
    const goodsFactor = { General: 1, "Garments & Textiles": 0.97, "Cosmetics & Personal Care": 1.18, "Food & Spices": 1.08, "Handicrafts & Home": 1.12 };
    const cityRule = { Air: { Karachi: [0.95, 0], Lahore: [1, 0], Islamabad: [1.04, 0] }, Sea: { Karachi: [1, 0], Lahore: [1, 4000], Islamabad: [1, 5500] } };
    const slabs = { Air: [[0, 50, 1], [50, 200, 0.93], [200, null, 0.87]], Sea: [[100, 500, 1], [500, 2000, 0.9], [2000, null, 0.82]] };
    db.freight_carriers = carriers.map(c => ({ id: c.id, name: c.name, modes: c.modes, hub: c.hub, service: c.service, vendor_id: vendorId(c.name), contact: db.vendors.find(v => v.name === c.name)?.contact || "", phone: `+62 21 ${int(2000, 8999)} ${int(1000, 9999)}` }));
    db.freight_rates = [];
    carriers.forEach(c => c.modes.forEach(mode => {
      const base = mode === "Air" ? c.air : c.sea;
      Object.entries(cityRule[mode]).forEach(([city, [factor, adder]]) => c.goods.forEach(goods => slabs[mode].forEach(([min, max, disc]) => {
        const days = mode === "Air" ? c.airDays + (city === "Islamabad" ? 1 : 0) : c.seaDays + (city === "Karachi" ? 0 : 4);
        db.freight_rates.push({ id: `FR-${pad(db.freight_rates.length + 1)}`, carrier_id: c.id, mode, city, goods, min_kg: min, max_kg: max, rate: Math.round((base * goodsFactor[goods] * factor + adder) * disc / 500) * 500, currency: "IDR", transit_days: days });
      })));
    }));

    // ── Local delivery inside Pakistan (PKR): per kg, per carton or flat per trip ──
    const km = { "Lahore>Lahore": 0, "Lahore>Islamabad": 375, "Lahore>Rawalpindi": 360, "Lahore>Faisalabad": 180, "Lahore>Sialkot": 130, "Lahore>Gujranwala": 95, "Lahore>Multan": 340, "Lahore>Peshawar": 520, "Lahore>Karachi": 1210, "Karachi>Karachi": 0, "Karachi>Lahore": 1210, "Karachi>Islamabad": 1410, "Karachi>Rawalpindi": 1400, "Karachi>Multan": 880, "Karachi>Faisalabad": 1100, "Islamabad>Islamabad": 0, "Islamabad>Rawalpindi": 20, "Islamabad>Lahore": 375, "Islamabad>Peshawar": 185 };
    db.local_rates = [];
    Object.entries(km).forEach(([route, d]) => {
      const [from, to] = route.split(">");
      const days = d > 800 ? 3 : d > 200 ? 2 : 1;
      const add = row => db.local_rates.push({ id: `LR-${pad(db.local_rates.length + 1, 3)}`, from, to, km: d, transit_days: days, ...row });
      add({ transporter: "Punjab Goods Carriers", basis: "kg", rate: d ? Math.round(8 + d * 0.075) : 12, min_charge: d ? Math.max(1500, Math.round(d * 8 / 100) * 100) : 800, capacity_kg: null });
      add({ transporter: "Indus Express Courier", basis: "carton", rate: d ? Math.round((120 + d * 0.55) / 10) * 10 : 100, min_charge: d ? 1000 : 500, capacity_kg: null });
      add({ transporter: "Motorway Mini Trucks", basis: "trip", rate: d ? Math.round((6000 + d * 55) / 500) * 500 : 4000, min_charge: 0, capacity_kg: 1000 });
    });

    // ── Consignments ──
    const prod = Object.fromEntries(db.products.map(p => [p.id, p]));
    const plan = [[70, "Air", "Lahore", "Delivered"], [62, "Sea", "Karachi", "Delivered"], [55, "Air", "Islamabad", "Delivered"], [48, "Air", "Lahore", "Delivered"], [44, "Sea", "Lahore", "Delivered"], [33, "Air", "Karachi", "Delivered"], [26, "Air", "Lahore", "Local Delivery"], [24, "Sea", "Karachi", "In Transit"], [14, "Air", "Lahore", "Arrived"], [9, "Air", "Islamabad", "In Transit"], [5, "Air", "Lahore", "With Cargo Co."], [3, "Sea", "Karachi", "Packed"], [1, "Air", "Lahore", "Sourcing"]];
    const onward = { Lahore: ["Lahore", "Islamabad", "Islamabad", "Rawalpindi", "Faisalabad"], Karachi: ["Karachi", "Lahore", "Lahore", "Multan"], Islamabad: ["Islamabad", "Rawalpindi", "Peshawar"] };
    const goodsFor = { Air: ["Garments & Textiles", "Cosmetics & Personal Care"], Sea: ["Food & Spices", "Handicrafts & Home"] };
    db.consignments = plan.map(([age, mode, arrival, status], i) => {
      const booked = ymd(now - age * DAY);
      const able = carriers.filter(c => c.modes.includes(mode));
      const a = pick(able);
      const b = chance(0.7) ? pick(able.filter(c => c.id !== a.id)) : a;
      // Mostly the goods that suit the mode, plus the odd light food line sent by air.
      const pool = db.purchase_items.filter(it => it.rate_fc != null && (goodsFor[mode].includes(prod[it.product_id]?.category) || (mode === "Air" && prod[it.product_id]?.category === "Food & Spices" && prod[it.product_id].weight_kg <= 0.3 && chance(0.25))));
      const lines = [];
      const used = new Set();
      for (let k = 0, n = mode === "Sea" ? int(4, 6) : int(3, 5); k < n; k++) {
        const it = pick(pool);
        if (used.has(it.product_id)) continue;
        used.add(it.product_id);
        const p = prod[it.product_id];
        const first = p.category === goodsFor[mode][0];
        lines.push({ product_id: p.id, product_name: p.name, goods: p.category, qty: Math.max(10, Math.round(it.qty * pick(mode === "Sea" ? [0.8, 1, 1] : [0.4, 0.6, 1]) / 10) * 10), unit_weight_kg: p.weight_kg, per_carton: p.per_carton, purchase_id: it.purchase_id, unit_price_fc: it.rate_fc, carrier_id: first ? a.id : b.id, rate_override: null, deliver_to: lines.length % 2 ? pick(onward[arrival].slice(1)) : arrival, local_rate_id: null });
      }
      const named = i % 4 === 1 ? "Punjab Goods Carriers" : i % 4 === 3 ? "Motorway Mini Trucks" : null;
      if (named) lines.forEach(l => { if (l.deliver_to !== arrival) l.local_rate_id = db.local_rates.find(x => x.from === arrival && x.to === l.deliver_to && x.transporter === named)?.id || null; });
      const charges = [{ label: "Packing & cartons", amount: int(4, 14) * 1e5, currency: "IDR" }, { label: "Export documents & handling", amount: int(2, 6) * 1e5, currency: "IDR" }];
      if (chance(0.5)) charges.push({ label: "Customs & clearing (Pakistan)", amount: int(8, 40) * 1000, currency: "PKR" });
      const transit = mode === "Air" ? 5 : 30;
      const t0 = now - age * DAY;
      return { id: `CSG-${pad(i + 1, 3)}`, ref: `JIT/${yy}/${pad(41 + i, 3)}`, mode, origin: mode === "Air" ? "Jakarta (CGK)" : "Tanjung Priok", arrival_city: arrival, status, booked_on: booked, etd: ymd(t0 + 2 * DAY), eta: ymd(t0 + (2 + transit) * DAY), doc_no: mode === "Air" ? `AWB ${int(100, 999)}-${int(10000000, 99999999)}` : `B/L JKT${int(100000, 999999)}`, fx_rate: fxAt(booked), lines, charges, notes: "", created_at: iso(t0) };
    });
  }

  return { purchases, ops };
}
