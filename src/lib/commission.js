// What a rider earns per order (distribution). The client sets the amounts under Company Settings. Each change is kept with
// the moment it was made and counts for orders placed from then on, so what was earned before stays the same.
import { CONFIG } from "./config.js";
import { smallMoney } from "./settings.js";

const KEYS = ["first", "large", "small", "from"];
// What applies until the client sets their own amounts.
const usual = () => ({ first: smallMoney(1000), large: smallMoney(500), small: smallMoney(250), from: smallMoney(10000) });
const amount = x => (x === "" || x == null || !Number.isFinite(Number(x)) || Number(x) < 0 ? null : Number(x));
/** The four amounts as numbers, or null when one of them makes no sense. */
export const cleanRates = r => { const out = Object.fromEntries(KEYS.map(k => [k, amount(r?.[k])])); return KEYS.some(k => out[k] == null) ? null : out; };
export function cleanRateHistory(given) {
  if (!Array.isArray(given)) return undefined;
  const rows = given.map(r => ({ ...cleanRates(r), since: r?.since })).filter(r => r.first != null && !Number.isNaN(Date.parse(r.since))).sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  return rows.length ? rows : undefined;
}
const history = () => CONFIG.settings?.riderRates || [];
export const ratesNow = () => cleanRates(history().at(-1) || usual());
export const ratesAt = when => cleanRates(history().findLast(r => Date.parse(r.since) <= Date.parse(when)) || usual());
/** The history with new amounts from now on, or as it was when nothing changed. */
export const withRates = (rates, now = new Date().toISOString()) => (KEYS.every(k => rates[k] === ratesNow()[k]) ? CONFIG.settings?.riderRates : [...history(), { ...rates, since: now }]);
/** What an order earns, and why: the store's first order, a large repeat order or a small one. */
export function commissionOf(order, isFirst) {
  const r = ratesAt(order.created_at), tier = isFirst ? "first" : Number(order.total_value || 0) >= r.from ? "large" : "small";
  return { tier, amount: r[tier] };
}
