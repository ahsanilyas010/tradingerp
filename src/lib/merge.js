// Puts changes that are not saved yet into a newer copy of the workspace, so two people can work at the same time.
// Every change runs through sbPost, so we remember those actions and run them again on what the colleague saved. Stock,
// payments and invoice status are worked out again by the same rules. Only what the person really changed counts:
//  - different records: both changes are kept;
//  - one customer, vendor or product: different fields are both kept. For the same field the colleague's value stays, and
//    a note offers "Use mine";
//  - one document or order (everything else): ours is left out, and a note asks the person to check it and do it again;
//  - the same number given to two new records: ours gets the next free number, and a note says so;
//  - a click that changed several records counts as one: when one of them clashes, or its step was already done (an order
//    dispatched twice), everything that click did is left out, and a note says so;
//  - records that belong together stay together: see `usedBy`, `usesOf` and `owed`.
import { exportDb, getDb, loadDb, performTracked } from "../data/mockApi.js";
import { halfUnit } from "./currency.js";
import { dueFcOn, dueOn, paidIndex, settledOn } from "../data/settleRules.js";

const clone = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
// The database gives the fields of a record back in another order, so the order never counts.
const sorted = v => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, sorted(v[k])])) : v);
export const canonical = v => JSON.stringify(sorted(v ?? null));
const same = (a, b) => (a !== null && typeof a === "object") || (b !== null && typeof b === "object") ? canonical(a ?? "") === canonical(b ?? "") : String(a ?? "") === String(b ?? "");
const STEPS = new Set(["status", "stage"]);
// Running totals: both people's additions count.
const COUNTERS = { products: ["current_stock"], loyalty: ["points", "visits"], projects: ["hours_logged"], tooling: ["shots", "life_shots"] };
// Worked out or stamped by the app, never typed by a person.
const DERIVED = new Set(["allocations", "stock_out", "stock_in", "price_gap", "arrived", "cost_gap", "cost_gaps", "void_was", "material_value", "return_no", "last_visit", "updated_at", "created_at"]);
// What a payment in a foreign currency takes off in the books follows from what it settled (settleRules.js), unless it is divided by hand.
const isDerived = (table, f, row) => DERIVED.has(f) || (table === "payments" && f === "amount" && row?.amount_fc != null && !row.kind);
// Simple cards, where two people can each correct something. Money, stock and steps depend on the whole of any other record.
const CARDS = new Set(["customers", "vendors", "products", "stores", "profiles", "areas", "app_settings", "fx_rates"]);

const inside = (table, field, more = {}) => ({ table, key: "id", row: p => p[field] || {}, wrap: row => ({ [field]: row }), ...more });
const flat = (table, key = "id") => ({ table, key, row: p => p, wrap: row => row });
const EDITS = {
  upsert_customer: inside("customers", "customer"), upsert_vendor: inside("vendors", "vendor"), upsert_payment: inside("payments", "payment"), upsert_expense: inside("expenses", "expense"),
  upsert_invoice: inside("invoices", "invoice", { lines: ["invoice_items", "invoice_id"] }), upsert_purchase: inside("vendors_purchases", "purchase", { lines: ["purchase_items", "purchase_id"] }),
  insert_product: inside("products", "product"), update_product: flat("products"), update_store: flat("stores"), update_rider: flat("profiles"), update_return: flat("returns"), update_order_status: flat("orders"),
  upsert_setting: flat("app_settings", "key"), set_rider_permission: flat("rider_payment_permissions", "rider_id"),
};
const DELETES = { delete_customer: "customers", delete_vendor: "vendors", delete_invoice: "invoices", delete_purchase: "vendors_purchases", delete_payment: "payments", delete_expense: "expenses", delete_return: "returns", delete_store: "stores" };

