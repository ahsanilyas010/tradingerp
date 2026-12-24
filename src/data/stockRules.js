// The rules for stock and its cost: what every purchase, sale and production run does to them.
//
// Every purchase and invoice remembers exactly what it moved (`stock_in`,
// `stock_out`), so saving it again, editing, voiding, restoring or deleting it moves only the difference, never twice.
// Documents saved before these rules existed have no `moves_stock` flag, and they are never applied to stock later.
// Screens that already move stock themselves (point of sale, order dispatch, consignments) save with moves_stock: false.

import { CONFIG, todayStr } from "../lib/config.js";
import { isDone, nextStep, stepsOf, taken } from "../lib/flows.js";
import { BANK_PURPOSES, SALES_TAX, accountForPurpose, cashOf, exchangeLoss } from "./bankRules.js";
import { halfUnit } from "../lib/currency.js";

const num = x => Number(x) || 0;
export const roundQty = x => Math.round((num(x) + Number.EPSILON) * 1000) / 1000;
const roundCost = x => Math.round(num(x) * 1e6) / 1e6;
const sum = (rows, f) => rows.reduce((s, r) => s + num(f(r)), 0);
const VOID = "VOIDED";

const isRaw = p => p?.type === "raw" || p?.category === "Raw Material";
export const isStocked = p => !!p && p.type !== "service";
// A raw material is never sold, so its "price" is what it costs. Everything else keeps cost apart from selling price.
export const costOf = p => num(isRaw(p) ? p.trade_price : p?.cost_price);
const setCost = (p, cost) => { p[isRaw(p) ? "trade_price" : "cost_price"] = roundCost(cost); };
const productIn = (db, id) => { const p = db.products.find(x => x.id === id); return isStocked(p) ? p : null; };
// Lists read every document at once, so they look lines and products up here instead of searching for each one.
const groupBy = (rows, key) => { const m = new Map(); rows.forEach(r => { const g = m.get(r[key]); if (g) g.push(r); else m.set(r[key], [r]); }); return m; };
const lookup = (db, items, key) => { const byId = new Map(db.products.map(p => [p.id, p])), lines = groupBy(items, key); return { product: id => { const p = byId.get(id); return isStocked(p) ? p : null; }, lines: id => lines.get(id) || [] }; };
export const invoiceLookup = db => lookup(db, db.invoice_items, "invoice_id");
export const purchaseLookup = db => lookup(db, db.purchase_items, "purchase_id");

// ── How stock is valued ── each client chooses this under Company Settings:
//  average   every unit costs the average of what was paid;
//  fifo      the goods bought first leave first, each at the price paid for it (`layers`, oldest first);
//  standard  every unit costs what the client entered as its cost. Paying more or less is a direct cost of that purchase.
// Sales, returns and production runs remember the cost they used, so changing the method never changes past figures: it
// only decides how goods come and go from then on. With every method, stock value = current_stock × costOf.
export const COSTING = ["average", "fifo", "standard"];
export const costing = () => (COSTING.includes(CONFIG.settings?.costing) ? CONFIG.settings.costing : "average");

// What is in stock, by purchase. After a stock count, a new cost price or a change of method, it starts from what is there.
function layersOf(p) {
  const have = num(p.current_stock), cost = costOf(p); if (have <= 0) return [];
  const kept = (p.layers || []).map(l => ({ ...l })), qty = roundQty(sum(kept, l => l.qty)), value = sum(kept, l => l.qty * l.cost);
  if (!kept.length || Math.abs(value / qty - cost) > Math.max(1e-4, cost * 1e-6)) return [{ qty: have, cost, mixed: true }];   // goods of several purchases
  if (qty < have) kept.unshift({ qty: roundQty(have - qty), cost });
  else if (qty > have) {                                                // counted fewer: what is left is worth the cost shown on the product
    take(kept, qty - have); const left = sum(kept, l => l.qty * l.cost); if (left > 0) kept.forEach(l => { l.cost = roundCost(l.cost * have * cost / left); });
  }
  return kept;
}
// Takes goods out of `layers`, oldest first, and returns what they cost together.
function take(layers, qty) {
  let left = roundQty(qty), value = 0;
  while (left > 0 && layers.length) { const l = layers[0], n = Math.min(left, l.qty); value += n * l.cost; left = roundQty(left - n); l.qty = roundQty(l.qty - n); if (l.qty <= 0) layers.shift(); }
  return { value, left };
}
/** What one unit costs when `qty` of a product leaves now. */
export function costOut(p, qty) {
  if (costing() !== "fifo" || !(num(qty) > 0)) return costOf(p);
  const layers = layersOf(p), { value, left } = take(layers, qty);
  return roundCost((value + left * costOf(p)) / num(qty));
}

