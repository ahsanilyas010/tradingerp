// Taxes, as each client sets them up under Company Settings: their own names and rates, several on one line, prices with
// or without tax. Nothing about any one country is built in.
//
// Every document keeps the taxes it was issued with (`taxes`, with name, rate and amount), so changing a rate later
// never changes a saved document. A document without `taxes` is from before the client set taxes up: nothing was
// recorded on it, and it stays that way.
import { CONFIG, fmt, roundMoney as round } from "./config.js";

const num = x => Number(x) || 0;
const exact = x => Math.round(num(x) * 1e6) / 1e6;
const sum = (rows, f) => rows.reduce((s, r) => s + num(f(r)), 0);

export const SIDES = { both: "Sales and purchases", sales: "Sales only", purchases: "Purchases only" };
export const KINDS = { percent: "% of the price", unit: "Fixed amount per unit" };
export const newTax = id => ({ id, name: "", rate: "", kind: "percent", on: "both", compound: false, auto: true, claim: true });

// Only taxes that make sense get in, whether typed by a person or read from a saved workspace. A rate of 0 is a real
// tax (zero-rated goods are reported), a missing one is not.
export function cleanTaxes(list) {
  if (!Array.isArray(list)) return undefined;
  const seen = new Set();
  return list.filter(t => t && String(t.name || "").trim() && String(t.rate ?? "").trim() !== "" && Number(t.rate) >= 0 && Number(t.rate) <= (t.kind === "unit" ? 1e9 : 1000))
    .map(t => ({ id: String(t.id || t.name).slice(0, 40), name: String(t.name).trim().slice(0, 40), rate: Number(t.rate), kind: t.kind === "unit" ? "unit" : "percent", on: SIDES[t.on] ? t.on : "both", compound: !!t.compound, auto: t.auto !== false, claim: t.claim !== false }))
    .filter(t => !seen.has(t.id) && seen.add(t.id)).slice(0, 30);
}

const saved = () => CONFIG.settings || {};
export const taxesOn = () => Array.isArray(saved().taxes);
export const taxesFor = side => (saved().taxes || []).filter(t => t.on === "both" || t.on === side);
export const pricesInclude = side => !!saved()[side === "sales" ? "salesPricesIncludeTax" : "purchasePricesIncludeTax"];
export const taxLabel = t => (t.kind === "unit" ? `${t.name} ${fmt(t.rate)} per unit` : `${t.name} ${t.rate}%`);

// What one line costs without and with its taxes. Each tax is a share of the price before tax, or, when it is charged on
// top of the taxes listed before it, of the price including those. That makes the full price a × net + b, which also
// works backwards from a price that already includes everything.
export function splitLine(amount, qty, taxes, included) {
  let a = 1, b = 0;
  const parts = taxes.map(t => {
    const r = num(t.rate) / 100, part = t.kind === "unit" ? [0, num(t.rate) * num(qty)] : [r * (t.compound ? a : 1), t.compound ? r * b : 0];
    a += part[0]; b += part[1]; return part;
  });
  if (!included) return { net: amount, gross: a * amount + b, amounts: parts.map(([x, y]) => x * amount + y) };
  const net = Math.max(0, (amount - b) / a), amounts = parts.map(([x, y]) => x * net + y), over = net + sum(amounts, x => x);
  // A fixed tax can be more than the whole price. The customer still pays the price, so the tax is what they paid.
  return { net, gross: amount, amounts: over > amount && over > 0 && net === 0 ? amounts.map(x => x * amount / over) : amounts };
}

/**
 * Works out a document. `taxes` are the ones to choose from, `idsFor` gives a line's taxes when the line does not name
 * its own (`tax_ids`; an empty list means exempt), `discount` comes off the prices as entered.
 * Each tax is rounded once per document, and before-tax plus taxes is always exactly the total.
 * In a foreign `currency` (at `rate`), a fixed tax per unit is still an amount in the client's own currency.
 */
