// In-memory replacement for the APT /api/supabase serverless function.
// Same action names and response shapes, no network, no environment variables.
// State lives in memory for the session and resets on reload.
import { buildSeed } from "./seed.js";
import { PROFILES } from "./profiles.js";
import { completeProduction, costInvoiceLines, costOut, invoiceFigures, invoiceLookup, issueMaterials, leftAfter, moveStock, purchaseFigures, purchaseLookup, receiveOrdered, stockSummary, syncInvoice, syncPurchase, undoInvoice, undoPurchase } from "./stockRules.js";
import { usualAccount } from "./bankRules.js";
import { creditReturn, guardReturned, removeReturn, returnsOf, saveReturn } from "./returnRules.js";
import { CONFIG, todayStr } from "../lib/config.js";
import { stepName } from "../lib/flows.js";
import { taxesOn } from "../lib/taxes.js";
import { creditOf, dueFcOn, dueOn, freeStuck, paidIndex, releasePayments, releaseVoided, removePayment, resettle, resettlePurchase, restoreVoided, savePayment, settledOn, settleInvoices, unusedFc, useCredit } from "./settleRules.js";

let DB = null;
let CURRENT_USER = { email: "admin@tradedesk.demo", displayName: "Demo Admin" };
let auditSeq = 100;
const listeners = new Set();

export function initDb(profileKey) {
  DB = buildSeed(PROFILES[profileKey] || PROFILES.distribution);
  DB._profile = profileKey;
  return DB;
}
// Tenant persistence: the whole in-memory database can be saved and restored as one JSON snapshot.
export function exportDb() { return DB ? JSON.parse(JSON.stringify(DB)) : null; }
export function loadDb(db, profileKey) { DB = JSON.parse(JSON.stringify(db)); DB._profile = profileKey; return DB; }
export function getDb() { if (!DB) initDb("distribution"); return DB; }
export function setCurrentUser(u) { CURRENT_USER = u; }
export function onDbChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => !again && listeners.forEach(fn => { try { fn(); } catch { /* ignore */ } });

const clone = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
// While an action runs again on newer data (lib/merge.js) it keeps the time, person and record ids of the first run.
let again = null, made = [];
const newUuid = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`);
const uuid = () => { const id = again?.ids.shift() || newUuid(); made.push(id); return id; };
const nowIso = () => again?.at || new Date().toISOString();
const sinceDays = d => new Date(Date.now() - d * 86400000).toISOString();

function log(action, detail) {
  const db = getDb();
  db.audit_log.unshift({ id: auditSeq++, at: nowIso(), user: again?.by || CURRENT_USER.email, action, detail });
  if (db.audit_log.length > 400) db.audit_log.length = 400;
}
const byId = (table, id) => getDb()[table].find(r => r.id === id);
function upsertRow(table, row, key = "id") {
  const db = getDb(); const i = db[table].findIndex(r => r[key] === row[key]);
  if (i >= 0) db[table][i] = { ...db[table][i], ...row }; else db[table].push(row);
  return i >= 0 ? "updated" : "inserted";
}
// One more than the highest number used. Counting rows instead would reuse a number after a deletion and overwrite that row.
function nextNumber(rows, prefix) {
  const used = rows.map(r => String(r.id)).filter(id => id.startsWith(`${prefix}-`)).map(id => id.slice(prefix.length + 1)).filter(n => /^\d{1,9}$/.test(n)).map(Number);
  return `${prefix}-${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
}
function removeRow(table, id, key = "id") { const db = getDb(); db[table] = db[table].filter(r => r[key] !== id); }

// An edit leaves out (undefined) what it does not change.
// Once a client has set taxes up, a new document without any says so. One from before that says nothing at all.
const noTaxes = () => (taxesOn() ? { taxes: [] } : {});
const given = row => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));

// Small artificial latency so loading states still render like the real system.
const wait = () => new Promise(r => setTimeout(r, 4 + Math.random() * 12));

