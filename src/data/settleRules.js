// The rules for what is paid and what is still owed.
//
// A payment made against an invoice (or purchase) settles that one. A payment "on account" settles the oldest debt first:
// the opening balance, then the oldest open documents, and it remembers how it was divided (`allocations`). An invoice's
// status follows from what was paid on it. Foreign-currency vendor invoices settle in exporter/vendors.jsx instead.
//
// A customer's invoice in a foreign currency is owed in that currency (`total_fc`, at the rate of its day, `fx_rate`), and
// is paid by receipts in that same currency (`amount_fc`, at the rate the money came in at). What a receipt takes off an
// invoice is booked at the invoice's own rate, and the last one takes the exact rest, so a paid invoice is zero in both
// currencies. The difference with what came in is the exchange gain or loss (bankRules.js).
import { roundMoney } from "../lib/config.js";
import { halfUnit } from "../lib/currency.js";

const num = x => Number(x) || 0;
const VOID = "VOIDED";
// Money from a customer in a foreign currency.
const isReceiptFc = p => p.type === "Received" && p.amount_fc != null;
const refsOf = p => (isReceiptFc(p) ? p.allocations || [] : p.ref_id ? [{ ref: p.ref_id, amount: num(p.amount) }] : p.allocations || []);
const isForeign = x => x.total_fc != null || x.amount_fc != null || !!x.kind;

// A customer's return settles debt just like money received does (returnRules.js), but it is not money.
// Goods sent back on a foreign invoice are credited in its currency (`total_fc`), so only invoices in it can use the credit.
export const creditOf = r => ({ id: `return:${r.id}`, type: "Received", party_id: r.cust_id, amount: num(r.credit ?? r.total), allocations: r.allocations, ...(r.total_fc != null ? { ref_id: r.gas_invoice_id, currency: r.currency, amount_fc: r.total_fc, fx_rate: r.fx_rate } : {}) });
const credits = db => (db.returns || []).filter(r => r.counted).map(creditOf);
const settling = db => [...db.payments, ...credits(db)];

// How much was paid on each document, by its number. `type` is "Received" (customers) or "Made" (vendors).
export function paidIndex(db, type) {
  const m = new Map();
  settling(db).filter(p => p.type === type).forEach(p => refsOf(p).forEach(r => m.set(r.ref, (m.get(r.ref) || 0) + num(r.amount))));
  return m;
}
// An invoice marked paid counts as settled, even if it was marked before payments were recorded for it.
export const dueOn = (doc, paid) => (doc.status === VOID || doc.status === "Paid" ? 0 : Math.max(0, num(doc.total) - num(paid)));

// The same for a payment being divided again: an invoice that is only "Paid" because of this payment is open to it.
export const dueFor = (doc, paid, pay) => (doc.status === "Paid" && refsOf(pay).some(r => r.ref === doc.id) ? Math.max(0, num(doc.total) - num(paid)) : dueOn(doc, paid));

// ── Foreign currency ──
/** What was settled on a document, in the books and in its own currency. */
export function settledOn(db, type, id) {
  let amount = 0, fc = 0;
  settling(db).filter(p => p.type === type).forEach(p => refsOf(p).forEach(r => { if (r.ref === id) { amount += num(r.amount); fc += num(r.fc); } }));
  return { amount, fc };
}
export const dueFcOn = (doc, paidFc) => { const left = doc.status === VOID || doc.status === "Paid" ? 0 : num(doc.total_fc) - num(paidFc); return left < halfUnit(doc.currency) ? 0 : roundMoney(left, doc.currency); };
// Part of a foreign invoice, in the books: at the invoice's rate, or all that is left of it when this part closes it.
const booked = (doc, fc, before) => (fc >= num(doc.total_fc) - before.fc - halfUnit(doc.currency) ? Math.max(0, num(doc.total) - before.amount) : Math.min(num(doc.total) - before.amount, roundMoney(fc * num(doc.fx_rate))));

