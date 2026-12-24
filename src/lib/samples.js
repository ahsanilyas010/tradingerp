// The sample records of a workspace that was opened with "Sample data": which ones they are, and clearing them so that
// the client can start with their own.
//
// A record is a sample when its number and what identifies it (`MARKS`) are those of the sample data. Everything else is
// the client's own and stays: what they added, and any sample they turned into a record of their own by renaming it or by
// saving it again under their name. A sample that one of their own records still uses stays as well (the customer on an
// invoice they made), because their record would be broken without it. What stayed is remembered in `_samples`, so a
// number that is used again later is never taken for a sample, and the rest can be cleared once nothing uses it.
import { getDb, onDbChange } from "../data/mockApi.js";
import { buildSeed } from "../data/seed.js";
import { PROFILES } from "../data/profiles.js";
import { settleInvoices } from "../data/settleRules.js";
import { links } from "./merge.js";

const NAME = ["name"];
export const MARKS = {
  customers: NAME, vendors: NAME, products: NAME, bank_accounts: NAME, branches: NAME, price_lists: NAME, staff: NAME, projects: NAME, work_centers: NAME, freight_carriers: NAME, tooling: NAME, stores: NAME, areas: NAME, profiles: ["full_name"],
  invoices: ["created_by"], vendors_purchases: ["total"], payments: [["amount_fc", "amount"]], expenses: ["category", "amount", "by"], bank_transactions: ["type", "amount"], cheques: ["number", "amount"], orders: [], returns: [],
  pos_sales: ["total"], shifts: ["cashier"], quotes: ["total"], sales_orders: ["total"], retainers: ["monthly_fee"], timesheets: ["staff", "hours"], boms: ["product_id"], production_orders: ["product_id", "qty"],
  shipments: ["fob_value"], lcs: ["amount"], consignments: ["doc_no"], batches: ["part_id", "qty"], qc_inspections: ["lot_id", "sample"], complaints: ["lot_id"], freight_rates: ["city", "rate"], local_rates: ["from", "to", "rate"], fx_rates: ["rate"],
};
// Lines and cards that belong to one record and go or stay with it.
const PART_OF = {
  invoice_items: ["invoices", "invoice_id"], purchase_items: ["vendors_purchases", "purchase_id"], order_items: ["orders", "order_id"], return_items: ["returns", "return_id"], pos_sale_items: ["pos_sales", "sale_id"],
  loyalty: ["customers", "customer_id"], rider_locations: ["profiles", "rider_id"], rider_payment_permissions: ["profiles", "rider_id"], store_assignments: ["stores", "store_id"], rider_areas: ["profiles", "rider_id"], order_payment_collections: ["orders", "order_id"],
};
const PARTY = ["cust_id", "vendor_id", "party_id", "customer_id"];
const STAFF = /@tradedesk\.demo$/;                              // the made-up colleagues in the sample data
const idOf = r => r.id ?? r.code;
// [a, b] means a, or b without it: what a foreign payment is worth in the books is rounded to the currency they are kept in.
const valueOf = (r, f) => (Array.isArray(f) ? f.map(x => r[x]).find(x => x != null) : r[f]) ?? "";
export const mark = (table, r) => [table, idOf(r), ...MARKS[table].map(f => valueOf(r, f))].join("|");

// Workspaces opened before 25 December 2026 hold an earlier set of samples. Only fingerprints of it are kept, in a file
// that is loaded for those workspaces alone.
const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function fingerprint(text) {
  let h = 0x811c9dc5, g = 0x9e3779b9; for (let i = 0; i < text.length; i++) { h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); g = Math.imul(g ^ text.charCodeAt(i), 0x85ebca6b) ^ (g >>> 13); }
  let n = (h ^ (g >>> 7)) >>> 0, out = ""; for (let i = 0; i < 5; i++) { out += ABC[n & 63]; n >>>= 6; } return out;
}
let before = null;
const CHANGED = Date.parse("2026-12-27");                        // two days later than that, for pages that were still open
export async function loadEarlierSamples(tenant) {
  if (before || tenant.seed_mode === "blank" || Date.parse(tenant.created_at) > CHANGED) return;
  const { EARLIER } = await import("../data/samplesEarlier.js");
  before = Object.fromEntries(Object.entries(EARLIER).map(([k, s]) => [k, new Set(s.match(/.{5}/g))]));
}

const known = {};
const samplesOf = edition => known[edition] ||= (seed => ({
  marks: new Set(Object.keys(MARKS).flatMap(t => (seed[t] || []).map(r => mark(t, r)))),
  parties: new Set([...seed.customers, ...seed.vendors].map(r => r.id)),
}))(buildSeed(PROFILES[edition] || PROFILES.distribution));

function sampleTest(db, edition) {
  const now = samplesOf(edition), earlier = before?.[edition], left = Array.isArray(db._samples) ? new Set(db._samples) : null;
  return (t, r) => {
    if (left && !left.has(`${t}|${idOf(r)}`)) return false;
    if (PARTY.some(f => r[f] && !now.parties.has(r[f]))) return false;    // now for a customer or vendor of their own
    const m = mark(t, r); return now.marks.has(m) || !!earlier?.has(fingerprint(m));
  };
}

