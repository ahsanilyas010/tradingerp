// Currency facts and rules shared by every edition: names, decimals, rounding, how an exchange rate is written, and when
// a workspace may still change its own currency. No React and no workspace state, so the tests and the sample data use it too.
//
// Convention: a rate is always "base currency per 1 unit of the foreign currency". The base currency is the one the
// workspace keeps its books in (CONFIG.currency).

const num = v => Number(v) || 0;

// ISO 4217 says rupee and rupiah have cents, but nobody trades in them, so they are kept in whole units.
const WHOLE = new Set("PKR IDR JPY KRW VND CLP ISK UGX TZS RWF BIF DJF GNF KMF PYG VUV XAF XOF XPF IQD IRR LBP LAK MMK SYP SOS YER AFN MGA MWK COP UZS KHR MNT".split(" "));
const THREE = new Set("KWD BHD OMR JOD TND LYD".split(" "));
export const decimals = code => (WHOLE.has(code) ? 0 : THREE.has(code) ? 3 : 2);
export const roundMoney = (amount, code) => { const f = 10 ** decimals(code), n = num(amount); return (Math.sign(n) * Math.round((Math.abs(n) + 1e-9) * f) / f) || 0; };
// Less than this is nothing: half of the smallest amount the currency is kept in.
export const halfUnit = code => 0.5 / 10 ** decimals(code);
export const isZero = (amount, code) => Math.abs(num(amount)) < halfUnit(code) - 1e-9;

const FALLBACK = "AED AUD BDT BHD CAD CHF CNY EGP EUR GBP HKD IDR INR JOD JPY KES KRW KWD LKR MAD MYR NGN NOK NZD OMR PHP PKR PLN QAR RUB SAR SEK SGD THB TRY TWD TZS UGX USD VND ZAR".split(" ");
// Metals, funds and test codes are in the ISO list too, but nobody invoices in them.
const NOT_MONEY = new Set("XAG XAU XBA XBB XBC XBD XDR XPD XPT XSU XTS XUA XXX BOV CHE CHW CLF COU MXV USN UYI UYW".split(" "));
export const CURRENCIES = (typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : FALLBACK).filter(c => !NOT_MONEY.has(c));
const known = new Set(CURRENCIES);
export const isCurrency = code => known.has(code);
const names = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "currency" }) : null;
export const currencyName = code => { try { return names?.of(code) || code; } catch { return code; } };

export const formatMoney = (amount, code, locale = "en-PK") => { const d = decimals(code); return `${code} ${roundMoney(amount, code).toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d })}`; };

// ── Writing a rate so that people can read it ──
// A weak currency is quoted per 1,000 (or per million): "IDR 1,000 = PKR 16.80", not "IDR 1 = PKR 0.0168".
export const rateUnit = rate => { let unit = 1; while (num(rate) > 0 && num(rate) * unit < 0.1 && unit < 1e6) unit *= 1000; return unit; };
export const rateNumber = (rate, unit = rateUnit(rate)) => { const v = num(rate) * unit; return v.toFixed(v >= 10 ? 2 : 4); };
export const rateText = (rate, code, base, unit = rateUnit(rate)) => `${code} ${unit.toLocaleString("en-PK")} = ${base} ${rateNumber(rate, unit)}`;
export const inverseText = (rate, code, base) => (num(rate) ? rateText(1 / rate, base, code) : "");

// ── Changing the base currency ──
// Everything saved is an amount in the base currency, so once there is one, changing the currency would quietly turn
// PKR 500,000 into USD 500,000. These records settle the currency for good.
const DOCUMENTS = {
  invoices: "invoices", vendors_purchases: "purchases", payments: "payments", expenses: "expenses", returns: "customer returns", bank_transactions: "bank transactions", cheques: "cheques",
  orders: "rider orders", order_payment_collections: "rider collections", pos_sales: "till sales", shifts: "till shifts", quotes: "quotations", sales_orders: "sales orders",
  projects: "projects", timesheets: "timesheets", retainers: "retainers", shipments: "shipments", lcs: "letters of credit", consignments: "consignments", production_orders: "production orders", batches: "production lots", complaints: "complaints",
};
const OPENING = { customers: ["customers with an opening balance", ["open_bal"]], vendors: ["vendors with an opening balance", ["open_bal"]], bank_accounts: ["accounts with an opening balance", ["opening_balance"]] };
// Prices and limits are not history. The numbers stay and are then read in the new currency, so the person is told.
const PRICES = { products: ["product prices", ["trade_price", "retail_price", "cost_price"]], customers: ["credit limits", ["credit_limit"]], staff: ["staff costs", ["cost"]], local_rates: ["local delivery rates", ["rate"]], boms: ["production costs", ["labour_cost", "overhead_cost"]] };
const count = (rows, fields) => (rows || []).filter(r => fields.some(f => num(r[f]))).length;

/** What stands in the way of a new base currency: `documents` forbid it, `prices` need a look afterwards. */
export function currencyUse(db) {
  const documents = Object.entries(DOCUMENTS).map(([t, label]) => ({ label, count: (db[t] || []).length }))
    .concat(Object.entries(OPENING).map(([t, [label, fields]]) => ({ label, count: count(db[t], fields) }))).filter(x => x.count);
  const prices = Object.entries(PRICES).map(([t, [label, fields]]) => ({ label, count: count(db[t], fields) })).filter(x => x.count);
  return { locked: documents.length > 0, documents, prices };
}