// Moves stock. With a unit cost, the stock value changes by exactly qty × unit cost (except with standard costs).
// Without one, goods come at the current cost and go at costOut. `back` puts goods from a sale in front: they left first.
// `undo` takes back a purchase, so its own goods leave and not the oldest. `from` is the purchase, and `place` its place
// in the queue when it is corrected. Returns what each unit was worth in stock.
export function moveStock(p, qty, unitCost, { back = false, undo = false, from, place } = {}) {
  const how = costing(), before = num(p.current_stock), after = roundQty(before + num(qty)), cost = costOf(p), at = num(unitCost);
  if (how !== "fifo") delete p.layers;
  if (how === "standard") { if (at > 0 && !cost) setCost(p, at); }
  else if (how === "fifo") {
    const layers = layersOf(p), value = sum(layers, l => l.qty * l.cost);
    if (qty > 0) { const l = { qty: before < 0 ? Math.max(0, after) : num(qty), cost: at > 0 ? at : cost }; if (from) l.from = from; if (l.qty > 0) layers.splice(back ? 0 : place ?? layers.length, 0, l); }
    else if (qty < 0) {
      const own = undo && from ? layers.findIndex(l => l.from === from && l.qty >= -qty) : -1;
      const same = own >= 0 ? own : at > 0 && undo ? layers.findLastIndex(l => Math.abs(l.cost - at) < 1e-6 && l.qty >= -qty) : -1;
      if (same >= 0) { layers[same].qty = roundQty(layers[same].qty + num(qty)); if (layers[same].qty <= 0) layers.splice(same, 1); }
      else {
        take(layers, -qty);
        // It left at another cost than the oldest goods have (a corrected document): the rest carries the difference.
        const rest = sum(layers, l => l.qty * l.cost), want = value + qty * at;
        if (at > 0 && rest > 0 && want > 0) layers.forEach(l => { l.cost = roundCost(l.cost * want / rest); });
      }
    }
    p.current_stock = after;
    if (after > 0 && layers.length) setCost(p, sum(layers, l => l.qty * l.cost) / sum(layers, l => l.qty)); else if (at > 0 && !cost) setCost(p, at);
    p.layers = layers; return at || cost;
  } else if (at > 0) {
    if (qty > 0 && (before <= 0 || !cost)) setCost(p, at);
    else if (after > 0) { const value = before * cost + qty * at; if (value > 0) setCost(p, value / after); }
  }
  p.current_stock = after;
  return how === "standard" ? costOf(p) : at || cost;
}
// Goods bought at another price than their standard cost: what was paid more (or less).
const priceGap = (p, qty, unitCost) => (costing() === "standard" && costOf(p) > 0 && num(unitCost) > 0 ? num(qty) * (num(unitCost) - costOf(p)) : 0);

// ── Purchases ──
const purchaseLines = (db, id) => db.purchase_items.filter(i => i.purchase_id === id);
// What the goods on a line cost: before any tax the client can claim back (lib/taxes.js).
const lineTotal = i => (i.cost_total != null ? num(i.cost_total) : i.total != null ? num(i.total) : num(i.qty) * num(i.rate));