const READS = new Set(["orders", "order_items", "stores", "riders", "locations", "products", "areas", "store_assignments", "rider_areas", "report_orders", "report_items", "app_settings", "push_subscriptions_count", "returns", "return_items", "customers", "vendors", "invoices", "invoice_items", "purchases", "purchase_items", "payments", "expenses", "rider_permissions", "rider_payment_collections", "list", "audit_log", "stock_summary"]);

// Every change to the records goes through here. A recorder (lib/merge.js) sees each one, and may adjust it first.
let recorder = null;
// Whether an action is running, and when the last one ended: one click often does several, and they belong together.
let running = 0, ended = 0;
export const lastAction = () => ({ running: running > 0, ended });
export function setRecorder(r, instead) { const had = recorder; if (instead === undefined || recorder === instead) recorder = r; return had; }
export async function sbPost(action, params = {}) {
  running++;
  try { await wait(); return recorder && !READS.has(action) ? recorder(action, params) : perform(action, params); } finally { running--; ended = Date.now(); }
}
/** Runs an action at once and says which record ids it made. `replay` holds the time, person and ids of an earlier run. */
export function performTracked(action, params, replay) {
  made = []; again = replay ? { ...replay, ids: [...replay.ids] } : null;
  try { return { out: perform(action, params), at: nowIso(), by: again?.by || CURRENT_USER.email, ids: made }; } finally { again = null; }
}

