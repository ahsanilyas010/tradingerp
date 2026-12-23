// Puts changes that are not saved yet into a newer copy of the workspace, so two people can work at the same time.
// Every change runs through sbPost, so we remember those actions and run them again on what the colleague saved. Stock,
// payments and invoice status are worked out again by the same rules. Only what the person really changed counts:
//  - different records, or different fields of one record: both changes are kept;
//  - the same field: the colleague's value stays, and a note offers "Use mine";
//  - the same number given to two new records: ours gets the next free number, and a note says so;
//  - a step that was already done (an order dispatched twice): ours is skipped with everything the same click did.
import { exportDb, getDb, loadDb, performTracked } from "../data/mockApi.js";

const clone = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const same = (a, b) => (a !== null && typeof a === "object") || (b !== null && typeof b === "object") ? JSON.stringify(a ?? "") === JSON.stringify(b ?? "") : String(a ?? "") === String(b ?? "");
const STEPS = new Set(["status", "stage"]);
// Running totals: both people's additions count.
const COUNTERS = { products: ["current_stock"], loyalty: ["points", "visits"], projects: ["billed", "hours_logged"], tooling: ["shots", "life_shots"] };
// Worked out or stamped by the app, never typed by a person.
const DERIVED = new Set(["allocations", "updated_at", "created_at"]);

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
const TOGETHER = ["items", "total", "taxes", "tax_total", "tax_claimed", "net_total", "exempt_total", "tax_included"];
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
// Follows records that got another number, also where a text mentions them ("Payment for INV-1000").
export function renamed(x, names) {
  if (!names.size) return x;
  if (typeof x === "string") return names.get(x) ?? x.replace(/[A-Za-z][\w/-]*\d/g, w => names.get(w) ?? w);
  if (Array.isArray(x)) return x.map(v => renamed(v, names));
  return x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, renamed(v, names)])) : x;
}

const numberNote = (what, id, next) => ({ kind: "number", what, text: `${id} is now ${next}, because a colleague used ${id} at the same time. If you already printed or sent it, please send it again.` });

export class AlreadyChanged extends Error {}

/**
 * What is left of an action once a colleague's changes are respected. `was` is the record the person was looking at,
 * `now` how it stands. Throws AlreadyChanged when the action no longer makes sense. `group` says it is run again with the
 * other actions of one click, `form` that it comes from a form that was opened before the colleague's change came in.
 */
export function rebase(action, params, was, names, { group = false, form = false } = {}) {
  const t = targetOf(action, params), db = getDb(), plain = { params, notes: [], now: null };
  if (!t || !Array.isArray(db[t.table])) return plain;
  const now = recordIn(db, action, params), id = t.gone ? t.id : t.row(params)[t.key];
  if (t.gone) {
    if (!now) return { ...plain, skip: true };
    if (was && Object.keys({ ...was, ...now }).some(f => !DERIVED.has(f) && f !== "items" && !same(was[f], now[f]))) throw new AlreadyChanged(`${label(now, id)} was changed by a colleague, so it was not deleted.`);
    return { ...plain, now };
  }
  const mine = t.row(params);
  if (!was) {
    if (!now) return plain;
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
    const lines = f === "items" && t.lines, eq = lines ? (a, b) => same((a || []).map(lineOf), (b || []).map(lineOf)) : same;
    if (v === undefined || eq(v, was[f])) continue;                               // not changed by this person
    if (eq(was[f], now[f]) || DERIVED.has(f)) { keep[f] = v; continue; }          // only changed by this person
    if (COUNTERS[t.table]?.includes(f)) { keep[f] = (Number(now[f]) || 0) + (Number(v) || 0) - (Number(was[f]) || 0); continue; }
    if (STEPS.has(f) && (group || (form && !eq(v, now[f])))) throw new AlreadyChanged(`A colleague already changed ${label(now, id)} to "${now[f]}", so your change to "${v}" was not made.`);
    if (!eq(v, now[f])) clash.push(f);
  }
  // Lines and their total belong together.
  if (t.lines && clash.some(f => TOGETHER.includes(f))) for (const f of TOGETHER) if (f in keep) { delete keep[f]; clash.push(f); }
  const notes = clash.length ? [{ kind: "field", what: label(now, id), fields: clash.filter(f => (f === "items" || f === "total" || !TOGETHER.includes(f)) && !(f.endsWith("_id") && clash.includes(f.replace(/_id$/, "_name")))).map(f => ({ field: f, mine: shown(f, mine[f]), theirs: shown(f, now[f]) })), mine: { action, params: t.wrap(Object.fromEntries([[t.key, id], ...clash.map(f => [f, mine[f]])])) } }] : [];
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
  const kept = clone(params), r = performTracked(action, params);
  return { out: r.out, entry: { action, params: kept, was, at: r.at, by: r.by, ids: r.ids, made: createdBy(action, kept, r.out), ...extra } };
}

/** Runs the remembered actions again on the workspace that is open now. Returns them as they ended up, with notes. */
export function replay(entries) {
  const names = new Map(), done = [], notes = [], groups = [];
  for (const e of entries) { const g = groups.at(-1); if (g && g[0].group === e.group) g.push(e); else groups.push([e]); }
  for (const g of groups) {
    const before = exportDb(), keptNames = new Map(names), its = [], itsNotes = [];
    try {
      for (const e of g) {
        const params = renamed(e.params, names), r = rebase(e.action, params, renamed(e.was, names), names, { group: g.length > 1 });
        itsNotes.push(...r.notes); if (r.skip) continue;
        const p = clone(r.params), run = performTracked(e.action, r.params, e), now = createdBy(e.action, p, run.out);
        if (e.made && now && e.made !== now) { names.set(e.made, now); if (!r.notes.length) itsNotes.push(numberNote(label(createdRow(e.action, p, run.out)), e.made, now)); }
        its.push({ ...e, params: p, was: r.now, ids: run.ids, made: now });
      }
      done.push(...its); notes.push(...itsNotes);
    } catch (err) {
      loadDb(before, before._profile); names.clear(); keptNames.forEach((v, k) => names.set(k, v));
      notes.push({ kind: "skipped", text: err instanceof AlreadyChanged ? err.message : `A change you made no longer fits what a colleague saved, so it was not kept: ${err.message}` });
    }
  }
  return { entries: done, notes, names };
}