export function taxDocument(items, { taxes: listed, included = false, discount = 0, idsFor = () => [], currency, rate = 1 }) {
  const roundMoney = x => round(x, currency), taxes = currency ? listed.map(t => (t.kind === "unit" ? { ...t, rate: t.rate / rate } : t)) : listed;
  const entered = i => (i.total != null ? num(i.total) : num(i.qty) * num(i.rate)), all = sum(items, entered), share = all > 0 ? Math.max(0, all - num(discount)) / all : 1;
  const totals = new Map(); let gross = 0, exempt = 0;
  const lines = items.map(i => {
    const ids = i.tax_ids || idsFor(i), own = taxes.filter(t => ids.includes(t.id)), x = splitLine(entered(i) * share, i.qty, own, included);
    let cost = x.net;
    own.forEach((t, k) => { const e = totals.get(t.id) || { base: 0, amount: 0 }; e.base += x.net; e.amount += x.amounts[k]; totals.set(t.id, e); if (!t.claim) cost += x.amounts[k]; });
    gross += x.gross; if (!own.length) exempt += x.net;
    return { ...i, tax_ids: own.map(t => t.id), net: exact(x.net), gross: exact(x.gross), cost_total: exact(cost) };
  });
  const list = taxes.filter(t => totals.has(t.id)).map(({ auto, on, ...t }) => ({ ...t, rate: listed.find(x => x.id === t.id).rate, base: roundMoney(totals.get(t.id).base), amount: roundMoney(totals.get(t.id).amount) })); // eslint-disable-line no-unused-vars
  const total = roundMoney(gross), tax_total = roundMoney(sum(list, t => t.amount));
  return { items: lines, total, taxes: list, tax_total, tax_claimed: roundMoney(sum(list.filter(t => t.claim), t => t.amount)), net_total: roundMoney(total - tax_total), exempt_total: roundMoney(exempt), tax_included: !!included };
}

/** The lines under a document: what was entered, discount, each tax and the total. `entered` is the sum of its lines. */
export function totalLines(doc, entered) {
  const roundMoney = x => round(x, doc.shown_in);
  const taxes = (doc.taxes || []).map(t => ({ label: `${doc.tax_included ? "Includes " : ""}${taxLabel(t)}`, value: t.amount, tax: true }));
  const discount = roundMoney(entered - (doc.tax_included || !doc.taxes ? doc.total : doc.net_total));
  const total = { label: "Total", value: doc.total, strong: true };
  const before = [{ label: "Subtotal", value: roundMoney(entered) }, ...(discount > 0 ? [{ label: "Discount", value: -discount }] : [])];
  return doc.tax_included && taxes.length ? [...before, total, { label: "Before tax", value: doc.net_total }, ...taxes] : [...before, ...taxes, total];
}

/**
 * Taxes charged and paid, one row per tax and rate. Only recorded taxes count. Documents from before taxes were set up
 * are estimated at `estimate` percent, as if their prices included it, and marked as an estimate.
 */
export function taxReport({ invoices, purchases, returns = [], estimate = 0 }) {
  const rows = new Map(); let exemptSales = 0, sales = 0, bought = 0, guessed = false;
  const at = t => { const key = `${t.name}|${t.kind}|${t.rate}|${!!t.estimated}`; if (!rows.has(key)) rows.set(key, { key, label: taxLabel(t) + (t.estimated ? " (estimated)" : ""), salesBase: 0, charged: 0, purchaseBase: 0, claimed: 0, notClaimed: 0 }); return rows.get(key); };
  const taxesOf = d => {
    if (d.taxes) return d.taxes;
    if (!(estimate > 0) || !num(d.total)) return [];
    guessed = true; const amount = num(d.total) * estimate / (100 + estimate);
    return [{ name: "Sales Tax", kind: "percent", rate: estimate, base: num(d.total) - amount, amount, claim: true, estimated: true }];
  };
  const before = (d, own) => num(d.total) - (d.taxes ? num(d.tax_total) : sum(own, t => t.amount));
  const sell = (d, sign) => { const own = taxesOf(d); sales += sign * before(d, own); if (d.taxes) exemptSales += sign * num(d.taxes.length ? d.exempt_total : d.total); own.forEach(t => { const r = at(t); r.salesBase += sign * num(t.base); r.charged += sign * num(t.amount); }); };
  invoices.filter(i => i.status !== "VOIDED").forEach(i => sell(i, 1));
  returns.filter(r => r.counted).forEach(r => sell(r, -1));
  purchases.forEach(p => { const own = taxesOf(p); bought += before(p, own); own.forEach(t => { const r = at(t); r.purchaseBase += num(t.base); r[t.claim === false ? "notClaimed" : "claimed"] += num(t.amount); }); });
  const list = [...rows.values()], charged = sum(list, r => r.charged), claimed = sum(list, r => r.claimed);
  return { rows: list.map(r => ({ ...r, due: r.charged - r.claimed })), sales, bought, exemptSales, charged, claimed, due: charged - claimed, estimated: guessed };
}