function targetOf(action, p) {
  if (action === "upsert") return { table: p.table, key: p.key || "id", row: x => x.row || {}, wrap: row => ({ ...p, row }) };
  if (action === "remove") return { table: p.table, key: p.key || "id", id: p.id, gone: true };
  if (DELETES[action]) return { table: DELETES[action], key: "id", id: p.id, gone: true };
  return EDITS[action] || null;
}
const NOT_TYPED = new Set(["id", "invoice_id", "purchase_id", "cost", "unit_cost", "net", "gross", "cost_total"]);
const linesEq = (a, b) => same((a || []).map(lineOf), (b || []).map(lineOf));
const lineOf = l => Object.entries(l).filter(([k, v]) => !NOT_TYPED.has(k) && v != null && v !== "").map(([k, v]) => `${k}=${v}`).sort();
/** The record an action is about, as it stands in `db`, with its lines; null when it does not exist. */
export function recordIn(db, action, params) {
  const t = targetOf(action, params); if (!t || !Array.isArray(db[t.table])) return null;
  const id = t.gone ? t.id : t.row(params)[t.key]; if (id === undefined || id === "") return null;
  const found = db[t.table].find(r => r[t.key] === id); if (!found) return null;
  return clone(t.lines ? { ...found, items: db[t.lines[0]].filter(i => i[t.lines[1]] === id) } : found);
}

const label = (row, id) => [...new Set([row?.name || row?.cust_name || row?.vendor_name || row?.product_name || row?.category, id])].filter(Boolean).join(" · ");
const isNumbered = id => typeof id === "string" && /^[A-Za-z][\w/-]*?\d+$/.test(id) && !/\d{4}-\d\d-\d\d$/.test(id);
function nextFree(rows, key, id) {
  const [, head, digits] = id.match(/^(.*?)(\d+)$/), used = new Set(rows.map(r => r[key]));
  for (let n = BigInt(digits) + 1n; ; n++) { const next = head + String(n).padStart(digits.length, "0"); if (!used.has(next)) return next; }
}
const isLink = k => /_ids?$|Ids?$|^pid$|^invoiced$|(^|_)ref$/.test(k);
// Follows records that got another number: the record itself, links to it, and the notes the app writes ("Payment for
// INV-1000"). What a person typed elsewhere, such as a vendor's own invoice number, stays as it is.
const isNote = k => ["notes", "reason", "product_name"].includes(k);
export function renamed(x, names, key = "id") {
  if (!names.size) return x;
  if (typeof x === "string") return key === "id" || isLink(key) ? names.get(x) ?? x : isNote(key) ? x.replace(/[A-Za-z]\w*-[\w/-]*\d/g, w => names.get(w) ?? w) : x;
  if (Array.isArray(x)) return x.map(v => renamed(v, names, key));
  return x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, renamed(v, names, k)])) : x;
}

const numberNote = (what, id, next) => ({ kind: "number", what, text: `${id} is now ${next}, because a colleague used ${id} at the same time. If you already printed or sent it, please send it again.` });

