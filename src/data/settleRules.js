// The rules for what is paid and what is still owed.
//
// A payment made against an invoice (or purchase) settles that one. A payment "on account" settles the oldest debt first:
// the opening balance, then the oldest open documents, and it remembers how it was divided (`allocations`). An invoice's
// status follows from what was paid on it. The exporter's vendor payments (they carry a `kind`) are divided by hand, in
// exporter/vendors.jsx.
//
// A customer's invoice (or a purchase) in a foreign currency is owed in that currency (`total_fc`, at the rate of its day, `fx_rate`), and
// is paid by payments in that same currency (`amount_fc`, at the rate of the day they were made). What a payment takes off an
// invoice is booked at the invoice's own rate, and the last one takes the exact rest, so a paid invoice is zero in both
// currencies. The difference with what the money was worth is the exchange gain or loss (bankRules.js).
import { roundMoney } from "../lib/config.js";
import { halfUnit } from "../lib/currency.js";

const num = x => Number(x) || 0;
const VOID = "VOIDED";
// Money in a foreign currency that is divided here, over what the party owes in that currency.
const isAutoFc = p => p.amount_fc != null && (p.type === "Received" || !p.kind);
// The documents a payment of this type settles, and whose they are.
const docsOf = (db, type) => (type === "Received" ? db.invoices : db.vendors_purchases);
const partyOf = d => d.cust_id || d.vendor_id || d.custId || d.vendorId;
const refsOf = p => (isAutoFc(p) ? p.allocations || [] : p.ref_id ? [{ ref: p.ref_id, amount: num(p.amount) }] : p.allocations || []);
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
  let amount = 0, fc = 0; const doc = docsOf(db, type).find(d => d.id === id);
  // A payment divided by hand takes off its own amount, or what it was booked at if it is in another currency.
  const byHand = p => (p.amount_fc != null && p.currency === doc?.currency ? num(p.amount_fc) : num(doc?.fx_rate) ? num(p.amount) / num(doc.fx_rate) : 0);
  settling(db).filter(p => p.type === type).forEach(p => refsOf(p).forEach(r => { if (r.ref === id) { amount += num(r.amount); fc += isAutoFc(p) ? num(r.fc) : byHand(p); } }));
  return { amount, fc };
}
export const dueFcOn = (doc, paidFc) => { const left = doc.status === VOID || doc.status === "Paid" ? 0 : num(doc.total_fc) - num(paidFc); return left < halfUnit(doc.currency) ? 0 : roundMoney(left, doc.currency); };
// Part of a foreign invoice, in the books: at the invoice's rate, or all that is left of it when this part closes it.
const booked = (doc, fc, before) => (fc >= num(doc.total_fc) - before.fc - halfUnit(doc.currency) ? Math.max(0, num(doc.total) - before.amount) : Math.min(num(doc.total) - before.amount, roundMoney(fc * num(doc.fx_rate))));