// Divides a receipt over the customer's invoices in that currency: the named one first, then the oldest. What is left is
// money paid ahead, kept at the rate it came in at. Sets what the receipt settled in the books (`amount`).
export function allocateFc(db, pay) {
  const others = { ...db, payments: db.payments.filter(p => p.id !== pay.id) }, out = [];
  let left = num(pay.amount_fc);
  db.invoices.filter(i => i.cust_id === pay.party_id && i.total_fc != null && i.currency === pay.currency && i.status !== VOID)
    .sort((a, b) => (b.id === pay.ref_id) - (a.id === pay.ref_id) || String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)))
    .forEach(d => {
      const before = settledOn(others, "Received", d.id), open = num(d.total_fc) - before.fc;
      if (left < halfUnit(pay.currency) || open < halfUnit(pay.currency)) return;
      const fc = roundMoney(Math.min(left, open), pay.currency);
      out.push({ ref: d.id, fc, amount: booked(d, fc, before) }); left -= fc;
    });
  if (left < halfUnit(pay.currency)) left = 0;
  pay.allocations = out;
  pay.amount = out.reduce((s, r) => s + r.amount, 0) + roundMoney(left * num(pay.fx_rate));
}
export const unusedFc = p => Math.max(0, num(p.amount_fc) - refsOf(p).reduce((s, r) => s + num(r.fc), 0));
const byDay = (a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id));

// Divides a saved receipt again. An invoice it was made against may have changed since: if it is now in another currency or
// another customer's, the receipt is simply money from this customer.
const again = (db, p) => { const inv = db.invoices.find(i => i.id === p.ref_id); savePayment(db, { ...p, ref_id: inv && inv.total_fc != null && inv.currency === p.currency && inv.cust_id === p.party_id ? p.ref_id : null }); };

// Money paid ahead in a currency settles the customer's next invoice in it.
export function useCreditFc(db, inv) {
  db.payments.filter(p => isReceiptFc(p) && p.party_id === inv.cust_id && p.currency === inv.currency && unusedFc(p) >= halfUnit(p.currency)).sort(byDay).forEach(p => again(db, p));
}
// The amount, the rate or the status of a foreign invoice changed, so what settled it is worked out again: returns first
// (`returns`, each divided by `credit`), then the receipts. Voided, it settles nothing and its money is there for the next invoice.
export function resettle(db, inv, returns, credit) {
  const linked = db.payments.filter(p => isReceiptFc(p) && (p.ref_id === inv.id || refsOf(p).some(r => r.ref === inv.id))).sort(byDay), refs = list => list.flatMap(x => (x.allocations || []).map(r => r.ref)), touched = [inv.id, ...refs(linked), ...refs(returns)];
  if (inv.status !== VOID) inv.status = "Unpaid";
  [...linked, ...returns].forEach(x => { x.allocations = []; });
  returns.forEach(credit);
  linked.forEach(p => again(db, p));
  if (inv.status !== VOID) useCreditFc(db, inv);
  settleInvoices(db, [...touched, ...refs(returns)]);
}
// Receipts and invoices only meet in one currency. Anything else would settle dollars with rupees one for one.
export function guardCurrency(db, pay) {
  if (pay.type !== "Received") return;
  if (pay.amount_fc != null && !(num(pay.amount_fc) > 0 && num(pay.fx_rate) > 0 && pay.currency)) throw new Error("Enter the amount received and its exchange rate");
  const inv = pay.ref_id && db.invoices.find(i => i.id === pay.ref_id); if (!inv) return;
  if (inv.total_fc != null ? pay.amount_fc == null || pay.currency !== inv.currency : pay.amount_fc != null) throw new Error(`${inv.id} is in ${inv.total_fc != null ? inv.currency : "your own currency"}. Enter the payment in that currency`);
}
/** What a customer owes per currency: `rest` is the part in the books' own currency, out of their whole `balance`. */
export function owedByCurrency({ invoices, payments, returns = [], custId, balance }) {
  const by = {}, at = c => (by[c] ||= { currency: c, fc: 0, base: 0 });
  invoices.filter(i => i.cust_id === custId && i.total_fc != null).forEach(i => { const e = at(i.currency); e.fc += num(i.due_fc); e.base += num(i.due); });
  [...payments, ...returns.filter(r => r.counted).map(creditOf)].filter(p => isReceiptFc(p) && p.party_id === custId).forEach(p => { const e = at(p.currency); e.fc -= unusedFc(p); e.base -= num(p.amount) - refsOf(p).reduce((s, r) => s + num(r.amount), 0); });
  const foreign = Object.values(by).filter(e => Math.abs(e.fc) >= halfUnit(e.currency));
  return { foreign, rest: num(balance) - Object.values(by).reduce((s, e) => s + e.base, 0) };
}