// ── Records that belong together ──
const PARTIES = ["customers", "vendors", "products", "bank_accounts", "stores", "boms"], DOCUMENTS = ["invoices", "vendors_purchases"];
export function links(x, out = new Set()) {
  if (Array.isArray(x)) x.forEach(v => links(v, out));
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { if (v && typeof v === "object") links(v, out); else if (v && isLink(k)) out.add(v); }
  return out;
}
/** The records an action mentions (the customer and products of an invoice), as they stand now. */
export function usesOf(action, params) {
  const t = targetOf(action, params); if (!t || t.gone) return [];
  const db = getDb(), own = t.row(params)[t.key];
  return [...links(t.row(params))].filter(id => id !== own).flatMap(id => [...PARTIES, ...DOCUMENTS].flatMap(table => { const row = db[table]?.find(r => r.id === id); return row ? [{ table, row: clone(row) }] : []; }));
}
/** The records that mention the one an action deletes. */
export function usedBy(action, params) {
  const t = targetOf(action, params); if (!t?.gone) return [];
  return Object.entries(getDb()).filter(([table, rows]) => Array.isArray(rows) && table !== t.table && table !== "audit_log").flatMap(([table, rows]) => rows.filter(r => r && links(r).has(t.id)).map(r => ({ table, id: r.id ?? JSON.stringify(r), name: r.invoice_id || r.purchase_id || r.id })));
}
/** What is still owed on the document a payment is for, in the payment's own currency; null when it is for none. */
export function owed(action, params) {
  const pay = action === "upsert_payment" && params.payment; if (!pay?.ref_id) return null;
  const db = getDb(), customer = pay.type === "Received", doc = db[customer ? "invoices" : "vendors_purchases"].find(d => d.id === pay.ref_id); if (!doc) return null;
  if (pay.amount_fc != null) return doc.total_fc == null ? null : dueFcOn(doc, settledOn(db, customer ? "Received" : "Made", doc.id).fc);
  return dueOn(doc, paidIndex(db, customer ? "Received" : "Made").get(doc.id));
}
const covers = (due, { payment: p }) => due !== null && due >= (Number(p.amount_fc ?? p.amount) || 0) - (p.amount_fc != null ? halfUnit(p.currency) : 0.5);

export class AlreadyChanged extends Error { constructor(message, mine) { super(message); this.mine = mine; } }

/**
 * What is left of an action once a colleague's changes are respected. `was` is the record the person was looking at.
 * Throws AlreadyChanged when the action no longer makes sense. `group` says that the same click did more than this.
 */
