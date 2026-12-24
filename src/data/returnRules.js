// The rules for goods a customer sends back.
//
// A return lowers sales by its value and lowers what the customer owes: on its own invoice first, then on their oldest
// debt. If the goods can be sold again they go back into stock at the cost they left with, and that cost leaves profit too.
// Damaged goods stay out of stock, so their cost remains a cost. Returns saved before these rules have no `counted` flag
// and only show in the list.
//
// Goods from an invoice in a foreign currency are credited in that currency (`total_fc`), at the invoice's rate. When the
// credit settles another invoice with a different rate, what it takes off the debt in the books (`credit`) differs from the
// value of the return, and the difference is an exchange gain or loss (`creditLoss` in stockRules.js).

import { soldAt, costOf, isStocked, moveStock } from "./stockRules.js";
import { roundMoney } from "../lib/config.js";
import { taxDocument, taxesOn } from "../lib/taxes.js";
import { taxChoices, usualTaxes } from "./taxDocs.js";
import { allocate, allocateFc, creditOf, dueFor, paidIndex, settleInvoices } from "./settleRules.js";

const num = x => Number(x) || 0;
export const returnNo = r => `RET-${r.return_no}`;
export const returnsOf = (db, invoiceId) => db.returns.filter(r => r.counted && r.gas_invoice_id === invoiceId);

// How many of each product already came back from an invoice.
export function returnedQty(db, invoiceId) {
  const ids = new Set(returnsOf(db, invoiceId).map(r => r.id)), by = {};
  db.return_items.filter(i => ids.has(i.return_id)).forEach(i => { by[i.product_id] = num(by[i.product_id]) + num(i.qty); });
  return by;
}
const qtyOf = (lines, pid) => lines.filter(l => l.product_id === pid).reduce((s, l) => s + num(l.qty), 0);

