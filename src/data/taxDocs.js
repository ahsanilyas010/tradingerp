// Puts the client's own taxes on a document that is about to be saved. Every screen that makes an invoice, quotation,
// order or purchase goes through here, so a tax is worked out the same way everywhere.
import { getDb } from "./mockApi.js";
import { pricesInclude, splitLine, taxDocument, taxesFor, taxesOn } from "../lib/taxes.js";
import { roundMoney } from "../lib/config.js";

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
export function withTaxes(side, items, { before, included, discount = 0 } = {}) {
  // A purchase keeps the exact value of its lines, because the cost of one piece comes from it.
  const money = side === "sales" ? roundMoney : x => x;
  const lines = items.map(i => ({ ...i, total: money(Number(i.qty) * Number(i.rate) || 0) })), entered = lines.reduce((s, i) => s + i.total, 0);
  // Nothing was recorded on documents from before taxes were set up, and an edit leaves it so until a tax is chosen.
  const untouched = before && !before.taxes && !lines.some(i => i.tax_ids?.length);
  if ((!taxesOn() && !before?.taxes) || untouched) return { items: lines.map(({ tax_ids, ...i }) => i), total: roundMoney(Math.max(0, entered - discount)) }; // eslint-disable-line no-unused-vars
  return taxDocument(lines, { taxes: taxChoices(side, before), included: before?.taxes ? before.tax_included : included ?? pricesInclude(side), discount, idsFor: i => (before && !before.taxes ? [] : usualTaxes(side, i.product_id)) });
}

/** Turns a quotation or order into the lines and totals of its invoice. What was agreed, taxes included, stays as it was. */
export const carryTaxes = (doc, items) => (doc.taxes
  ? { items: items.map((i, k) => { const l = doc.items[k]; return { ...i, tax_ids: l.tax_ids, net: l.net, gross: l.gross, cost_total: l.cost_total }; }), total: doc.total, taxes: doc.taxes, tax_total: doc.tax_total, tax_claimed: doc.tax_claimed, net_total: doc.net_total, exempt_total: doc.exempt_total, tax_included: doc.tax_included }
  : withTaxes("sales", items));

/** What a customer pays for one of a product, tax included. */
export function priceWithTax(productId, price) {
  if (!taxesOn() || pricesInclude("sales")) return Number(price) || 0;
  const ids = usualTaxes("sales", productId);
  return roundMoney(splitLine(Number(price) || 0, 1, taxesFor("sales").filter(t => ids.includes(t.id)), false).gross);
}