export function rebase(action, params, was, names, { group = false } = {}) {
  const t = targetOf(action, params), db = getDb(), plain = { params, notes: [], now: null };
  if (!t || !Array.isArray(db[t.table])) return plain;
  const now = recordIn(db, action, params), id = t.gone ? t.id : t.row(params)[t.key];
  if (t.gone) {
    if (!now) return { ...plain, skip: true };
    if (was && Object.keys({ ...was, ...now }).some(f => !isDerived(t.table, f, now) && !(f === "items" ? linesEq : same)(was[f], now[f]))) throw new AlreadyChanged(`${label(now, id)} was changed by a colleague, so it was not deleted.`);
    return { ...plain, now };
  }
  const mine = t.row(params);
  if (!was) {
    if (!now) return plain;
    if (t.table === "fx_history") return { ...plain, now, skip: true };
    if (t.key === "id" && !isNumbered(id)) throw new AlreadyChanged(`A colleague added another record with the code ${id}, so yours (${label(mine, id)}) was not saved. Add it again with another code.`);
    if (t.key === "id") {
      const next = nextFree(db[t.table], t.key, id); names.set(id, next);
      return { params: renamed(params, names), now: null, notes: [numberNote(label(mine), id, next)] };
    }
    was = {};
  } else if (!now) throw new AlreadyChanged(`${label(was, id)} was deleted by a colleague, so your change to it was not saved.`);

  const keep = { [t.key]: id }, clash = [];
  for (const [f, v] of Object.entries(mine)) {
    if (f === t.key) continue;
    const lines = f === "items" && Array.isArray(v), eq = lines ? linesEq : same;
    // The dispatch of a sales order writes what the goods cost on its lines, which nobody types.
    if (lines && t.table === "sales_orders" && eq(v, was[f]) && eq(was[f], now[f]) && !same(v.map(l => l.unit_cost), (was[f] || []).map(l => l.unit_cost))) { keep[f] = v; continue; }
    if (v === undefined || eq(v, was[f])) continue;                               // not changed by this person
    if (eq(was[f], now[f]) || isDerived(t.table, f, now)) { keep[f] = v; continue; }          // only changed by this person
    if (f === "did") { keep[f] = [...new Set([...(now[f] || []), ...(v || [])])]; continue; }   // steps done (lib/flows.js)
    if (COUNTERS[t.table]?.includes(f)) {
      keep[f] = (Number(now[f]) || 0) + (Number(v) || 0) - (Number(was[f]) || 0);
      if (t.table === "loyalty" && keep[f] < 0) throw new AlreadyChanged(`A colleague used points of ${label(now, id)} at the same time, and only ${now[f]} are left. What you did there was not saved.`);
      continue;
    }
    if (STEPS.has(f) && (group || !eq(v, now[f]))) throw new AlreadyChanged(`A colleague already changed ${label(now, id)} to "${now[f]}", so your change to "${v}" was not made.`);
    if (!eq(v, now[f])) clash.push(f);
  }
  // Saving a purchase in a new currency also remembers its rate. A colleague who did the same at another rate is no reason to
  // refuse the purchase: their rate stays the day's rate, and the note about it offers ours.
  if (t.table === "fx_history" && clash.length) return { ...plain, now, skip: true };
  // Compared without the running totals, which two people may both add to.
  if (!CARDS.has(t.table) && Object.keys({ ...was, ...now }).some(f => !isDerived(t.table, f, now) && !COUNTERS[t.table]?.includes(f) && !(f === "items" ? linesEq : same)(was[f], now[f]))) throw new AlreadyChanged(`A colleague changed ${label(now, id)} at the same time, so your change to it was not saved. Please check it and do it again if it is still needed.`);
  if (group && clash.length && t.table !== "fx_rates") throw new AlreadyChanged(`A colleague changed ${label(now, id)} at the same time, so what you did there was not saved. Please check it and do it again if it is still needed.`);
  const notes = clash.length ? [{ kind: "field", what: label(now, id), fields: clash.filter(f => !(f.endsWith("_id") && clash.includes(f.replace(/_id$/, "_name")))).map(f => ({ field: f, mine: shown(f, mine[f]), theirs: shown(f, now[f]) })), mine: { action, edit: true, params: t.wrap(Object.fromEntries([[t.key, id], ...clash.map(f => [f, mine[f]])])) } }] : [];
  return { params: t.wrap(keep), now, notes, skip: Object.keys(keep).length === 1 && action !== "insert_product" };
}
function shown(f, v) {
  if (v == null || v === "") return "(empty)";
  if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? "line" : "lines"}`;
  if (typeof v === "object") return "(details)";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (f.endsWith("_id")) { const db = getDb(); for (const t of ["customers", "vendors", "products", "bank_accounts"]) { const r = db[t]?.find(x => x.id === v); if (r) return r.name; } }
  return String(v);
}

const createdRow = (action, params, out) => ({ ...targetOf(action, params)?.row(params), ...out });
const createdBy = (action, params, out) => { const t = targetOf(action, params); return t && !t.gone ? t.row(params)[t.key] || out?.[t.key] : undefined; };

/** Runs one action now and returns it with everything needed to run it again later. */
export function record(action, params, was, extra) {
  const kept = clone(params), uses = usesOf(action, params), usedIn = usedBy(action, params).map(u => u.id), due = owed(action, params), r = performTracked(action, params);
  if (action === "adjust_stock" && params.sale && r.out?.unit_cost > 0) kept.unit_cost = r.out.unit_cost;   // the invoice says this cost, so it stays the same when this is done again
  return { out: r.out, entry: { action, params: kept, was, uses, usedIn, due, at: r.at, by: r.by, ids: r.ids, made: createdBy(action, kept, r.out), ...extra } };
}

/** Runs the remembered actions again on the workspace that is open now. Returns them as they ended up, with notes.
 *  Settings changed in between go to `applySettings` in their turn, because they can decide what an action does. */
export function replay(entries, applySettings = () => {}) {
  const names = new Map(), refused = new Set(), done = [], notes = [], groups = [];
  for (const e of entries) { const g = groups.at(-1); if (g && g[0].group === e.group) g.push(e); else groups.push([e]); }
  for (const g of groups) {
    const before = exportDb(), keptNames = new Map(names), its = [], itsNotes = [];
    try {
      for (const e of g) {
        if (e.settings) { applySettings(e.settings); continue; }
        const params = renamed(e.params, names), was = renamed(e.was, names);
        if (e.restored && recordIn(getDb(), e.action, params)) continue;
        // Nothing is done to a record of ours that was not saved: a colleague may have one with the same number.
        const own = targetOf(e.action, e.params), about = own ? (own.gone ? own.id : e.was && e.made) : e.params.id, lost = [about, ...links(e.params)].find(id => refused.has(id));
        if (lost) throw new AlreadyChanged(`What you did with ${lost} was not saved, because ${lost} itself was not saved.`);
        if (e.action === "merge_customers" && (params.groups || []).some(x => [x.keepId, ...(x.mergeIds || [])].some(id => !getDb().customers.some(c => c.id === id)))) throw new AlreadyChanged("A colleague deleted or merged some of the same customers, so your merge was not made. Please look for duplicates again.");
        const r = rebase(e.action, params, was, names, { group: g.filter(x => !x.restored && !x.settings).length > 1 });
        if (r.skip) { itsNotes.push(...r.notes); continue; }
        // What it belongs to was deleted: a customer or product comes back, but nothing is added to a deleted invoice.
        // An edit counts only for what it changed: the rest of a form repeats links that a colleague may have replaced.
        const linked = links(r.params);
        for (const { table, row } of renamed(e.uses || [], names)) {
          if (e.was && !linked.has(row.id)) continue;
          if (getDb()[table].some(x => x.id === row.id)) continue;
          if (DOCUMENTS.includes(table)) throw new AlreadyChanged(`${row.id} was deleted by a colleague, so what you added to it was not saved.`);
          const back = { action: "upsert", params: { table, row }, was: null, at: e.at, by: e.by, ids: [], made: row.id, restored: true, seq: e.seq, group: e.group };
          performTracked("upsert", clone(back.params), back); its.push(back);
          itsNotes.push({ kind: "restored", text: `A colleague deleted ${label(row, row.id)}. It is back, because you used it at the same time.` });
        }
        const isNew = usedBy(e.action, params).filter(u => !(e.usedIn || []).some(id => (names.get(id) ?? id) === u.id));
        if (isNew.length) throw new AlreadyChanged(`${label(was, r.now?.id)} was not deleted, because a colleague used it at the same time (${isNew[0].name}).`);
        if (!e.was && covers(e.due ?? null, params) && !covers(owed(e.action, params), params))
          throw new AlreadyChanged(`A colleague recorded a payment for ${params.payment.ref_id} at the same time, and less than your ${params.payment.amount_fc ?? params.payment.amount} is still owed. Your payment was not added.`, g.filter(x => !x.settings).length === 1 && { action: e.action, params });
        itsNotes.push(...r.notes);
        const p = clone(r.params), run = performTracked(e.action, r.params, e), now = createdBy(e.action, p, run.out);
        if (e.made && now && e.made !== now) { names.set(e.made, now); if (!r.notes.length) itsNotes.push(numberNote(label(createdRow(e.action, p, run.out)), e.made, now)); }
        its.push({ ...e, params: p, was: r.now, uses: renamed(e.uses, names), usedIn: renamed(e.usedIn, names), ids: run.ids, made: now });
      }
      done.push(...its); notes.push(...itsNotes);
    } catch (err) {
      loadDb(before, before._profile); names.clear(); keptNames.forEach((v, k) => names.set(k, v));
      g.forEach(e => { if (e.made && !e.was && !e.restored) refused.add(e.made); });
      notes.push({ kind: "skipped", text: err instanceof AlreadyChanged ? err.message : `A change you made no longer fits what a colleague saved, so it was not kept: ${err.message}`, ...(err.mine ? { mine: err.mine } : {}) });
    }
  }
  return { entries: done, notes };
}