// Divides a payment over the party's documents in that currency: the named one first, then the oldest. What is left is
// money paid ahead, kept at the rate it came in at. Sets what the payment settled in the books (`amount`).
export function allocateFc(db, pay) {
  const others = { ...db, payments: db.payments.filter(p => p.id !== pay.id) }, out = [];
  let left = num(pay.amount_fc);
  docsOf(db, pay.type).filter(i => partyOf(i) === pay.party_id && i.total_fc != null && i.currency === pay.currency && i.status !== VOID)
    .sort((a, b) => (b.id === pay.ref_id) - (a.id === pay.ref_id) || String(a.date).localeCompare(String(b.date)) || String(a.id).localeCompare(String(b.id)))
    .forEach(d => {
      const before = settledOn(others, pay.type, d.id), open = num(d.total_fc) - before.fc;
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

// Divides a saved payment again. A document it was made against may have changed since: if it is now in another currency or
// another party's, the payment is simply money on account.
const again = (db, p) => { const inv = docsOf(db, p.type).find(i => i.id === p.ref_id); savePayment(db, { ...p, ref_id: inv && inv.total_fc != null && inv.currency === p.currency && partyOf(inv) === p.party_id ? p.ref_id : null }); };

// Money paid ahead in a currency settles the party's next document in it.
export function useCreditFc(db, inv, type = "Received") {
  db.payments.filter(p => isAutoFc(p) && p.type === type && p.party_id === partyOf(inv) && p.currency === inv.currency && unusedFc(p) >= halfUnit(p.currency)).sort(byDay).forEach(p => again(db, p));
}
// The amount, the rate or the status of a foreign invoice changed, so what settled it is worked out again: returns first
// (`returns`, each divided by `credit`), then the receipts. Voided, it settles nothing and its money is there for the next invoice.
export function resettle(db, inv, returns, credit) {
  const linked = db.payments.filter(p => isAutoFc(p) && p.type === "Received" && (p.ref_id === inv.id || refsOf(p).some(r => r.ref === inv.id))).sort(byDay), refs = list => list.flatMap(x => (x.allocations || []).map(r => r.ref)), touched = [inv.id, ...refs(linked), ...refs(returns)];
  if (inv.status !== VOID) inv.status = "Unpaid";
  [...linked, ...returns].forEach(x => { x.allocations = []; });
  returns.forEach(credit);
  linked.forEach(p => again(db, p));
  if (inv.status !== VOID) useCreditFc(db, inv);
  settleInvoices(db, [...touched, ...refs(returns)]);
}
/** The same for a purchase, which has no returns and no paid status. */
export function resettlePurchase(db, pur) {
  const linked = db.payments.filter(p => isAutoFc(p) && p.type === "Made" && (p.ref_id === pur.id || refsOf(p).some(r => r.ref === pur.id))).sort(byDay);
  linked.forEach(p => { p.allocations = []; });
  linked.forEach(p => again(db, p));
  if (pur.total_fc != null) useCreditFc(db, pur, "Made");
}
// Payments and documents only meet in one currency. Anything else would settle dollars with rupees one for one.
export function guardCurrency(db, pay) {
  if (pay.kind) return;
  if (pay.amount_fc != null && !(num(pay.amount_fc) > 0 && num(pay.fx_rate) > 0 && pay.currency)) throw new Error("Enter the amount paid and its exchange rate");
  const inv = pay.ref_id && docsOf(db, pay.type)?.find(i => i.id === pay.ref_id); if (!inv) return;
  if (inv.total_fc != null ? pay.amount_fc == null || pay.currency !== inv.currency : pay.amount_fc != null) throw new Error(`${inv.id} is in ${inv.total_fc != null ? inv.currency : "your own currency"}. Enter the payment in that currency`);
}
/** What is owed per currency, by a customer (`invoices`) or to a vendor (their purchases, with type "Made"). `rest` is the
 * part in the books' own currency, out of the whole `balance`. */
export function owedByCurrency({ invoices, payments, returns = [], custId, balance, type = "Received" }) {
  const by = {}, at = c => (by[c] ||= { currency: c, fc: 0, base: 0 });
  invoices.filter(i => partyOf(i) === custId && i.total_fc != null).forEach(i => { const e = at(i.currency); e.fc += num(i.due_fc); e.base += num(i.due); });
  [...payments, ...returns.filter(r => r.counted).map(creditOf)].filter(p => isAutoFc(p) && p.type === type && p.party_id === custId).forEach(p => { const e = at(p.currency); e.fc -= unusedFc(p); e.base -= num(p.amount) - refsOf(p).reduce((s, r) => s + num(r.amount), 0); });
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
  if (isAutoFc(row)) allocateFc(db, row); else if (row.ref_id || isForeign(row)) delete row.allocations; else row.allocations = allocate(db, row);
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

// A voided invoice in the books' own currency gives its money back: to the customer's other invoices, or it waits for the next
// one. `void_was` on the invoice remembers what had settled it, so undoing the void puts it back. (Foreign invoices: resettle.)
// `was` is the invoice before the void, and `credit` divides a return again (returnRules.js).
export function releaseVoided(db, inv, credit, was = {}) {
  const paid = num(paidIndex(db, "Received").get(inv.id)), tied = x => refsOf(x).some(r => r.ref === inv.id), payments = db.payments.filter(tied), returns = db.returns.filter(tied);
  if (!payments.length && !returns.length) return;
  inv.void_was = { paid, by_hand: was.status === "Paid" && paid < num(was.total) - 0.5, payments: payments.map(p => ({ id: p.id, named: p.ref_id === inv.id })), returns: returns.map(r => r.id) };
  payments.forEach(p => savePayment(db, { ...p, ref_id: null }));
  returns.forEach(r => { credit(r); settleInvoices(db, r.allocations.map(a => a.ref)); });
}
export function restoreVoided(db, inv, credit) {
  const was = inv.void_was; if (!was) return;   // marked paid without a payment: it stays as it was
  delete inv.void_was; inv.status = "Unpaid";
  // Payments that were given to another invoice by hand since then stay there.
  const back = was.payments.map(w => ({ ...w, p: db.payments.find(p => p.id === w.id) })).filter(({ p }) => p && !p.ref_id && p.party_id === partyOf(inv)).sort((a, b) => byDay(a.p, b.p));
  back.forEach(({ p, named }) => savePayment(db, { ...p, ref_id: named ? inv.id : null }));
  db.returns.filter(r => was.returns.includes(r.id) && r.counted).forEach(r => { const before = (r.allocations || []).map(a => a.ref); credit(r); settleInvoices(db, [...before, ...r.allocations.map(a => a.ref)]); });
  if (was.by_hand && num(paidIndex(db, "Received").get(inv.id)) >= was.paid - 0.5) inv.status = "Paid";
}
/** Money still tied to an invoice that was voided before this rule existed. */
export function freeStuck(db, partyId, credit) {
  db.invoices.filter(i => i.status === VOID && i.total_fc == null && partyOf(i) === partyId && !i.void_was).forEach(i => releaseVoided(db, i, credit));
}

// What each customer (or vendor) owes: opening balance + documents - returns - payments.
export function balances({ parties, documents, payments, returns = [], type, docParty }) {
  const by = new Map(parties.map(p => [p.id, { party: p, billed: 0, paid: 0, opening: num(p.openBal) }]));
  documents.forEach(d => { const r = by.get(d[docParty]); if (r && d.status !== VOID) r.billed += num(d.total); });
  returns.forEach(x => { const r = x.counted && by.get(x.cust_id); if (r) r.billed -= num(x.credit ?? x.total); });
  payments.forEach(p => { const r = p.type === type && by.get(p.partyId); if (r) r.paid += num(p.amount); });
  return [...by.values()].map(r => ({ ...r, balance: r.opening + r.billed - r.paid })).filter(r => r.billed > 0 || Math.abs(r.balance) > 0.005);
}