// One entry per product, because a document may list the same product twice.
function perProduct(product, items) {
  const by = {};
  items.forEach(i => {
    if (!product(i.product_id) || !(num(i.qty) > 0)) return;
    const e = (by[i.product_id] ||= { pid: i.product_id, qty: 0, value: 0 });
    e.qty += num(i.qty); e.value += lineTotal(i);
  });
  return Object.values(by).map(e => ({ pid: e.pid, qty: roundQty(e.qty), value: e.value }));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Goods of a purchase leave again at what they came in at (`at`, when that was not the price paid).
const takeBack = (p, e, from) => moveStock(p, -e.qty, e.at ?? e.cost, { undo: true, from });
// First in, first out: corrects a purchase of which some may be sold already. What is left keeps its place in the queue
// at the new price. What was sold keeps the cost it was sold at. Returns what a unit was worth in stock, on average.
function correctLayer(p, had, want, from) {
  // Goods that came back from a sale carry no purchase any more. At the same cost they count as this one's.
  const layers = layersOf(p), price = had.at ?? had.cost, own = [...layers.filter(l => l.from === from), ...layers.filter(l => !l.from && Math.abs(l.cost - price) < 1e-6)], place = Math.max(0, layers.indexOf(own[0])), value = () => num(p.current_stock) * costOf(p), before = value(); let left = 0;
  for (const l of own) { const n = Math.min(l.qty, roundQty(had.qty - left)); if (n > 0) { moveStock(p, -n, l.cost, { undo: true, from: l.from }); left = roundQty(left + n); } }
  // The queue was started again since then, and this one's goods are somewhere in it: they leave at the price they came in at.
  const mixed = Math.min(sum(layersOf(p).filter(l => l.mixed), l => l.qty), roundQty(had.qty - left));
  if (mixed > 0) { moveStock(p, -mixed, price, { undo: true }); left = roundQty(left + mixed); }
  const sold = roundQty(had.qty - left), fresh = roundQty(want.qty - Math.min(sold, want.qty));
  if (sold > want.qty) moveStock(p, -roundQty(sold - want.qty), price, { undo: true });
  if (fresh > 0) moveStock(p, fresh, want.cost, { from, place });
  return (had.qty * price + value() - before) / want.qty;
}
const arrivedTag = pur => `${pur.id} arrived`;                 // in the queue, apart from goods received with the purchase
// Goods that arrived by consignment before their price was corrected: stock and the price gap follow the new price.
function correctArrived(db, pur) {
  for (const e of perProduct(id => productIn(db, id), purchaseLines(db, pur.id))) {
    const had = pur.arrived?.[e.pid], cost = roundCost(e.value / e.qty), p = productIn(db, e.pid); if (!had || !(cost > 0) || had.cost === cost) continue;
    const at = costing() === "fifo" ? correctLayer(p, had, { qty: had.qty, cost }, arrivedTag(pur)) : (takeBack(p, had), moveStock(p, had.qty, cost));
    setGap(pur, "arrived", num(pur.price_gap?.arrived) + had.qty * ((cost - at) - (had.cost - had.at)));
    pur.arrived = { ...pur.arrived, [e.pid]: { qty: had.qty, cost, at } };
  }
}
export function syncPurchase(db, pur) {
  if (!pur.moves_stock) return;
  correctArrived(db, pur);
  // What already came in by consignment is not received again here.
  const want = pur.status !== "Received" ? [] : perProduct(id => productIn(db, id), purchaseLines(db, pur.id))
    .map(e => ({ pid: e.pid, qty: roundQty(e.qty - num(pur.received?.[e.pid])), cost: roundCost(e.value / e.qty) })).filter(e => e.qty > 0);
  const had = pur.stock_in || [];
  if (same(want, had.map(({ at, queued, ...e }) => e))) return; // eslint-disable-line no-unused-vars
  // The gap is what was paid less what stock really gained, also when the costing method changed in between.
  let gap = num(pur.price_gap?.bought);
  const fixed = costing() === "fifo" ? want.filter(e => had.some(h => h.pid === e.pid && h.queued)) : [], isFixed = e => fixed.some(f => f.pid === e.pid);
  fixed.forEach(e => {
    const h = had.find(x => x.pid === e.pid), was = h.at ?? h.cost, at = same([h.qty, h.cost], [e.qty, e.cost]) ? was : correctLayer(productIn(db, e.pid), h, e, pur.id);
    gap += e.qty * (e.cost - at) - h.qty * (h.cost - was); if (at !== e.cost) e.at = at; e.queued = true;
  });
  had.filter(e => !isFixed(e)).forEach(e => { const p = productIn(db, e.pid); if (!p) return; const at = takeBack(p, e, pur.id); if (e.cost > 0) gap -= e.qty * (e.cost - at); });
  want.filter(e => !isFixed(e)).forEach(e => { const at = moveStock(productIn(db, e.pid), e.qty, e.cost, { from: pur.id }); if (costing() === "fifo" && e.cost > 0) e.queued = true; if (e.cost > 0 && at !== e.cost) { gap += e.qty * (e.cost - at); e.at = at; } });
  pur.stock_in = want; setGap(pur, "bought", Math.abs(gap) < 0.005 ? 0 : gap);
}
// Kept apart for goods received with the purchase and goods that arrived later by consignment.
function setGap(pur, how, gap) { const g = { ...pur.price_gap, [how]: roundCost(gap) }; if (g.bought || g.arrived) pur.price_gap = g; else delete pur.price_gap; }
export function undoPurchase(db, pur) {
  (pur.stock_in || []).forEach(e => { const p = productIn(db, e.pid); if (p) takeBack(p, e, pur.id); });
  pur.stock_in = [];
}

// Goods that arrive by consignment or shipment were bought on an earlier purchase. They come in at that purchase's
// price: the named purchase first, then the oldest open ones. Anything left over comes in at `unitCost`, if known.
export function receiveOrdered(db, pid, qty, { purchaseId, unitCost } = {}) {
  const p = productIn(db, pid); if (!p) return;
  let left = num(qty), value = 0; const parts = [];
  const open = db.vendors_purchases.filter(x => x.status === "Ordered")
    .sort((a, b) => (b.id === purchaseId) - (a.id === purchaseId) || String(a.date).localeCompare(String(b.date)));
  for (const pur of open) {
    if (left <= 0) break;
    const lines = perProduct(id => productIn(db, id), purchaseLines(db, pur.id)), line = lines.find(e => e.pid === pid); if (!line) continue;
    const got = num(pur.received?.[pid]), take = Math.min(left, line.qty - got); if (!(take > 0)) continue;
    pur.received = { ...pur.received, [pid]: roundQty(got + take) };
    const cost = roundCost(line.value / line.qty), gap = priceGap(p, take, cost), before = pur.arrived?.[pid]; parts.push({ from: arrivedTag(pur), qty: take, cost });
    setGap(pur, "arrived", num(pur.price_gap?.arrived) + gap);
    // At which price it came in, for when that price is corrected later. Goods from before this was kept have none.
    if (cost > 0 && (before || !(got > 0))) { const n = roundQty(num(before?.qty) + take); pur.arrived = { ...pur.arrived, [pid]: { qty: n, cost: roundCost((num(before?.qty) * num(before?.cost) + take * cost) / n), at: (num(before?.qty) * num(before?.at) + take * (cost - gap / take)) / n } }; }
    value += take * line.value / line.qty; left = roundQty(left - take);
    if (lines.every(e => num(pur.received[e.pid]) >= e.qty)) pur.status = "Received";
  }
  const rest = num(unitCost) || costOf(p) || (left < num(qty) ? value / (num(qty) - left) : 0);
  if (costing() === "fifo") { parts.forEach(x => moveStock(p, x.qty, x.cost, { from: x.from })); if (left > 0) moveStock(p, left, rest); }
  else moveStock(p, num(qty), (value + left * rest) / num(qty));
}

// What a purchase was for: goods we keep in stock, or something else (a service, packing, a purchase with no products),
// which is a cost straight away. `in_transit` is the part of the goods that is ordered but not here yet.
export function purchaseFigures(pur, look) {
  const items = look.lines(pur.id), lines = perProduct(look.product, items), total = num(pur.total) - num(pur.tax_claimed);
  let goods = sum(lines, e => e.value);
  // Rounding: of the total to whole rupees, or in a foreign currency to a cent, which is worth more in the books.
  if (Math.abs(total - goods) <= Math.max(items.length, pur.total_fc != null ? halfUnit(pur.currency) * num(pur.fx_rate) + 1 : 0)) goods = lines.length ? total : 0;
  const waiting = pur.status === "Ordered" ? sum(lines, e => e.value * Math.max(0, 1 - num(pur.received?.[e.pid]) / e.qty)) : 0;
  goods -= num(pur.price_gap?.bought) + num(pur.price_gap?.arrived);   // with standard costs
  return { goods_value: goods, other_value: total - goods, in_transit: waiting };
}

// ── Invoices ──
const invoiceLines = (db, id) => db.invoice_items.filter(i => i.invoice_id === id);

/** What a unit cost on these lines of one product. A document may list it twice, at two costs. */
export const soldAt = lines => { const l = lines.filter(i => num(i.unit_cost) > 0 && num(i.qty) > 0); return new Set(l.map(i => num(i.unit_cost))).size < 2 ? num(l[0]?.unit_cost) : roundCost(sum(l, i => num(i.qty) * num(i.unit_cost)) / sum(l, i => i.qty)); };

// Fixes the cost of each line at the time of sale. When the lines are replaced by an edit, a product keeps its cost, and
// only units added to it cost what they cost now.
// A screen that took the goods out itself says what they cost then (`unit_cost`).
export function costInvoiceLines(db, items, previous = []) {
  const sold = id => sum(items.filter(i => i.product_id === id), i => i.qty);
  items.forEach(i => {
    const p = productIn(db, i.product_id); if (!p) return;
    const before = previous.filter(o => o.product_id === p.id), old = soldAt(before), had = sum(before, o => o.qty), more = sold(p.id) - had, extra = old && more > 0 ? costOut(p, more) || old : 0;
    const cost = extra ? roundCost((old * had + extra * more) / (had + more)) : old || num(i.unit_cost) || costOut(p, sold(p.id));
    if (cost > 0) i.unit_cost = cost; else delete i.unit_cost;
  });
}
export function syncInvoice(db, inv) {
  if (!inv.moves_stock) return;
  const lines = inv.status === VOID ? [] : invoiceLines(db, inv.id);
  const want = perProduct(id => productIn(db, id), lines).map(e => ({ pid: e.pid, qty: e.qty, cost: num(lines.find(l => l.product_id === e.pid)?.unit_cost) }));
  const had = inv.stock_out || [];
  if (same(want, had)) return;
  // With standard costs, goods come back at what they cost now. The difference with the sale is a cost of its own.
  let gap = 0; const add = (e, at, sign) => { if (e.cost > 0) gap += sign * e.qty * (at - e.cost); };
  had.forEach(e => { const p = productIn(db, e.pid); if (p) add(e, moveStock(p, e.qty, e.cost, { back: true }), -1); });
  want.forEach(e => add(e, moveStock(productIn(db, e.pid), -e.qty, e.cost), 1));
  inv.stock_out = want;
  if (Math.abs(gap) >= 0.005) inv.cost_gaps = [...(inv.cost_gaps || []), { date: todayStr(), amount: roundCost(gap) }];
}
/** An invoice that left before its goods did: with standard costs they may leave at another cost than it says. */
export function leftAfter(inv, qty, billed, at) {
  const gap = num(qty) * (at - num(billed)); if (inv && num(billed) > 0 && Math.abs(gap) >= 0.005) inv.cost_gaps = [...(inv.cost_gaps || []), { date: todayStr(), amount: roundCost(gap) }];
}
// For an invoice that is deleted. Its cost differences stay, on the product, because stock keeps its value.
export function undoInvoice(db, inv) {
  const keep = (p, g) => { p.cost_gaps = [...(p.cost_gaps || []), { ...g, id: inv.id }]; };
  (inv.stock_out || []).forEach(e => {
    const p = productIn(db, e.pid); if (!p) return; const at = moveStock(p, e.qty, e.cost, { back: true }), gap = e.cost > 0 ? -e.qty * (at - e.cost) : 0;
    if (Math.abs(gap) >= 0.005) keep(p, { date: todayStr(), amount: roundCost(gap) });
  });
  const any = inv.cost_gaps?.length && invoiceLines(db, inv.id).map(i => productIn(db, i.product_id)).find(Boolean); if (any) inv.cost_gaps.forEach(g => keep(any, g));
  inv.stock_out = [];
}

// Cost of what the invoice sold. Goods sold before any cost was known use today's cost; with none at all they are named.
export function invoiceFigures(inv, look) {
  if (inv.status === VOID) return { cogs: 0, uncosted: [] };
  let cogs = 0; const uncosted = [];
  look.lines(inv.id).forEach(i => {
    const p = look.product(i.product_id); if (!p || !(num(i.qty) > 0)) return;
    const cost = num(i.unit_cost) || costOf(p);
    if (cost > 0) cogs += num(i.qty) * cost; else uncosted.push(p.name);
  });
  return { cogs: Math.round(cogs * 100) / 100, uncosted };
}

// ── Production ──
// Materials leave stock in exact quantities, and their cost moves to the finished goods. Labour and overhead are recorded
// as expenses, so they stay out of the stock value; otherwise they would be counted twice.
export function issueMaterials(db, mo) {
  if (isDone("production", mo, "materials")) throw new Error(`${mo.id} was already started`);
  const bom = db.boms.find(b => b.id === mo.bom_id); let value = 0;
  (bom?.components || []).forEach(c => {
    const p = productIn(db, c.product_id); if (!p) return;
    const qty = roundQty(num(c.qty) * num(mo.qty)); value += qty * costOut(p, qty); moveStock(p, -qty);
  });
  Object.assign(mo, taken("production", mo, stepsOf("production").find(s => s.does === "materials")), { material_value: roundCost(value) });
}
export function completeProduction(db, mo, scrap) {
  if (isDone("production", mo, "finish")) throw new Error(`${mo.id} was already completed`);
  if (!isDone("production", mo, "materials")) throw new Error(`${mo.id} has not started yet`);
  const step = nextStep("production", mo); if (step?.does !== "finish") throw new Error(`${mo.id} has to go through ${step?.name} first`);
  const bad = num(scrap), good = roundQty(num(mo.qty) - bad);
  if (bad < 0 || good < 0) throw new Error("Scrap must be between 0 and the planned quantity");
  const p = productIn(db, mo.product_id); if (!p) throw new Error(`${mo.product_name} no longer exists in Products`);
  // Runs started before costs were tracked have no recorded value: use what the materials cost today.
  const bom = db.boms.find(b => b.id === mo.bom_id);
  const value = mo.material_value ?? sum(bom?.components || [], c => num(c.qty) * num(mo.qty) * costOf(productIn(db, c.product_id)));
  // With a standard cost the goods are worth that, whatever the run cost. The difference, or a run that gave nothing, is a cost.
  const gap = value - (good > 0 ? good * moveStock(p, good, value / good) : 0);
  if (value > 0 && (costing() === "standard" || !good) && Math.abs(gap) >= 0.005) mo.cost_gap = roundCost(gap);
  Object.assign(mo, taken("production", mo, stepsOf("production").find(s => s.does === "finish")), { produced: good, scrap: bad, finished_on: todayStr() });
}

// ── Totals ──
export function stockSummary(db) {
  const moved = {}; const at = pid => (moved[pid] ||= { in: 0, sold: 0 });
  db.vendors_purchases.forEach(p => { (p.stock_in || []).forEach(e => { at(e.pid).in += e.qty; }); Object.entries(p.received || {}).forEach(([pid, q]) => { at(pid).in += q; }); });
  const live = new Set(db.invoices.filter(i => i.status !== VOID).map(i => i.id));
  db.invoice_items.forEach(i => { if (i.product_id && live.has(i.invoice_id)) at(i.product_id).sold += num(i.qty); });
  Object.values(moved).forEach(m => { m.in = roundQty(m.in); m.sold = roundQty(m.sold); });
  const look = purchaseLookup(db), on_order = {}, waiting = new Map(db.vendors_purchases.filter(p => p.status === "Ordered").map(p => [p.id, { ...p.received }]));
  db.purchase_items.forEach(i => {
    const got = waiting.get(i.purchase_id); if (!got || !i.product_id) return;
    const here = Math.min(num(i.qty), got[i.product_id] || 0); got[i.product_id] = (got[i.product_id] || 0) - here;
    on_order[i.product_id] = roundQty((on_order[i.product_id] || 0) + num(i.qty) - here);
  });
  return {
    on_order,
    on_hand: sum(db.products.filter(isStocked), p => num(p.current_stock) * costOf(p)),
    in_transit: sum(db.vendors_purchases, p => purchaseFigures(p, look).in_transit),
    in_production: sum((db.production_orders || []).filter(m => isDone("production", m, "materials") && !isDone("production", m, "finish")), m => m.material_value),
    moved,
    variances: (db.production_orders || []).filter(m => m.cost_gap).map(m => ({ id: m.id, date: m.finished_on, product: m.product_name, amount: m.cost_gap }))
      .concat(db.invoices.flatMap(i => (i.cost_gaps || []).map(g => ({ id: i.id, product: "Changed sale", ...g }))))
      .concat(db.products.flatMap(p => (p.cost_gaps || []).map(g => ({ product: p.name, ...g })))),
  };
}

// `rateGain` is what money in foreign accounts gained as rates moved (bankRules.js).
// Profit: sales less the cost of what was sold. Goods still in stock are not a cost yet. Tax on a sale is owed to the
// government and tax on a purchase is claimed back, so where it is recorded it is neither income nor cost.
const beforeTax = d => num(d.total) - num(d.tax_total);
// A return's credit used on an invoice with another rate takes more (or less) off the debt than the return was worth.
const creditLoss = r => num(r.credit ?? r.total) - num(r.total);

export function profitFigures({ invoices, purchases, expenses, payments = [], returns = [], variances = [], rateGain = 0 }) {
  const live = invoices.filter(i => i.status !== VOID);
  const back = returns.filter(r => r.counted), returned = sum(back, beforeTax);
  const revenue = sum(live, beforeTax) - returned, cogs = sum(live, i => i.cogs) - sum(back, r => r.cost), direct = sum(purchases, p => p.other_value) + sum(variances, v => v.amount), spent = sum(expenses, e => e.amount), exchange = sum(payments, exchangeLoss) + sum(back, creditLoss) - rateGain;
  return { revenue, returned, cogs, direct, costOfSales: cogs + direct, gross: revenue - cogs - direct, expenses: spent, exchange, net: revenue - cogs - direct - spent - exchange, uncosted: [...new Set(live.flatMap(i => i.uncosted || []))] };
}

// The journal behind the ledger. It uses the same figures as the profit report, so the two always agree.
export function buildJournal({ invoices, purchases, payments, expenses, customers = [], vendors = [], accounts = [], bank = [], returns = [], variances = [], partyName = id => id }) {
  const j = []; const post = (date, ref, desc, dr, cr, amount) => { if (num(amount)) j.push({ date: String(date || ""), ref, desc, dr, cr, amount: num(amount) }); };
  accounts.forEach(a => post("", a.id, `Opening balance of ${a.name}`, "Cash & Bank", "Opening Capital", a.opening_balance));
  accounts.forEach(a => (a.gain > 0 ? post("", a.id, `Value of ${a.name} at the latest rate`, "Cash & Bank", "Exchange Gain or Loss", a.gain) : post("", a.id, `Value of ${a.name} at the latest rate`, "Exchange Gain or Loss", "Cash & Bank", -num(a.gain))));
  customers.forEach(c => post("", c.id, `Opening balance of ${c.name}`, "Accounts Receivable", "Opening Balances", c.openBal));
  vendors.forEach(v => post("", v.id, `Opening balance of ${v.name}`, "Opening Balances", "Accounts Payable", v.openBal));
  invoices.filter(i => i.status !== VOID).forEach(i => {
    post(i.date, i.id, `Sale to ${i.custName}`, "Accounts Receivable", "Sales Revenue", beforeTax(i));
    post(i.date, i.id, `Tax on sale to ${i.custName}`, "Accounts Receivable", SALES_TAX, i.tax_total);
    post(i.date, i.id, `Cost of goods sold to ${i.custName}`, "Cost of Goods Sold", "Inventory", i.cogs);
  });
  returns.filter(r => r.counted).forEach(r => {
    post(r.date, `RET-${r.return_no}`, `Return from ${partyName(r.cust_id)}`, "Sales Revenue", "Accounts Receivable", beforeTax(r));
    post(r.date, `RET-${r.return_no}`, `Tax on return from ${partyName(r.cust_id)}`, SALES_TAX, "Accounts Receivable", r.tax_total);
    post(r.date, `RET-${r.return_no}`, `Returned goods from ${partyName(r.cust_id)}, back in stock`, "Inventory", "Cost of Goods Sold", r.cost);
  });
  payments.forEach(p => (p.type === "Received"
    ? post(p.date, p.id, `Receipt from ${partyName(p.partyId)}`, "Cash & Bank", "Accounts Receivable", cashOf(p))
    : post(p.date, p.id, `Payment to ${partyName(p.partyId)}`, "Accounts Payable", "Cash & Bank", cashOf(p))));
  // The debt was settled at its booked value, so the difference moves out of it and into profit.
  const difference = (date, ref, party, loss, other) => { const desc = `Exchange difference, ${partyName(party)}`; if (loss > 0) post(date, ref, desc, "Exchange Gain or Loss", other, loss); else post(date, ref, desc, other, "Exchange Gain or Loss", -loss); };
  payments.forEach(p => difference(p.date, p.id, p.partyId, exchangeLoss(p), p.type === "Received" ? "Accounts Receivable" : "Accounts Payable"));
  returns.filter(r => r.counted).forEach(r => difference(r.date, `RET-${r.return_no}`, r.cust_id, creditLoss(r), "Accounts Receivable"));
  purchases.forEach(p => {
    post(p.date, p.id, `Goods from ${p.vendor}`, "Inventory", "Accounts Payable", p.goods_value);
    post(p.date, p.id, `Other purchase from ${p.vendor}`, "Direct Costs", "Accounts Payable", p.other_value);
    post(p.date, p.id, `Tax to claim back, ${p.vendor}`, SALES_TAX, "Accounts Payable", p.tax_claimed);
  });
  variances.forEach(v => { const desc = `Cost difference of making ${v.product}`; if (v.amount > 0) post(v.date, v.id, desc, "Direct Costs", "Inventory", v.amount); else post(v.date, v.id, desc, "Inventory", "Direct Costs", -v.amount); });
  expenses.forEach(e => post(e.date, e.id, `${e.category} expense`, `Expense — ${e.category}`, "Cash & Bank", e.amount));
  // `bank` holds deposits and withdrawals typed on the Bank & Cash page, without transfers between own accounts.
  bank.forEach(t => (t.type === "Deposit"
    ? post(t.date, t.id, t.ref || "Deposit", "Cash & Bank", accountForPurpose(t), t.amount)
    : post(t.date, t.id, t.ref || "Withdrawal", accountForPurpose(t), "Cash & Bank", t.amount)));
  return j.sort((a, b) => b.date.localeCompare(a.date));
}
export function trialBalance(journal) {
  const m = {}; const at = a => (m[a] ||= { dr: 0, cr: 0 });
  journal.forEach(e => { at(e.dr).dr += e.amount; at(e.cr).cr += e.amount; });
  return Object.entries(m).map(([acc, v]) => ({ acc, ...v, bal: v.dr - v.cr })).sort((a, b) => a.acc.localeCompare(b.acc));
}
// Inventory is the stock actually held, on order and in production. Where that differs from what purchases and sales
// alone explain (opening stock, stock counts), the difference is shown in equity under its own name.
export function balanceSheet({ tb, stock }) {
  const get = a => tb.find(r => r.acc === a)?.bal || 0;
  const opening = -get("Opening Capital"), cash = get("Cash & Bank"), ar = get("Accounts Receivable"), ap = -get("Accounts Payable");
  const inventory = num(stock.on_hand) + num(stock.in_transit) + num(stock.in_production);
  const profit = -get("Sales Revenue") - get("Cost of Goods Sold") - get("Direct Costs") - get("Exchange Gain or Loss") - sum(tb.filter(r => r.acc.startsWith("Expense")), r => r.bal);
  const adjustments = inventory - get("Inventory");
  const brought = -get("Opening Balances"), tax = -get(SALES_TAX), funding = -sum(Object.values(BANK_PURPOSES).filter(a => a !== SALES_TAX), get);
  return { cash, ar, inventory, assets: cash + ar + inventory, ap, tax, opening, brought, funding, adjustments, profit, liabilitiesAndEquity: ap + tax + opening + brought + funding + adjustments + profit };
}