/** Which records would go, which samples would stay because the client's own records use them, and how many are their own. */
export function planClear(db, edition) {
  const isSample = sampleTest(db, edition), tables = Object.keys(MARKS).filter(t => Array.isArray(db[t]));
  const samples = new Map(), parts = new Map(), paidWith = new Map(), queue = [], keep = new Set(), add = (m, k, v) => { if (m.has(k)) m.get(k).push(v); else m.set(k, [v]); };
  for (const [t, [parent, field]] of Object.entries(PART_OF)) for (const r of db[t] || []) add(parts, `${parent}|${r[field]}`, r);
  let own = 0;
  for (const t of tables) for (const r of db[t]) if (isSample(t, r)) { samples.set(idOf(r), [t, r]); if (t === "payments" && r.ref_id) add(paidWith, r.ref_id, r); } else { own++; queue.push([t, r]); }
  // From each record that stays to the ones it names, and so on. The bank account of a payment or expense is not needed:
  // it is cleared instead, and the client chooses one of their own.
  while (queue.length) {
    const [t, r] = queue.pop(), id = idOf(r), named = links([t === "payments" || t === "expenses" ? { ...r, account_id: null } : r, ...(parts.get(`${t}|${id}`) || [])]);
    const next = [...named, ...(keep.has(id) ? (paidWith.get(id) || []).map(p => p.id) : [])];
    for (const x of next) if (samples.has(x) && !keep.has(x)) { keep.add(x); queue.push(samples.get(x)); }
  }
  const gone = new Map([...samples].filter(([id]) => !keep.has(id))), count = t => [...gone.values()].filter(([x]) => x === t).length;
  return { gone, kept: [...keep].map(id => samples.get(id)), own, removed: gone.size, count };
}

/** The workspace without its sample records. Changes nothing in `db`. */
export function withoutSamples(db, edition, user) {
  const { gone, kept } = planClear(db, edition), out = JSON.parse(JSON.stringify(db)), lost = (t, id) => gone.get(id)?.[0] === t, freed = [];
  for (const t of Object.keys(out).filter(k => Array.isArray(out[k]) && k !== "_samples")) {
    if (t === "users") out[t] = out[t].filter(u => !STAFF.test(u.email || ""));
    else if (t === "audit_log") out[t] = out[t].filter(a => !STAFF.test(a.user || ""));
    else if (t === "app_settings") out[t] = out[t].map(s => (s.key === "email_notification_recipients" && /@tradedesk\.demo/.test(s.value) ? { ...s, value: JSON.stringify([user.email]) } : s));
    else if (t === "push_subscriptions") out[t] = [];
    else if (t === "fx_history") out[t] = out[t].filter(r => r.id);          // the sample rates have no number
    else if (MARKS[t]) out[t] = out[t].filter(r => { const go = lost(t, idOf(r)); if (go) freed.push(...(r.allocations || []).map(a => a.ref), r.ref_id); return !go; });
    else if (t !== "tax_settings" && !PART_OF[t]) out[t] = out[t].filter(r => !r || ![...links(r)].some(id => gone.has(id)));   // a list this version does not know
  }
  for (const [t, [parent, field]] of Object.entries(PART_OF)) if (out[t]) { const there = new Set((out[parent] || []).map(idOf)); out[t] = out[t].filter(r => there.has(r[field])); }
  if (!out.users.length) out.users = [{ id: "U-1", name: user.name || user.email, email: user.email, role: "Owner / Admin", status: "Active", last_login: new Date().toISOString(), modules: "All" }];
  for (const r of [...out.payments, ...out.expenses]) if (r.account_id && lost("bank_accounts", r.account_id)) r.account_id = "";
  settleInvoices(out, freed.filter(Boolean));                                 // an invoice of theirs that a sample had paid
  out._samples = kept.map(([t, r]) => `${t}|${idOf(r)}`);
  return out;
}

// The dashboard asks on every drawing, so the answer is kept until something changes.
let cached = null; onDbChange(() => { cached = null; });
export function currentPlan(edition) {
  const db = getDb(); if (cached?.db !== db || cached.edition !== edition) cached = { db, edition, plan: planClear(db, edition) };
  return cached.plan;
}

// Clears the samples in the saved workspace. Company details, settings, taxes and the team are not touched. It writes over
// the newest save only: when a colleague saves at the same moment the server refuses, and nothing is cleared.
export async function clearSamples(backend, ws) {
  const { tenant: t, user } = ws, me = await backend.getWorkspace();
  if (me?.role !== "owner" || me.tenant?.id !== t.id) throw new Error("Only the owner of this workspace can clear the sample data.");
  await loadEarlierSamples(t);
  const latest = await backend.loadSnapshot(t.id); if (!latest?.snapshot?.db) throw new Error("The workspace could not be loaded.");
  await backend.saveSnapshot(t.id, { ...latest.snapshot, db: withoutSamples(latest.snapshot.db, t.edition, user) }, latest.version);
}
