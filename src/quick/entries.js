// Quick entries: one thing recorded in a hurry (a quotation, an invoice, a payment, a stock change, an expense), kept
// as a small description of what the person did. Applying an entry runs the same actions as the full screens, so the
// stock and payment rules hold. The same entry can be applied to any newer copy of the workspace, and only counts once.
// A later assistant can create the same entries: check them with `problemWith`, show them to the person, then add them.
import { getDb, sbPost } from "../data/mockApi.js";
import { withTaxes } from "../data/taxDocs.js";
import { taxDocument, taxesOn, totalLines } from "../lib/taxes.js";
import { CONFIG, todayStr, dayStr, roundMoney } from "../lib/config.js";
import { nextInvoiceId, startWith } from "../lib/settings.js";

export const KINDS = {
  quote:   { label: "Quotation", needs: "sales" },
  invoice: { label: "Invoice",   needs: "sales" },
  payment: { label: "Payment",   needs: "sales" },
  stock:   { label: "Stock",     needs: "stock" },
  expense: { label: "Expense",   needs: "finance" },
};
const KEEP = 500, KEEP_DATA = 100;             // how many applied entries a workspace remembers, and with their details

const num = v => Number(v) || 0;
const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);
const lineTotal = i => roundMoney(num(i.qty) * num(i.rate));
/**
 * Fixes the taxes the person sees on the form in the entry: `tax` is { taxes, included }, or null when the client has
 * not set taxes up. A rate that changes while the entry waits to be sent then cannot change what was agreed.
 */
export const withSeenTaxes = (d, book) => (book.tax === undefined ? d : { ...d, tax: book.tax, items: d.items.map(({ tax_ids, ...i }) => (book.tax ? { ...i, tax_ids: seenIds(i, book) } : i)) }); // eslint-disable-line no-unused-vars
const seenIds = (i, book) => { const own = book.products.find(p => p.id === i.product_id)?.tax_ids; return book.tax.taxes.filter(t => (own ? own.includes(t.id) : t.auto)).map(t => t.id); };
// The client's own taxes are part of the total, as on the full screens. An entry without `tax` takes the current ones.
const priced = (items, tax) => {
  const lines = items.map(i => ({ ...i, qty: num(i.qty), rate: num(i.rate) }));
  if (tax === undefined) return withTaxes("sales", lines);
  const totals = lines.map(i => ({ ...i, total: lineTotal(i) })), seen = tax || (taxesOn() && { taxes: [] });     // set up since: this one stays without
  return seen ? taxDocument(totals, seen) : { items: totals, total: roundMoney(totals.reduce((s, i) => s + i.total, 0)) };
};
export const linesTotal = d => priced(d.items, d.tax).total;
/** The lines under a form or a message: subtotal, each tax, total. */
export const totalsOf = d => { const doc = priced(d.items, d.tax); return doc.taxes?.length ? totalLines(doc, doc.items.reduce((s, i) => s + i.total, 0)) : [{ label: "Total", value: doc.total, strong: true }]; };
export const amountOf = e => (e.kind === "quote" || e.kind === "invoice" ? linesTotal(e.data) : e.kind === "stock" ? null : num(e.data.amount));

export function blankEntry(kind) {
  const date = todayStr();
  if (kind === "quote") return { party: null, date, valid_until: dayStr(Date.now() + 14 * 864e5), items: [{ product_id: "", name: "", qty: "1", rate: "" }], notes: "" };
  if (kind === "invoice") return { party: null, date, items: [{ product_id: "", name: "", qty: "1", rate: "" }], notes: "" };
  if (kind === "payment") return { type: "Received", party: null, date, amount: "", method: "Cash", notes: "" };
  if (kind === "stock") return { product_id: "", name: "", direction: "in", qty: "", reason: "", date };
  return { category: "", date, amount: "", notes: "" };
}

/** What is missing, in words for the person, or "" when the entry can be saved. */
export function problemWith(kind, d) {
  const above0 = v => Number.isFinite(Number(v)) && Number(v) > 0;
  if (["quote", "invoice", "payment"].includes(kind) && !d.party?.id && !norm(d.party?.name)) return d.type === "Made" ? "Choose the vendor" : "Choose the customer";
  if (kind === "quote" || kind === "invoice") {
    if (!d.items.length) return "Add at least one item";
    for (const i of d.items) {
      if (!norm(i.name)) return "Choose an item on every line";
      if (!above0(i.qty)) return `Enter the quantity of ${i.name}`;
      if (i.rate === "" || !(Number(i.rate) >= 0)) return `Enter the price of ${i.name}`;
    }
  }
  if (kind === "stock") { if (!d.product_id) return "Choose the product"; if (!above0(d.qty)) return "Enter the quantity"; }
  if (kind === "expense" && !d.category) return "Choose what it was for";
  if ((kind === "payment" || kind === "expense") && !(roundMoney(d.amount) > 0)) return "Enter the amount";
  return d.date ? "" : "Enter the date";
}

// The person may have typed a new customer's name with no connection, while a colleague added the same one.
async function customerFor(party, entry) {
  const db = getDb();
  if (party.id) { const c = db.customers.find(x => x.id === party.id); if (!c) throw new Error(`${party.name} is no longer in your customer list. Choose another customer.`); return c; }
  const known = db.customers.find(x => norm(x.name) === norm(party.name));
  if (known) return known;
  const customer = { id: `CUST-${entry.id.slice(0, 8)}`, name: party.name.trim(), mobile: party.mobile || "", open_bal: 0 };
  await sbPost("upsert_customer", { customer });
  return customer;
}