export function saveReturn(db, ret, items) {
  if (!db.customers.some(c => c.id === ret.cust_id)) throw new Error("Choose the customer");
  if (!items?.length) throw new Error("Return has no items");
  const inv = ret.gas_invoice_id ? db.invoices.find(i => i.id === ret.gas_invoice_id) : null;
  if (ret.gas_invoice_id && (!inv || inv.status === "VOIDED" || inv.cust_id !== ret.cust_id)) throw new Error(`${ret.gas_invoice_id} is not an open or paid invoice of this customer`);
  const sold = inv ? db.invoice_items.filter(i => i.invoice_id === inv.id) : [], back = inv ? returnedQty(db, inv.id) : {};
  let total = 0, cost = 0;
  const rows = items.map(it => {
    const p = db.products.find(x => x.id === it.product_id), qty = num(it.qty), price = num(it.trade_price);
    if (!p) throw new Error("Choose a product on every line"); if (!(qty > 0) || price < 0) throw new Error(`Enter a valid quantity and price for ${p.name}`);
    if (inv) {
      const left = qtyOf(sold, p.id) - num(back[p.id]);
      if (qtyOf(items, p.id) > left) throw new Error(left > 0 ? `Only ${left} of ${p.name} can still be returned from ${inv.id}` : `${p.name} is not on ${inv.id}, or all of it was already returned`);
    }
    const unit_cost = ret.restocked && isStocked(p) ? soldAt(sold.filter(l => l.product_id === p.id)) || costOf(p) : 0;
    total += qty * price; cost += qty * unit_cost;
    return { return_id: ret.id, product_id: p.id, product_name: p.name, qty, trade_price: price, unit_cost };
  });
  if (!(total > 0)) throw new Error("The return has no value. Enter a price");
  if (ret.restocked) rows.forEach(r => { const p = db.products.find(x => x.id === r.product_id); if (!isStocked(p)) return; const at = moveStock(p, r.qty, r.unit_cost, { back: true }); cost += r.qty * (at - r.unit_cost); r.unit_cost = at; });   // with standard costs, what they are worth now
  // The customer gets back what they paid, tax included, so the tax on the sale is taken back with it: at the rates of
  // the invoice, or at today's when the return names none.
  if (inv ? inv.taxes : taxesOn()) {
    const { items: priced, ...sums } = taxDocument(rows.map(r => ({ product_id: r.product_id, qty: r.qty, rate: r.trade_price, tax_ids: inv && sold.find(l => l.product_id === r.product_id)?.tax_ids })), { taxes: inv ? inv.taxes : taxChoices("sales"), included: true, idsFor: i => (inv ? [] : usualTaxes("sales", i.product_id)) });
    rows.forEach((r, k) => { r.tax_ids = priced[k].tax_ids; }); Object.assign(ret, sums);
  }
  Object.assign(ret, { total: inv?.taxes ? roundMoney(total) : Math.round(total * 100) / 100, cost: Math.round(cost * 100) / 100, counted: true });
  if (inv?.total_fc != null) { Object.assign(ret, { currency: inv.currency, fx_rate: inv.fx_rate, total_fc: roundMoney(total / inv.fx_rate, inv.currency) }); inBooks(ret); }
  creditReturn(db, ret);
  db.returns.unshift(ret);
  settleInvoices(db, ret.allocations.map(a => a.ref));
  return rows;
}
const inBooks = ret => { ret.total = roundMoney(ret.total_fc * ret.fx_rate); if (ret.taxes) ret.net_total = roundMoney(ret.total - num(ret.tax_total)); };
// The rate of the invoice was corrected. The customer sent back the same value in their currency, which is now worth more
// or less in the books.
function atRate(db, ret, rate) {
  if (!(rate > 0) || rate === ret.fx_rate) return;
  const k = rate / ret.fx_rate, of = x => roundMoney(num(x) * k); ret.fx_rate = rate;
  if (ret.taxes) { ret.taxes = ret.taxes.map(t => ({ ...t, base: of(t.base), amount: of(t.amount) })); Object.assign(ret, { tax_total: roundMoney(ret.taxes.reduce((s, t) => s + t.amount, 0)), tax_claimed: roundMoney(ret.taxes.filter(t => t.claim).reduce((s, t) => s + t.amount, 0)), exempt_total: of(ret.exempt_total) }); }
  db.return_items.filter(i => i.return_id === ret.id).forEach(i => { i.trade_price = Math.round(i.trade_price * k * 1e4) / 1e4; });
  inBooks(ret);
}
// Divides the credit: its own invoice first, the rest like a payment on account.
export function creditReturn(db, ret) {
  if (ret.total_fc != null) {
    atRate(db, ret, num(db.invoices.find(i => i.id === ret.gas_invoice_id)?.fx_rate));
    const pay = creditOf(ret); allocateFc({ ...db, returns: db.returns.filter(r => r.id !== ret.id) }, pay);
    ret.allocations = pay.allocations; ret.credit = pay.amount; return;
  }
  const others = { ...db, returns: db.returns.filter(r => r.id !== ret.id) }, inv = others.invoices.find(i => i.id === ret.gas_invoice_id);
  const own = inv ? Math.min(ret.total, dueFor(inv, paidIndex(others, "Received").get(inv.id), creditOf(ret))) : 0;
  const first = own > 0 ? [{ ref: inv.id, amount: own }] : [];
  others.returns = [...others.returns, { ...ret, total: own, allocations: first, id: "own" }];
  ret.allocations = [...first, ...(ret.total > own ? allocate(others, creditOf({ ...ret, total: ret.total - own })) : [])];
}
export function removeReturn(db, id) {
  const ret = db.returns.find(r => r.id === id); if (!ret) return;
  if (ret.restocked) db.return_items.filter(i => i.return_id === id).forEach(i => { const p = db.products.find(x => x.id === i.product_id); if (isStocked(p)) moveStock(p, -num(i.qty), i.unit_cost); });
  db.returns = db.returns.filter(r => r.id !== id); db.return_items = db.return_items.filter(i => i.return_id !== id);
  settleInvoices(db, (ret.allocations || []).map(a => a.ref));
}

// An invoice with a return cannot change underneath it: voiding or deleting it would put the same goods back twice.
export function guardReturned(db, invoiceId, { header = {}, items, remove } = {}) {
  const list = returnsOf(db, invoiceId); if (!list.length) return;
  const names = list.map(returnNo).join(", "), inv = db.invoices.find(i => i.id === invoiceId);
  if (remove || header.status === "VOIDED") throw new Error(`${invoiceId} has a return (${names}). Delete the return first`);
  if (header.cust_id && header.cust_id !== inv?.cust_id) throw new Error(`${invoiceId} has a return (${names}), so its customer cannot change`);
  if (items?.length) Object.entries(returnedQty(db, invoiceId)).forEach(([pid, qty]) => { if (qtyOf(items, pid) < qty) throw new Error(`${qty} of a product on ${invoiceId} already came back (${names}), so the invoice cannot have fewer`); });
}
