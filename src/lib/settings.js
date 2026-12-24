// What each client can change for themselves under Company Settings, without a change to the code: the lists they pick
// from, when an unpaid invoice counts as overdue, how invoices are numbered and when their financial year starts.
// Only what differs from the edition's own list is stored (CONFIG.settings, saved with the workspace), so a client who
// never touched a list also gets later improvements to it. Records keep the wording they were saved with.
//
// How stock is valued is in data/stockRules.js, and the steps an order goes through in flows.js.
// Taxes and import charges are the client's own too (lib/taxes.js). Without `taxes` they have not set them up yet.
//
// `defaults` says which starting settings a workspace has. Every workspace since December 2026 starts with "world"; one
// without it is older, and keeps the Pakistani banks, tax labels and financial year that it started with.
import { PROFILES, BEFORE } from "../data/profiles.js";
import { CONFIG } from "./config.js";
import { GOODS_TYPES, ARRIVAL_CITIES, DELIVERY_CITIES } from "./exportCalc.js";
import { decimals, isCurrency } from "./currency.js";
import { cleanRateHistory } from "./commission.js";
import { cleanFlows } from "./flows.js";
import { cleanTaxes } from "./taxes.js";

const only = (edition, older, world = older) => (key, isWorld) => (key === edition ? (isWorld ? world : older) : null);
const either = (older, world) => (key, isWorld) => (isWorld ? world : older);
const ofProfile = field => (key, isWorld) => (!isWorld && BEFORE[key]?.[field]) || profile(key)[field];
export const START = { currency: "USD", taxRate: 0, settings: { lists: {}, defaults: "world" } };
const perEdition = lists => key => lists[key] || null;
const profile = key => PROFILES[key] || PROFILES.distribution;
// `keep` is an entry the software itself relies on, so it cannot be removed.
export const LISTS = {
  expenseCats: { label: "Expense categories", items: ofProfile("expenseCats") },
  payTerms: { label: "Payment terms", items: ofProfile("payTerms") },
  payMethods: { label: "Payment methods", items: either(["Cash", "Bank Transfer", "EasyPaisa", "JazzCash", "Cheque"], ["Cash", "Bank Transfer", "Card", "Cheque"]), keep: ["Cash"] },
  tillMethods: { label: "Payment methods at the till", items: only("retail", ["Cash", "Card", "JazzCash", "EasyPaisa"], ["Cash", "Card", "Mobile wallet"]), keep: ["Cash"] },
  vendorMethods: { label: "Ways you pay vendors abroad", items: only("exporter", ["Bank Transfer (TT)", "Cash", "Money changer", "Card"]) },
  units: { label: "Product units", items: () => ["pc", "kg", "gram", "litre", "metre", "carton", "dozen", "set", "unit"] },
  banks: { label: "Banks (for cheques and letters of credit)", items: either(["HBL", "UBL", "MCB", "Meezan", "Allied", "Bank Alfalah", "Askari", "Standard Chartered"], ["Bank of America", "Barclays", "BNP Paribas", "Chase", "Citibank", "Deutsche Bank", "HSBC", "Standard Chartered", "Wells Fargo"]) },
  goodsTypes: { label: "Types of goods", items: only("exporter", GOODS_TYPES) },
  shippingPoints: { label: "Where goods leave from", items: only("exporter", ["Jakarta (CGK)", "Tanjung Priok"]), place: true },
  arrivalCities: { label: "Arrival cities", items: only("exporter", ARRIVAL_CITIES, ["New York", "Los Angeles", "Chicago"]), place: true },
  deliveryCities: { label: "Delivery cities", items: only("exporter", DELIVERY_CITIES, ["New York", "Boston", "Philadelphia", "Chicago", "Detroit", "Milwaukee", "Los Angeles", "San Diego", "San Francisco"]), place: true },
  arrivalPorts: { label: "Ports your goods arrive at", items: only("importer", ["Karachi (KICT)"], ["Los Angeles"]), place: true },
  // Currency codes, picked on the page rather than typed. The first one is the main one.
  buyingCurrencies: { label: "Currencies you trade in", items: perEdition({ exporter: ["IDR", "USD"], importer: ["USD", "EUR", "AED", "CNY", "GBP"] }), currency: true },
  containers: { label: "Container sizes", items: only("importer", ["20ft", "40ft", "40ft HC", "LCL"]) },
  tasks: { label: "Types of work", items: only("services", ["Development", "Design", "Client call", "QA", "Reporting", "Research", "Support tickets", "Admin"]) },
  retainers: { label: "Retainer services", items: only("services", ["SEO Retainer", "Bookkeeping", "Social Media Mgmt", "Call Center 3 Seats", "Paid Ads Mgmt", "IT Support", "Consulting"]) },
  defects: { label: "Defects", items: only("automotive", ["Dimension out of tolerance", "Surface finish", "Hardness below spec", "Porosity / casting void", "Thread damage", "Plating peel", "Burr not removed", "Packaging / labelling", "Crack at weld"]) },
};
// The countries of the client's trade, used in the wording of the screens.
export const COUNTRIES = { sourceCountry: { label: "You buy in", editions: { exporter: "Indonesia" } }, homeCountry: { label: "Goods arrive in", editions: { exporter: "Pakistan", importer: "Pakistan" }, world: "United States" } };
// What the two tax numbers on printed documents are called in the client's country.
export const TAX_NUMBERS = { taxNumberLabel: "NTN", salesTaxNumberLabel: "STRN" };
const WORLD_TAX_NUMBERS = { taxNumberLabel: "Tax ID", salesTaxNumberLabel: "Sales tax no." };
// What customs charges on a shipment. Each one is on the value on arrival, or on that plus the charges before it.
const charge = (id, name, rate, compound) => ({ id, name, rate, kind: "percent", on: "purchases", compound, auto: true, claim: false });
export const IMPORT_CHARGES = [charge("duty", "Customs duty", 20, false), charge("sales-tax", "Sales tax", 18, true), charge("income-tax", "Advance income tax", 5.5, true)];
const WORLD_IMPORT_CHARGES = [charge("duty", "Customs duty", 5, false), charge("import-tax", "Import tax", 10, true)];
export const OVERDUE = [15, 30, 45], FISCAL_MONTH = 7, PREFIX = "INV";   // Pakistan's financial year starts in July, a "world" one in January

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const tidy = items => [...new Map(items.map(x => String(x).trim().slice(0, 60)).filter(Boolean).map(x => [x.toLowerCase(), x])).values()].slice(0, 100);
export const cleanPrefix = p => String(p || "").toUpperCase().replace(/[^A-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 12).replace(/-+$/, "") || PREFIX;
export const validOverdue = o => Array.isArray(o) && o.length === 3 && o.every(n => Number.isInteger(n) && n > 0 && n < 1000) && o[0] < o[1] && o[1] < o[2];

// Only settings that make sense get in, whether typed by a person or read from a saved workspace.
export function cleanSettings(s, edition = CONFIG.vertical) {
  const out = { lists: {} }, isWorld = s?.defaults === "world", numbers = isWorld ? WORLD_TAX_NUMBERS : TAX_NUMBERS;
  if (isWorld) out.defaults = "world";
  for (const [name, list] of Object.entries(LISTS)) {
    const own = list.items(edition, isWorld), given = s?.lists?.[name];
    if (!own || !Array.isArray(given)) continue;
    const items = tidy([...(list.keep || []).filter(k => !given.includes(k)), ...given]).filter(x => !list.currency || isCurrency(x));
    if (items.length && !same(items, own)) out.lists[name] = items;
  }
  if (validOverdue(s?.overdue) && !same(s.overdue, OVERDUE)) out.overdue = [...s.overdue];
  if (Number.isInteger(s?.fiscalMonth) && s.fiscalMonth >= 1 && s.fiscalMonth <= 12) out.fiscalMonth = s.fiscalMonth;
  for (const [name, { editions, world }] of Object.entries(COUNTRIES)) if (editions[edition] && typeof s?.[name] === "string" && s[name].trim() && s[name] !== ((isWorld && world) || editions[edition])) out[name] = s[name].trim().slice(0, 60);
  const taxes = cleanTaxes(s?.taxes), charges = cleanTaxes(s?.importCharges);
  if (taxes) Object.assign(out, { taxes, salesPricesIncludeTax: !!s.salesPricesIncludeTax, purchasePricesIncludeTax: !!s.purchasePricesIncludeTax });
  if (charges && edition === "importer" && JSON.stringify(charges) !== JSON.stringify(isWorld ? WORLD_IMPORT_CHARGES : IMPORT_CHARGES)) out.importCharges = charges;
  for (const name of Object.keys(TAX_NUMBERS)) { const label = String(s?.[name] || "").trim().slice(0, 40); if (label && label !== numbers[name]) out[name] = label; }
  if (["fifo", "standard"].includes(s?.costing)) out.costing = s.costing;
  const flows = cleanFlows(s?.flows, edition); if (flows) out.flows = flows;
  const rates = edition === "distribution" && cleanRateHistory(s?.riderRates); if (rates) out.riderRates = rates;
  if (s?.invoicePrefix) out.invoicePrefix = cleanPrefix(s.invoicePrefix);
  return out;
}

// A phone can still run the version from before taxes for one last save. That version drops settings it does not know,
// but passes on every table, so these also travel as a table of their own (`tax_settings`), which wins when reading.
const WITH_DATA = ["defaults", "taxes", "salesPricesIncludeTax", "purchasePricesIncludeTax", "importCharges", "costing", "flows", "riderRates", ...Object.keys(TAX_NUMBERS)];
export const settingsTable = s => [Object.fromEntries(WITH_DATA.filter(k => s?.[k] !== undefined).map(k => [k, s[k]]))];
export const settingsOf = (snap, edition) => cleanSettings({ ...snap?.config?.settings, ...snap?.db?.tax_settings?.[0] }, edition);

const saved = () => CONFIG.settings || {};
export const isWorld = () => saved().defaults === "world";
// Amounts that are fixed in the software were chosen in rupees. In a currency with cents they are a hundredth of that.
export const smallMoney = n => (isWorld() && decimals(CONFIG.currency) > 0 ? n / 100 : n);
export const originalList = (name, edition = CONFIG.vertical) => LISTS[name].items(edition, isWorld()) || [];
export const listsOf = edition => Object.keys(LISTS).filter(name => LISTS[name].items(edition));
export const listOf = name => saved().lists?.[name] || originalList(name);
// The choices for a field, always including what a record already says.
export const options = (name, current) => [...new Set([...listOf(name), current].filter(Boolean))];
// The choice a new form starts with: the usual one, unless the client took it off their list.
export const startWith = (name, usual) => { const l = listOf(name); return l.includes(usual) ? usual : l[0] || ""; };

// The foreign currencies this client works with, the main one first.
export const tradeCurrencies = () => listOf("buyingCurrencies").filter(c => c !== CONFIG.currency);
export const importCharges = () => saved().importCharges || (isWorld() ? WORLD_IMPORT_CHARGES : IMPORT_CHARGES);
export const taxNumberLabel = name => saved()[name] || (isWorld() ? WORLD_TAX_NUMBERS : TAX_NUMBERS)[name];
export const country = name => saved()[name] || (COUNTRIES[name].editions[CONFIG.vertical] && isWorld() && COUNTRIES[name].world) || COUNTRIES[name].editions[CONFIG.vertical] || "";
// A client's own reference for shipments: the initials of their name, the year and a running number.
export const shipmentRef = n => `${(CONFIG.company.name || "").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => w[0]).join("").slice(0, 4).toUpperCase() || "SHP"}/${new Date().getFullYear()}/${String(n).padStart(3, "0")}`;

export const overdueDays = () => saved().overdue || OVERDUE;
// 0 current, 1 caution, 2 overdue, 3 critical
export const ageBand = days => overdueDays().filter(limit => (days || 0) > limit).length;
export const ageBands = () => { const [a, b, c] = overdueDays(); return [["Current", `0–${a}`], ["Caution", `${a + 1}–${b}`], ["Overdue", `${b + 1}–${c}`], ["Critical", `${c}+`]].map(([name, days]) => ({ name, days })); };

export const invoicePrefix = () => saved().invoicePrefix || PREFIX;
// Numbers go on from the highest so far even after the prefix changes, so no two invoices share a number.
// `ahead` is how many were already made since `invoices` was loaded.
export const nextInvoiceId = (invoices, ahead = 0) => `${invoicePrefix()}-${String(Math.max(999, ...invoices.map(i => Number(/-(\d{1,9})$/.exec(i.id)?.[1]) || 0)) + 1 + ahead).padStart(4, "0")}`;

export const fiscalMonth = () => saved().fiscalMonth || (isWorld() ? 1 : FISCAL_MONTH);
const pad = n => String(n).padStart(2, "0"), lastDay = (y, m) => new Date(y, m, 0).getDate();
// The financial year a day falls in; `back` counts years before it.
export function fiscalYear(day, back = 0, start = fiscalMonth()) {
  const [y, m] = String(day).split("-").map(Number), first = (m >= start ? y : y - 1) - back;
  const endMonth = start === 1 ? 12 : start - 1, endYear = start === 1 ? first : first + 1;
  return { from: `${first}-${pad(start)}-01`, to: `${endYear}-${pad(endMonth)}-${pad(lastDay(endYear, endMonth))}`, label: start === 1 ? `${first}` : `${first}-${pad(endYear % 100)}` };
}
export function periods(today) {
  const [y, m] = today.split("-").map(Number), prev = m === 1 ? [y - 1, 12] : [y, m - 1], now = fiscalYear(today), last = fiscalYear(today, 1);
  return [
    { key: "all", label: "All time" },
    { key: "month", label: "This month", from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(lastDay(y, m))}` },
    { key: "last-month", label: "Last month", from: `${prev[0]}-${pad(prev[1])}-01`, to: `${prev[0]}-${pad(prev[1])}-${pad(lastDay(...prev))}` },
    { key: "year", ...now, label: `Financial year ${now.label}` },
    { key: "last-year", ...last, label: `Financial year ${last.label}` },
  ];
}
export const within = ({ from, to }) => row => { const d = String(row.date || "").slice(0, 10); return (!from || d >= from) && (!to || d <= to); };