function perform(action, params) {
  const db = getDb();
  const storeMap = () => Object.fromEntries(db.stores.map(s => [s.id, { id: s.id, name: s.name, area: s.area, category: s.category }]));
  const profileMap = () => Object.fromEntries(db.profiles.map(p => [p.id, { id: p.id, full_name: p.full_name, mobile: p.mobile }]));
  const sortDesc = (rows, f) => [...rows].sort((a, b) => String(b[f] || "").localeCompare(String(a[f] || "")));
  let out;
  switch (action) {
    // ── Rider hub ──
    case "orders": { const sm = storeMap(), pm = profileMap(); out = sortDesc(db.orders, "created_at").slice(0, 500).map(o => ({ ...o, stores: sm[o.store_id] ?? null, profiles: pm[o.rider_id] ?? null })); break; }
    case "order_items": out = db.order_items.filter(i => i.order_id === params.order_id).map(({ product_id, product_name, quantity, total, trade_price }) => ({ product_id, product_name, quantity, total, trade_price })); break;
    case "stores": out = [...db.stores].sort((a, b) => (a.name || "").localeCompare(b.name || "")); break;
    case "riders": out = [...db.profiles].sort((a, b) => (a.full_name || "").localeCompare(b.full_name || "")); break;
    case "locations": out = sortDesc(db.rider_locations, "updated_at"); break;
    case "products": out = [...db.products].sort((a, b) => (a.category || "").localeCompare(b.category || "") || (a.name || "").localeCompare(b.name || "")); break;
    case "areas": out = [...db.areas].sort((a, b) => (a.city || "").localeCompare(b.city || "")); break;
    case "store_assignments": out = db.store_assignments; break;
    case "rider_areas": out = db.rider_areas; break;
    case "report_orders": { const s = sinceDays(Number(params.days) || 30); out = db.orders.filter(o => o.created_at >= s).map(({ id, rider_id, total_value, incentive, status, created_at, did, step_after }) => ({ id, rider_id, total_value, incentive, status, created_at, did, step_after })); break; }
    case "report_items": { const s = sinceDays(Number(params.days) || 30); const ids = new Set(db.orders.filter(o => o.created_at >= s).map(o => o.id)); out = db.order_items.filter(i => ids.has(i.order_id)).map(({ product_id, product_name, quantity, total }) => ({ product_id, product_name, quantity, total })); break; }
    case "app_settings": out = db.app_settings; break;
    case "upsert_setting": upsertRow("app_settings", { key: params.key, value: params.value, updated_at: nowIso() }, "key"); log("Setting updated", `${params.key} = ${params.value}`); out = null; break;
    case "push_subscriptions_count": out = db.push_subscriptions.length; break;
    case "update_order_status": { const o = byId("orders", params.id); if (o) Object.assign(o, params); log("Order status", `#${o?.order_no} → ${params.step_name || stepName("rider_order", params.status)}`); out = null; break; }
    case "update_store": { const { id, ...f } = params; const s = byId("stores", id); if (s) Object.assign(s, f); out = null; break; }
    case "delete_store": removeRow("stores", params.id); log("Store deleted", params.id); out = null; break;
    case "add_store": db.stores.push({ id: uuid(), created_at: nowIso(), ...params.store }); log("Store added", params.store?.name); out = null; break;
    case "update_rider": { const { id, ...f } = params; const r = byId("profiles", id); if (r) Object.assign(r, f); log("Rider updated", r?.full_name); out = null; break; }
    case "update_product": { const { id, ...f } = params; const p = byId("products", id); if (p) Object.assign(p, f); log("Product updated", p?.name); out = null; break; }
    case "insert_product": { const p = { id: params.product?.id || nextNumber(db.products, "P"), active: true, current_stock: 0, min_stock: 0, created_at: nowIso(), ...params.product }; db.products.push(p); log("Product added", p.name); out = p; break; }
    case "toggle_store_assignment": if (params.on) { if (!db.store_assignments.some(a => a.rider_id === params.rider_id && a.store_id === params.store_id)) db.store_assignments.push({ id: uuid(), rider_id: params.rider_id, store_id: params.store_id, created_at: nowIso() }); } else db.store_assignments = db.store_assignments.filter(a => !(a.rider_id === params.rider_id && a.store_id === params.store_id)); out = null; break;
    case "toggle_area_assignment": if (params.on) { if (!db.rider_areas.some(a => a.rider_id === params.rider_id && a.area_id === params.area_id)) db.rider_areas.push({ id: uuid(), rider_id: params.rider_id, area_id: params.area_id, created_at: nowIso() }); } else db.rider_areas = db.rider_areas.filter(a => !(a.rider_id === params.rider_id && a.area_id === params.area_id)); out = null; break;
    case "add_area": db.areas.push({ id: uuid(), created_at: nowIso(), ...params.area }); log("Area added", params.area?.name); out = null; break;
    case "returns": { const sm = storeMap(), pm = profileMap(); out = sortDesc(db.returns, "created_at").map(r => ({ ...r, stores: sm[r.store_id] ?? null, profiles: pm[r.rider_id] ?? null, cust_name: byId("customers", r.cust_id)?.name || sm[r.store_id]?.name || "" })); break; }
    case "return_items": out = db.return_items.filter(i => i.return_id === params.return_id); break;
    case "admin_create_return": {
      const { store_id, order_id, gas_invoice_id, reason, items, date, restocked = true } = params;
      const ret = { id: uuid(), return_no: Math.max(300, ...db.returns.map(r => r.return_no || 0)) + 1, date: date || todayStr(), cust_id: params.cust_id || byId("stores", store_id)?.gas_customer_id, store_id: store_id || null, order_id: order_id || null, gas_invoice_id: gas_invoice_id || null, reason, restocked, status: "Pending", gas_credit_id: null, rider_id: null, created_at: nowIso() };
      saveReturn(db, ret, items).forEach(r => db.return_items.push({ id: uuid(), ...r }));
      log("Return created", `#${ret.return_no} · ${ret.total}`); out = ret; break;
    }
    case "delete_return": removeReturn(db, params.id); log("Return deleted", params.id); out = null; break;
    case "update_return": { const { id, ...f } = params; const r = byId("returns", id); if (r) Object.assign(r, f); out = null; break; }

    // ── Financial ──
    case "customers": out = [...db.customers].sort((a, b) => (a.name || "").localeCompare(b.name || "")); break;
    case "upsert_customer": { const r = upsertRow("customers", given(params.customer)); log(r === "inserted" ? "Customer added" : "Customer updated", params.customer?.name); out = null; break; }
    case "delete_customer": removeRow("customers", params.id); log("Customer deleted", params.id); out = null; break;
    case "vendors": out = [...db.vendors].sort((a, b) => (a.name || "").localeCompare(b.name || "")); break;
    case "upsert_vendor": { const r = upsertRow("vendors", given(params.vendor)); log(r === "inserted" ? "Vendor added" : "Vendor updated", params.vendor?.name); out = null; break; }
    case "delete_vendor": removeRow("vendors", params.id); out = null; break;
    case "invoices": { let rows = sortDesc(db.invoices, "date"); if (params.days) { const s = sinceDays(Number(params.days)).slice(0, 10); rows = rows.filter(i => i.date >= s); } if (params.status) rows = rows.filter(i => i.status === params.status); if (params.cust_id) rows = rows.filter(i => i.cust_id === params.cust_id); if (params.limit) rows = rows.slice(0, Number(params.limit)); const look = invoiceLookup(db), paid = paidIndex(db, "Received"), foreign = x => { const { fc } = settledOn(db, "Received", x.id); return { paid_fc: fc, due_fc: dueFcOn(x, fc) }; }; out = rows.map(x => ({ ...x, ...invoiceFigures(x, look), paid: paid.get(x.id) || 0, due: dueOn(x, paid.get(x.id)), ...(x.total_fc != null ? foreign(x) : {}), returned: returnsOf(db, x.id).reduce((s, r) => s + r.total, 0) })); break; }
    case "invoice_items": out = db.invoice_items.filter(i => i.invoice_id === params.invoice_id); break;
    case "upsert_invoice": {
      const { items, ...rest } = params.invoice, header = given(rest);
      const existing = byId("invoices", header.id), before = { status: existing?.status, total: existing?.total }, wasVoid = before.status === "VOIDED";
      if (existing) guardReturned(db, header.id, { header, items });
      if (existing && header.currency !== undefined && (header.currency || null) !== (existing.currency || null) && paidIndex(db, "Received").get(header.id)) throw new Error(`${header.id} already has a payment, so its currency cannot change`);
      if (existing) Object.assign(existing, header); else db.invoices.unshift({ pdf_url: "", notes: "", moves_stock: true, ...noTaxes(), ...header });
      if (items?.length) {
        const previous = db.invoice_items.filter(i => i.invoice_id === header.id);
        const lines = items.map(it => ({ id: uuid(), ...it, invoice_id: header.id }));
        costInvoiceLines(db, lines, previous);
        db.invoice_items = [...db.invoice_items.filter(i => i.invoice_id !== header.id), ...lines];
      }
      syncInvoice(db, byId("invoices", header.id));
      const inv = byId("invoices", header.id);
      const foreign = inv.total_fc != null;
      if (foreign) resettle(db, inv, db.returns.filter(r => r.counted && (r.gas_invoice_id === inv.id || r.allocations?.some(a => a.ref === inv.id))), r => creditReturn(db, r));
      const credit = r => creditReturn(db, r), restored = wasVoid && inv.status !== "VOIDED";
      if (!foreign && inv.status === "VOIDED" && !wasVoid) releaseVoided(db, inv, credit, before);
      else if (!foreign && restored) restoreVoided(db, inv, credit);
      if (restored || (inv.status !== "Paid" && inv.status !== "VOIDED")) {
        if (!foreign) freeStuck(db, inv.cust_id, credit);
        if (!foreign) useCredit(db, "Received", inv.cust_id);
        db.returns.filter(r => r.counted && r.cust_id === inv.cust_id && (r.total_fc != null ? unusedFc(creditOf(r)) > 0 : r.total > (r.allocations || []).reduce((s, a) => s + a.amount, 0))).forEach(r => { creditReturn(db, r); settleInvoices(db, r.allocations.map(a => a.ref)); });
      }
      if (existing && !foreign && !header.status && paidIndex(db, "Received").get(header.id)) settleInvoices(db, [header.id]); // the total may have changed
      log(existing ? "Invoice updated" : "Invoice created", `${header.id}${header.status ? " · " + header.status : ""}`); out = null; break;
    }
    case "delete_invoice": { guardReturned(db, params.id, { remove: true }); const inv = byId("invoices", params.id); if (inv) undoInvoice(db, inv); removeRow("invoices", params.id); releasePayments(db, params.id); db.returns.filter(r => r.allocations?.some(a => a.ref === params.id)).forEach(r => { creditReturn(db, r); settleInvoices(db, r.allocations.map(a => a.ref)); }); db.invoice_items = db.invoice_items.filter(i => i.invoice_id !== params.id); log("Invoice deleted", params.id); out = null; break; }
    // Counts and corrections, and screens that move stock themselves. `ordered: true` means goods bought earlier have arrived.
    case "adjust_stock": {
      const p = byId("products", params.pid); if (!p) throw new Error("Product not found");
      const delta = Number(params.delta), billed = params.invoice_id && db.invoice_items.find(i => i.invoice_id === params.invoice_id && i.product_id === p.id)?.unit_cost;
      // Goods that were invoiced before they left go at the cost on the invoice.
      const unit_cost = delta < 0 ? Number(params.unit_cost) || billed || costOut(p, -delta) : undefined;
      if (params.ordered && delta > 0) receiveOrdered(db, p.id, delta, { purchaseId: params.purchase_id, unitCost: params.unit_cost });
      else { const at = moveStock(p, delta, params.unit_cost ?? billed, { back: !!params.back }); if (delta < 0 && billed) leftAfter(byId("invoices", params.invoice_id), -delta, billed, at); }
      log("Stock adjusted", `${p.name} ${delta >= 0 ? "+" : ""}${params.delta}${params.reason ? ` · ${params.reason}` : ""}`); emit(); return { success: true, stock: p.current_stock, unit_cost };
    }
    case "stock_summary": out = stockSummary(db); break;
    case "issue_materials": { const mo = byId("production_orders", params.id); if (!mo) throw new Error("Production order not found"); issueMaterials(db, mo); log("Materials issued", mo.id); out = mo; break; }
    case "complete_production": { const mo = byId("production_orders", params.id); if (!mo) throw new Error("Production order not found"); completeProduction(db, mo, params.scrap); log("Production completed", `${mo.id} · ${mo.produced} good`); out = mo; break; }
    case "purchases": { let rows = sortDesc(db.vendors_purchases, "date"); if (params.days) { const s = sinceDays(Number(params.days)).slice(0, 10); rows = rows.filter(i => i.date >= s); } if (params.vendor_id) rows = rows.filter(p => p.vendor_id === params.vendor_id); if (params.limit) rows = rows.slice(0, Number(params.limit)); const look = purchaseLookup(db), paid = paidIndex(db, "Made"), foreign = x => { const { fc } = settledOn(db, "Made", x.id); return { paid_fc: fc, due_fc: dueFcOn(x, fc) }; }; out = rows.map(x => ({ ...x, ...purchaseFigures(x, look), paid: paid.get(x.id) || 0, due: Math.max(0, x.total - (paid.get(x.id) || 0)), ...(x.total_fc != null ? foreign(x) : {}) })); break; }
    case "purchase_items": out = db.purchase_items.filter(i => i.purchase_id === params.purchase_id); break;
    case "upsert_purchase": {
      const { items, ...rest } = params.purchase, header = given(rest), old = byId("vendors_purchases", header.id), isNew = !old;
      if (old && header.currency !== undefined && (header.currency || null) !== (old.currency || null) && paidIndex(db, "Made").get(header.id)) throw new Error(`${header.id} already has a payment, so its currency cannot change`);
      const r = upsertRow("vendors_purchases", isNew ? { status: "Received", moves_stock: true, ...noTaxes(), ...header } : header);
      if (items?.length) { db.purchase_items = db.purchase_items.filter(i => i.purchase_id !== header.id); items.forEach(it => db.purchase_items.push({ id: uuid(), ...it, purchase_id: header.id })); }
      syncPurchase(db, byId("vendors_purchases", header.id));
      const pur = byId("vendors_purchases", header.id);
      if (pur.total_fc != null) resettlePurchase(db, pur); else useCredit(db, "Made", pur.vendor_id);
      log(r === "inserted" ? "Purchase created" : "Purchase updated", header.id); out = null; break;
    }
    case "delete_purchase": { const pur = byId("vendors_purchases", params.id); if (pur) undoPurchase(db, pur); removeRow("vendors_purchases", params.id); releasePayments(db, params.id); log("Purchase deleted", params.id); db.purchase_items = db.purchase_items.filter(i => i.purchase_id !== params.id); out = null; break; }
    case "payments": { let rows = sortDesc(db.payments, "date"); if (params.days) { const s = sinceDays(Number(params.days)).slice(0, 10); rows = rows.filter(i => i.date >= s); } if (params.type) rows = rows.filter(p => p.type === params.type); if (params.party_id) rows = rows.filter(p => p.party_id === params.party_id); out = params.limit ? rows.slice(0, Number(params.limit)) : rows; break; }
    case "upsert_payment": { const pay = { ...params.payment }; if (pay.type === "Paid") pay.type = "Made"; if (pay.account_id === undefined && !byId("payments", pay.id)) pay.account_id = usualAccount(db.bank_accounts, pay.amount_fc == null ? CONFIG.currency : pay.currency, pay.method); savePayment(db, pay); log("Payment recorded", `${pay.id} · ${pay.type} · ${pay.amount}`); out = null; break; }
    case "delete_payment": removePayment(db, params.id); log("Payment deleted", params.id); out = null; break;
    case "expenses": { let rows = sortDesc(db.expenses, "date"); if (params.days) { const s = sinceDays(Number(params.days)).slice(0, 10); rows = rows.filter(i => i.date >= s); } if (params.category) rows = rows.filter(e => e.category === params.category); out = params.limit ? rows.slice(0, Number(params.limit)) : rows; break; }
    case "upsert_expense": upsertRow("expenses", { by: again?.by || CURRENT_USER.email, ...(params.expense.account_id === undefined && ("account_id" in params.expense || !byId("expenses", params.expense.id)) ? { account_id: usualAccount(db.bank_accounts, params.expense.amount_fc == null ? CONFIG.currency : params.expense.currency) } : {}), ...given(params.expense) }); log("Expense saved", `${params.expense?.category} · ${params.expense?.amount}`); out = null; break;
    case "delete_expense": removeRow("expenses", params.id); log("Expense deleted", params.id); out = null; break;
    case "bulk_import_financial": { const counts = {}; ["customers", "vendors", "invoices", "payments", "expenses"].forEach(t => { (params[t] || []).forEach(r => upsertRow(t, r)); counts[t] = (params[t] || []).length; }); (params.purchases || []).forEach(r => upsertRow("vendors_purchases", r)); counts.purchases = (params.purchases || []).length; emit(); return { success: true, counts }; }
    case "merge_customers": {
      const snapshotGroups = [];
      for (const { keepId, mergeIds } of params.groups || []) {
        if (!keepId || !mergeIds?.length) continue;
        const mergedCustomers = db.customers.filter(c => mergeIds.includes(c.id));
        const invoiceChanges = db.invoices.filter(i => mergeIds.includes(i.cust_id)).map(i => ({ id: i.id, originalCustId: i.cust_id }));
        const paymentChanges = db.payments.filter(p => mergeIds.includes(p.party_id) && p.type === "Received").map(p => ({ id: p.id, originalPartyId: p.party_id }));
        db.invoices.forEach(i => { if (mergeIds.includes(i.cust_id)) i.cust_id = keepId; });
        db.payments.forEach(p => { if (mergeIds.includes(p.party_id) && p.type === "Received") p.party_id = keepId; });
        const returnChanges = db.returns.filter(r => mergeIds.includes(r.cust_id)).map(r => ({ id: r.id, originalCustId: r.cust_id }));
        db.returns.forEach(r => { if (mergeIds.includes(r.cust_id)) r.cust_id = keepId; });
        db.customers = db.customers.filter(c => !mergeIds.includes(c.id));
        snapshotGroups.push({ keepId, mergeIds, mergedCustomers: clone(mergedCustomers), invoiceChanges, paymentChanges, returnChanges });
      }
      log("Customers merged", `${snapshotGroups.length} group(s)`);
      out = { snapshot: { groups: snapshotGroups } }; break;
    }
    case "undo_merge_customers": {
      for (const g of params.groups || []) { (g.mergedCustomers || []).forEach(c => upsertRow("customers", c)); (g.invoiceChanges || []).forEach(ch => { const i = byId("invoices", ch.id); if (i) i.cust_id = ch.originalCustId; }); (g.paymentChanges || []).forEach(ch => { const p = byId("payments", ch.id); if (p) p.party_id = ch.originalPartyId; }); (g.returnChanges || []).forEach(ch => { const r = byId("returns", ch.id); if (r) r.cust_id = ch.originalCustId; }); }
      log("Merge undone", ""); out = null; break;
    }
    case "rider_permissions": out = db.rider_payment_permissions; break;
    case "set_rider_permission": upsertRow("rider_payment_permissions", { rider_id: params.rider_id, payment_collection_enabled: params.payment_collection_enabled, updated_at: nowIso() }, "rider_id"); log("Rider permission", `${params.rider_id.slice(0, 8)} collection ${params.payment_collection_enabled ? "on" : "off"}`); out = null; break;
    case "rider_payment_collections": { const om = Object.fromEntries(db.orders.map(o => [o.id, { id: o.id, order_no: o.order_no, total_value: o.total_value, store_id: o.store_id }])); const pm = profileMap(); out = sortDesc(db.order_payment_collections, "collected_at").slice(0, 500).map(c => ({ ...c, orders: om[c.order_id] ?? null, profiles: pm[c.rider_id] ?? null })); break; }

    // ── Generic table access for the TradeDesk extension modules ──
    case "list": { const t = db[params.table]; if (!t) throw new Error(`Unknown table: ${params.table}`); out = params.order ? sortDesc(t, params.order) : t; break; }
    case "upsert": { if (!db[params.table]) throw new Error(`Unknown table: ${params.table}`); const row = { ...params.row }; if (!row[params.key || "id"]) row[params.key || "id"] = params.prefix ? nextNumber(db[params.table], params.prefix) : uuid(); const r = upsertRow(params.table, row, params.key || "id"); log(`${params.label || params.table} ${r}`, row.name || row.id); out = row; break; }
    case "remove": { if (!db[params.table]) throw new Error(`Unknown table: ${params.table}`); removeRow(params.table, params.id, params.key || "id"); log(`${params.label || params.table} deleted`, params.id); out = null; break; }
    // The bank or cash account a payment or expense went through. Without an id: every one that has no account yet.
    case "set_account": {
      const open = r => { const a = r.account_id && byId("bank_accounts", r.account_id); return !a || (a.currency !== CONFIG.currency && a.currency !== r.currency); };
      const rows = params.id ? [...db.payments, ...db.expenses].filter(r => r.id === params.id) : [...db.payments, ...db.expenses].filter(open);
      rows.forEach(r => { r.account_id = params.account_id; });
      log("Bank account set", `${params.id || `${rows.length} entries`} · ${byId("bank_accounts", params.account_id)?.name || "none"}`); out = { count: rows.length }; break;
    }
    case "audit_log": out = db.audit_log; break;
    case "log": log(params.action, params.detail); out = null; break;
    default: throw new Error(`Unknown action: ${action}`);
  }
  if (!READS.has(action)) emit();
  return clone(out === null ? [] : out);
}
