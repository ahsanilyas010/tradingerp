// Puts the client's own taxes on a document that is about to be saved. Every screen that makes an invoice, quotation,
// order or purchase goes through here, so a tax is worked out the same way everywhere.
import { getDb } from "./mockApi.js";
import { pricesInclude, splitLine, taxDocument, taxesFor, taxesOn } from "../lib/taxes.js";
import { CONFIG, roundMoney } from "../lib/config.js";

/** The taxes a product carries: its own if it has any set (none at all means exempt), otherwise the client's usual ones. */
export function usualTaxes(side, productId) {
  const own = getDb().products.find(p => p.id === productId)?.tax_ids, all = taxesFor(side);
  return own ? all.filter(t => own.includes(t.id)).map(t => t.id) : all.filter(t => t.auto).map(t => t.id);
}
// The taxes to choose from. On a saved document the ones it was issued with come first, at their old rate.
export const taxChoices = (side, before) => { const kept = before?.taxes || []; return [...kept, ...taxesFor(side).filter(t => !kept.some(k => k.id === t.id))]; };

/**
 * `items` ({ product_id, qty, rate, tax_ids? }) become the lines and totals to save. `before` is the saved document when
 * one is edited. `included` says whether the prices contain tax, when that differs from the client's own setting.
 */
export function withTaxes(side, items, { before, included, discount = 0, currency, rate } = {}) {
  // A purchase keeps the exact value of its lines, because the cost of one piece comes from it.
  const money = side === "sales" ? x => roundMoney(x, currency) : x => x;
  const lines = items.map(i => ({ ...i, total: money(Number(i.qty) * Number(i.rate) || 0) })), entered = lines.reduce((s, i) => s + i.total, 0);
  // Nothing was recorded on documents from before taxes were set up, and an edit leaves it so until a tax is chosen.
  const untouched = before && !before.taxes && !lines.some(i => i.tax_ids?.length);
  if ((!taxesOn() && !before?.taxes) || untouched) return { items: lines.map(({ tax_ids, ...i }) => i), total: roundMoney(Math.max(0, entered - discount), currency) }; // eslint-disable-line no-unused-vars
  return taxDocument(lines, { taxes: taxChoices(side, before), included: before?.taxes ? before.tax_included : included ?? pricesInclude(side), discount, idsFor: i => (before && !before.taxes ? [] : usualTaxes(side, i.product_id)), currency, rate });
}

const exact = x => Math.round((Number(x) || 0) * 1e6) / 1e6;
/**
 * The lines and totals of a customer invoice, or of a purchase (`side`). In a foreign currency it is worked out in that currency, the way the
 * customer sees it (`fc`), and then booked at `rate`, so everything that adds up invoices keeps working in the books'
 * own currency. An invoice that goes back to the books' currency loses those fields.
 */
export function invoiceSums(items, { currency, rate, before, side = "sales" } = {}) {
  if (!currency || currency === CONFIG.currency) return { ...withTaxes(side, items, { before }), ...(before?.total_fc != null ? { currency: null, fx_rate: null, total_fc: null, fc: null } : {}) };
  return bookedAt(withTaxes(side, items, { before, currency, rate }), currency, rate);
}
/** A document worked out in a foreign currency, with its amounts booked in the books' own currency at `rate`. */
export function bookedAt({ items: lines, ...fc }, currency, rate) {
  const base = x => roundMoney(x * rate), total = base(fc.total);
  const taxes = fc.taxes?.map(t => ({ ...t, base: base(t.base), amount: base(t.amount) })), tax_total = taxes?.reduce((s, t) => s + t.amount, 0);
  return {
    items: lines.map(i => ({ ...i, rate_fc: Number(i.rate), total_fc: i.total, rate: exact(i.rate * rate), total: exact(i.total * rate), ...(fc.taxes ? { net: exact(i.net * rate), gross: exact(i.gross * rate), cost_total: exact(i.cost_total * rate) } : {}) })),
    total, currency, fx_rate: rate, total_fc: fc.total, fc,
    ...(taxes ? { taxes, tax_total: roundMoney(tax_total), tax_claimed: roundMoney(taxes.filter(t => t.claim).reduce((s, t) => s + t.amount, 0)), net_total: roundMoney(total - tax_total), exempt_total: base(fc.exempt_total), tax_included: fc.tax_included } : {}),
  };
}
/** An invoice the way its customer sees it: amounts in its own currency (`shown_in`), whatever the books are kept in. */
export const asIssued = inv => (inv?.total_fc != null ? { ...inv, ...inv.fc, total: inv.status === "VOIDED" ? 0 : inv.total_fc, paid: inv.paid_fc, due: inv.due_fc, shown_in: inv.currency } : inv);
/** A line of such an invoice. */
export const lineAsIssued = (inv, i) => (inv?.total_fc != null ? { ...i, rate: i.rate_fc ?? i.rate / inv.fx_rate, total: i.total_fc ?? i.total / inv.fx_rate } : i);

/** A quotation or order the way its customer sees it, lines included. */
export const docAsIssued = doc => ({ ...asIssued(doc), items: doc.items.map(i => lineAsIssued(doc, i)) });

/**
 * Turns a quotation or order into the lines and totals of its invoice. What was agreed, taxes included, stays as it was.
 * One in a foreign currency keeps its prices in that currency and is booked at `rate`, the rate of the invoice's day.
 */
export function carryTaxes(doc, items, rate) {
  const taxed = l => (doc.taxes ? { tax_ids: l.tax_ids, net: l.net, gross: l.gross, cost_total: l.cost_total } : {});
  if (doc.total_fc != null) {
    const back = x => x / doc.fx_rate;
    const out = bookedAt({ ...doc.fc, items: items.map((i, k) => { const l = doc.items[k], t = taxed(l); return { ...i, rate: l.rate_fc, total: l.total_fc, ...(doc.taxes ? { ...t, net: back(t.net), gross: back(t.gross), cost_total: back(t.cost_total) } : {}) }; }) }, doc.currency, rate || doc.fx_rate);
    if (!doc.taxes?.some(t => t.kind === "unit")) return out;
    // A fixed tax per unit is an amount in the client's own currency, so another rate does not change it.
    const taxes = out.taxes.map((t, k) => (t.kind === "unit" ? { ...t, amount: doc.taxes[k].amount } : t)), sum = list => roundMoney(list.reduce((s, t) => s + t.amount, 0)), tax_total = sum(taxes);
    return { ...out, taxes, tax_total, tax_claimed: sum(taxes.filter(t => t.claim)), net_total: roundMoney(out.total - tax_total) };
  }
  return doc.taxes
    ? { items: items.map((i, k) => ({ ...i, ...taxed(doc.items[k]) })), total: doc.total, taxes: doc.taxes, tax_total: doc.tax_total, tax_claimed: doc.tax_claimed, net_total: doc.net_total, exempt_total: doc.exempt_total, tax_included: doc.tax_included }
    : withTaxes("sales", items);
}

/** What a customer pays for one of a product, tax included. */
export function priceWithTax(productId, price) {
  if (!taxesOn() || pricesInclude("sales")) return Number(price) || 0;
  const ids = usualTaxes("sales", productId);
  return roundMoney(splitLine(Number(price) || 0, 1, taxesFor("sales").filter(t => ids.includes(t.id)), false).gross);
}
