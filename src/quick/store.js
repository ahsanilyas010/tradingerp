// What quick entry keeps on the phone: entries that are not saved online yet, half-typed forms, and just enough of the
// workspace (names, products, prices) to fill in a form with no connection. Signing out removes everything except
// unsent entries and forms, which only the same person gets back when they sign in again.
import { getDb } from "../data/mockApi.js";
import { isStocked } from "../data/stockRules.js";
import { canDo } from "../lib/access.js";
import { CONFIG } from "../lib/config.js";
import { historyOf } from "../lib/exportCalc.js";
import { listOf, tradeCurrencies } from "../lib/settings.js";
import { pricesInclude, taxesFor, taxesOn } from "../lib/taxes.js";

const KEEP_RATES = 90;                         // days with a rate, for entries dated back
const WS = "td.quick.workspace", BOOK = "td.quick.book";
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const drop = k => { try { localStorage.removeItem(k); } catch { /* storage is off */ } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const own = (ws, what) => `td.quick.${what}.${ws.user.id}.${ws.tenant.id}`;

export const readWorkspace = () => read(WS, null);
export const rememberWorkspace = ws => { try { write(WS, ws); } catch { /* full or off: only offline start needs it */ } };
export const forgetWorkspace = () => { drop(WS); drop(BOOK); };

// Throws when the phone cannot store it, so the person is told instead of losing the entry.
export const readOutbox = ws => read(own(ws, "outbox"), []);
export const writeOutbox = (ws, rows) => write(own(ws, "outbox"), rows);
export const readDraft = (ws, kind) => read(own(ws, `draft-${kind}`), null);
export const writeDraft = (ws, kind, d) => { try { if (d) write(own(ws, `draft-${kind}`), d); else drop(own(ws, `draft-${kind}`)); } catch { /* only a convenience */ } };

export const readBook = ws => { const b = read(BOOK, null); return b?.tenant === ws.tenant.id && b.user === ws.user.id ? b : null; };
/** Copies what the forms need out of the open workspace, and only what this person's role can use. */
export function makeBook(ws) {
  const db = getDb(), can = c => canDo(ws.role, c), byName = (a, b) => String(a.name).localeCompare(String(b.name));
  const used = db.expenses.map(e => e.category).filter(Boolean);
  // As on the full screens: a customer is billed in the currency of their last invoice, and pays in the one they owe.
  const last = {}; for (const i of db.invoices) if (i.status !== "VOIDED" && !(last[i.cust_id]?.date >= i.date)) last[i.cust_id] = i;
  const billed = c => last[c.id] && (last[c.id].total_fc != null ? last[c.id].currency : CONFIG.currency);
  const owes = {}, open = (id, cur) => { (owes[id] ||= new Set()).add(cur); };
  for (const i of db.invoices) if (i.status !== "VOIDED" && i.status !== "Paid") open(i.cust_id, i.total_fc != null ? i.currency : CONFIG.currency);
  const ahead = {}; for (const p of db.payments) if (p.type === "Received" && !p.ref_id && p.amount_fc == null) ahead[p.party_id] = (ahead[p.party_id] || 0) + Number(p.amount);
  for (const c of db.customers) if (Number(c.open_bal) - (ahead[c.id] || 0) > 0.5) open(c.id, CONFIG.currency);
  const pays = c => (!owes[c.id] || owes[c.id].has(CONFIG.currency) ? CONFIG.currency : [...owes[c.id]][0]);
  const rates = can("sales") ? db.fx_rates.filter(r => r.code !== CONFIG.currency && Number(r.rate) > 0) : [];
  const book = {
    tenant: ws.tenant.id, user: ws.user.id, currency: CONFIG.currency, company: CONFIG.company.name,
    tax: taxesOn() ? { taxes: taxesFor("sales"), included: pricesInclude("sales") } : null,
    currencies: can("sales") ? [...new Set([...tradeCurrencies(), ...rates.map(r => r.code)])] : [], rates: Object.fromEntries(rates.map(r => [r.code, Number(r.rate)])),
    history: Object.fromEntries(rates.map(r => [r.code, historyOf(db.fx_history, r.code).slice(-KEEP_RATES).map(h => ({ date: h.date, rate: Number(h.rate) }))])),
    customers: can("sales") ? db.customers.map(c => ({ id: c.id, name: c.name, mobile: c.mobile || "", currency: billed(c), pays: pays(c) })).sort(byName) : [],
    vendors: can("finance") ? db.vendors.map(v => ({ id: v.id, name: v.name })).sort(byName) : [],
    products: can("sales") || can("stock") ? db.products.filter(p => p.active !== false).map(p => ({ id: p.id, name: p.name, unit: p.unit || "", price: Number(p.trade_price) || 0, tax_ids: p.tax_ids, stock: isStocked(p) ? Number(p.current_stock) || 0 : null })).sort(byName) : [],
    categories: can("finance") ? [...new Set([...listOf("expenseCats"), ...used])] : [],
    methods: listOf("payMethods"),
  };
  try { write(BOOK, book); } catch { drop(BOOK); }
  return book;
}
