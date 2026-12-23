// The rules for what is paid and what is still owed.
//
// A payment made against an invoice (or purchase) settles that one. A payment "on account" settles the oldest debt first:
// the opening balance, then the oldest open documents, and it remembers how it was divided (`allocations`). An invoice's
// status follows from what was paid on it. Foreign-currency vendor invoices settle in exporter/vendors.jsx instead.

const num = x => Number(x) || 0;
const VOID = "VOIDED";
const refsOf = p => (p.ref_id ? [{ ref: p.ref_id, amount: num(p.amount) }] : p.allocations || []);
const isForeign = x => x.total_fc != null || x.amount_fc != null || !!x.kind;

// A customer's return settles debt just like money received does (returnRules.js), but it is not money.
export const creditOf = r => ({ id: `return:${r.id}`, type: "Received", party_id: r.cust_id, amount: num(r.total), allocations: r.allocations });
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

export function allocate(db, pay) {
  if (pay.ref_id || isForeign(pay)) return [];
  const customer = pay.type === "Received", others = { payments: settling(db).filter(p => p.id !== pay.id) };
  const party = (customer ? db.customers : db.vendors).find(x => x.id === pay.party_id);
  const spentOnOpening = others.payments.filter(p => p.type === pay.type && p.party_id === pay.party_id && !p.ref_id && !isForeign(p))
    .reduce((s, p) => s + num(p.amount) - refsOf(p).reduce((a, r) => a + num(r.amount), 0), 0);
  let left = num(pay.amount) - Math.max(0, Math.min(num(pay.amount), num(party?.open_bal) - spentOnOpening));
  const paid = paidIndex(others, pay.type), out = [];
  const docs = (customer ? db.invoices.filter(i => i.cust_id === pay.party_id) : db.vendors_purchases.filter(p => p.vendor_id === pay.party_id && !isForeign(p)))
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
  const paid = paidIndex(db, "Received");
  new Set(ids).forEach(id => {
    const inv = db.invoices.find(i => i.id === id); if (!inv || inv.status === VOID) return;
    const got = num(paid.get(id));
    inv.status = got <= 0 ? "Unpaid" : got >= num(inv.total) - 0.5 ? "Paid" : "Partial";
  });
}
export function savePayment(db, pay) {
  const old = db.payments.find(p => p.id === pay.id), before = old ? refsOf(old).map(r => r.ref) : [];
  const row = { ...old, ...pay };
  if (row.ref_id || isForeign(row)) delete row.allocations; else row.allocations = allocate(db, row);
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
  db.payments.filter(p => refsOf(p).some(r => r.ref === ref)).forEach(p => savePayment(db, { ...p, ref_id: null }));
}

// What each customer (or vendor) owes: opening balance + documents - returns - payments.
export function balances({ parties, documents, payments, returns = [], type, docParty }) {
  const by = new Map(parties.map(p => [p.id, { party: p, billed: 0, paid: 0, opening: num(p.openBal) }]));
  documents.forEach(d => { const r = by.get(d[docParty]); if (r && d.status !== VOID) r.billed += num(d.total); });
  returns.forEach(x => { const r = x.counted && by.get(x.cust_id); if (r) r.billed -= num(x.total); });
  payments.forEach(p => { const r = p.type === type && by.get(p.partyId); if (r) r.paid += num(p.amount); });
  return [...by.values()].map(r => ({ ...r, balance: r.opening + r.billed - r.paid })).filter(r => r.billed > 0 || Math.abs(r.balance) > 0.005);
}