const APPLY = {
  async quote(e, d, ref) {
    const c = await customerFor(d.party, e);
    const items = d.items.map(i => ({ product_id: i.product_id, product_name: i.name.trim(), qty: num(i.qty), rate: num(i.rate), tax_ids: i.tax_ids }));
    const row = await sbPost("upsert", { table: "quotes", prefix: "QT", label: "Quotation", row: { ...(ref ? { id: ref } : {}), entry_id: e.id, date: d.date, valid_until: d.valid_until, cust_id: c.id, cust_name: c.name, ...priced(items, d.tax), notes: d.notes, status: "Draft", created_by: e.by } });
    return row.id;
  },
  async invoice(e, d, ref) {
    const c = await customerFor(d.party, e), db = getDb(), id = ref || nextInvoiceId(db.invoices);
    const items = d.items.map(i => ({ product_id: db.products.some(p => p.id === i.product_id) ? i.product_id : "", product_name: i.name.trim(), qty: num(i.qty), rate: num(i.rate), total: lineTotal(i), notes: "", tax_ids: i.tax_ids }));
    await sbPost("upsert_invoice", { invoice: { id, entry_id: e.id, date: d.date, cust_id: c.id, cust_name: c.name, status: "Unpaid", pay_terms: startWith("payTerms", "COD"), created_by: e.by, notes: d.notes, ...priced(items, d.tax) } });
    return id;
  },
  async payment(e, d) {
    const id = `PAY-${e.id}`, made = d.type === "Made";
    if (made && !getDb().vendors.some(v => v.id === d.party.id)) throw new Error(`${d.party.name} is no longer in your vendor list. Choose another vendor.`);
    const party = made ? d.party : await customerFor(d.party, e);
    await sbPost("upsert_payment", { payment: { id, date: d.date, type: made ? "Made" : "Received", party_id: party.id, amount: roundMoney(d.amount), method: d.method, notes: d.notes } });
    return id;
  },
  async stock(e, d) {
    if (!getDb().products.some(p => p.id === d.product_id)) throw new Error(`${d.name} is no longer in your product list.`);
    await sbPost("adjust_stock", { pid: d.product_id, delta: (d.direction === "out" ? -1 : 1) * num(d.qty), reason: d.reason });
    return d.product_id;
  },
  async expense(e, d) {
    const id = `EXP-${e.id}`;
    await sbPost("upsert_expense", { expense: { id, date: d.date, category: d.category, amount: roundMoney(d.amount), notes: d.notes, by: e.by } });
    return id;
  },
};

/** The number an entry already has in the open workspace, or null when it is not in there yet. */
export function appliedRef(id) {
  const db = getDb();
  return (db.quick_entries || []).find(x => x.id === id)?.ref ?? [...db.invoices, ...db.quotes].find(r => r.entry_id === id)?.id ?? db.payments.find(p => p.id === `PAY-${id}`)?.id ?? db.expenses.find(x => x.id === `EXP-${id}`)?.id ?? null;
}

/**
 * Puts an entry into the open workspace and returns its number. `version` is the saved version it will be part of.
 * `ref` keeps the number it was given before, when it is copied into another copy of the workspace.
 */
export async function applyEntry(entry, version, ref) {
  const had = appliedRef(entry.id);
  if (had) return had;
  // The business can still change its currency before its first entry. 500 rupees must not be saved as 500 dollars.
  if (entry.currency && entry.currency !== CONFIG.currency && entry.kind !== "stock") throw new Error(`You entered this in ${entry.currency}, but your books are now in ${CONFIG.currency}. Correct the amount and save it again.`);
  const problem = KINDS[entry.kind] ? problemWith(entry.kind, entry.data) : "This entry was made by a newer version of TradeDesk. Reload the page.";
  if (problem) throw new Error(problem);
  const got = await APPLY[entry.kind](entry, entry.data, ref), db = getDb();
  db.quick_entries = [{ id: entry.id, kind: entry.kind, at: entry.at, by: entry.by, ref: got, v: version, data: entry.data }, ...(db.quick_entries || [])]
    .slice(0, KEEP).map((x, i) => { if (i < KEEP_DATA) return x; const { data, ...rest } = x; return rest; });
  return got;
}

/** The entries behind every version after `version`, oldest first; null if anything else was saved in between. */
export function onlyEntriesSince(db, version, latest) {
  const added = (db.quick_entries || []).filter(e => e.v > version && e.v <= latest).reverse(), by = new Set(added.map(e => e.v));
  for (let v = version + 1; v <= latest; v++) if (!by.has(v)) return null;
  return added;
}
/** Whether the open workspace already uses this entry's number for something else. */
export const numberTaken = e => (e.kind === "invoice" ? getDb().invoices : e.kind === "quote" ? getDb().quotes : []).some(r => r.id === e.ref && r.entry_id !== e.id);

/** A short message to send to the customer. */
export function shareText(e, ref, company, money) {
  const d = e.data, head = `${KINDS[e.kind].label} ${ref} from ${company}`;
  return [head, `For: ${d.party.name}`, `Date: ${d.date}`, "", ...d.items.map(i => `${i.name}: ${i.qty} x ${money(i.rate)} = ${money(lineTotal(i))}`), "", ...totalsOf(d).map(l => `${l.label}: ${money(l.value)}`), d.valid_until && `Valid until: ${d.valid_until}`, d.notes].filter(x => x != null && x !== false).join("\n").trim();
}