export function allocate(db, pay) {
  if (pay.ref_id || isForeign(pay)) return [];
  const customer = pay.type === "Received", others = { payments: settling(db).filter(p => p.id !== pay.id) };
  const party = (customer ? db.customers : db.vendors).find(x => x.id === pay.party_id);
  const spentOnOpening = others.payments.filter(p => p.type === pay.type && p.party_id === pay.party_id && !p.ref_id && !isForeign(p))
    .reduce((s, p) => s + num(p.amount) - refsOf(p).reduce((a, r) => a + num(r.amount), 0), 0);
  let left = num(pay.amount) - Math.max(0, Math.min(num(pay.amount), num(party?.open_bal) - spentOnOpening));
  const paid = paidIndex(others, pay.type), out = [];
  const docs = (customer ? db.invoices.filter(i => i.cust_id === pay.party_id && !isForeign(i)) : db.vendors_purchases.filter(p => p.vendor_id === pay.party_id && !isForeign(p)))
    .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)));
  for (const d of docs) {
    if (left <= 0) break;
    const take = Math.min(left, customer ? dueFor(d, paid.get(d.id), pay) : Math.max(0, num(d.total) - num(paid.get(d.id)))); if (!(take > 0)) continue;
    out.push({ ref: d.id, amount: take }); left -= take;
  }
  return out;
}

// Sets the status of invoices whose payments changed.
export function settleInvoices(db, ids) {
  const paid = paidIndex(db, "Received");   // a foreign invoice is paid when nothing is left in its own currency
  new Set(ids).forEach(id => {
    const inv = db.invoices.find(i => i.id === id); if (!inv || inv.status === VOID) return;
    if (inv.total_fc != null) { const { fc } = settledOn(db, "Received", id); inv.status = fc < halfUnit(inv.currency) ? "Unpaid" : fc > num(inv.total_fc) - halfUnit(inv.currency) ? "Paid" : "Partial"; return; }
    const got = num(paid.get(id));
    inv.status = got <= 0 ? "Unpaid" : got >= num(inv.total) - 0.5 ? "Paid" : "Partial";
  });
}
export function savePayment(db, pay) {
  const old = db.payments.find(p => p.id === pay.id), before = old ? refsOf(old).map(r => r.ref) : [];
  const row = { ...old, ...pay };
  guardCurrency(db, row);
  if (isReceiptFc(row)) allocateFc(db, row); else if (row.ref_id || isForeign(row)) delete row.allocations; else row.allocations = allocate(db, row);
  if (old) db.payments[db.payments.indexOf(old)] = row; else db.payments.push(row);
  if (row.type === "Received") settleInvoices(db, [...before, ...refsOf(row).map(r => r.ref)]);
}
export function removePayment(db, id) {
  const old = db.payments.find(p => p.id === id); if (!old) return;
  db.payments = db.payments.filter(p => p.id !== id);
  if (old.type === "Received") settleInvoices(db, refsOf(old).map(r => r.ref));
}

// Money a customer (or vendor) paid ahead settles their next document by itself. Nothing changes if all of it is in use.
const unusedOf = p => num(p.amount) - refsOf(p).reduce((s, r) => s + num(r.amount), 0);
export function hasCredit(db, type, partyId) {
  const party = (type === "Received" ? db.customers : db.vendors).find(x => x.id === partyId);
  return settling(db).filter(p => p.type === type && p.party_id === partyId && !p.ref_id && !isForeign(p)).reduce((s, p) => s + unusedOf(p), 0) > num(party?.open_bal) + 0.005;
}
export function useCredit(db, type, partyId) {
  if (!hasCredit(db, type, partyId)) return;
  db.payments.filter(p => p.type === type && p.party_id === partyId && !p.ref_id && !isForeign(p) && unusedOf(p) > 0).sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(p => savePayment(db, p));
}

// The document is gone but the money is still there, so its payments go to whatever else that party owes. Left pointing at
// the deleted number, they would settle a later document that is given the same number.
export function releasePayments(db, ref) {
  db.payments.filter(p => p.ref_id === ref || refsOf(p).some(r => r.ref === ref)).forEach(p => savePayment(db, { ...p, ref_id: null }));
}

// What each customer (or vendor) owes: opening balance + documents - returns - payments.
export function balances({ parties, documents, payments, returns = [], type, docParty }) {
  const by = new Map(parties.map(p => [p.id, { party: p, billed: 0, paid: 0, opening: num(p.openBal) }]));
  documents.forEach(d => { const r = by.get(d[docParty]); if (r && d.status !== VOID) r.billed += num(d.total); });
  returns.forEach(x => { const r = x.counted && by.get(x.cust_id); if (r) r.billed -= num(x.credit ?? x.total); });
  payments.forEach(p => { const r = p.type === type && by.get(p.partyId); if (r) r.paid += num(p.amount); });
  return [...by.values()].map(r => ({ ...r, balance: r.opening + r.billed - r.paid })).filter(r => r.billed > 0 || Math.abs(r.balance) > 0.005);
}
