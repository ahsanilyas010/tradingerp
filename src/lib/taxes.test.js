// The client's own taxes: the sums, what documents remember, and what they do to profit and the books.
// Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initDb, getDb, sbPost } from "../data/mockApi.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "../data/stockRules.js";
import { balances } from "../data/settleRules.js";
import { carryTaxes, priceWithTax, withTaxes } from "../data/taxDocs.js";
import { buildInvoiceHtml } from "./invoiceDoc.js";
import { CONFIG, setConfig } from "./config.js";
import { cleanSettings } from "./settings.js";
import { cleanTaxes, splitLine, taxDocument, taxReport, totalLines } from "./taxes.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || "value"}: ${a} should be ${b}`);
const T = (id, rate, more = {}) => ({ id, name: id.toUpperCase(), rate, kind: "percent", on: "both", compound: false, auto: true, claim: true, ...more });
const use = (taxes, more = {}) => setConfig({ settings: cleanSettings({ taxes, ...more }, "distribution") });
const line = (qty, rate, more = {}) => ({ product_id: "W", product_name: "Widget", qty, rate, ...more });
const sell = (id, items, more = {}) => sbPost("upsert_invoice", { invoice: { id, date: "2026-01-02", cust_id: "C", cust_name: "Buyer", status: "Unpaid", ...withTaxes("sales", items), ...more } });
const buy = (id, items) => sbPost("upsert_purchase", { purchase: { id, date: "2026-01-01", vendor_id: "V", ...withTaxes("purchases", items) } });
const row = async (list, id) => (await sbPost(list)).find(x => x.id === id);
let db;
beforeEach(() => {
  setConfig({ currency: "USD", taxRate: 18, vertical: "distribution", settings: { lists: {} } });
  initDb("distribution"); db = getDb();
  ["invoices", "invoice_items", "vendors_purchases", "purchase_items", "payments", "expenses", "production_orders", "returns", "return_items", "stores", "bank_transactions"].forEach(t => { db[t] = []; });
  db.customers = [{ id: "C", name: "Buyer", open_bal: 0 }]; db.vendors = [{ id: "V", name: "Seller", open_bal: 0 }];
  db.products = [{ id: "W", name: "Widget", type: "finished", trade_price: 200, cost_price: 0, current_stock: 0 }, { id: "X", name: "Exempt item", type: "finished", trade_price: 50, cost_price: 20, current_stock: 10, tax_ids: [] }];
});
const books = async () => {
  const [invoices, purchases, payments, expenses, returns, customers, stock] = await Promise.all(["invoices", "purchases", "payments", "expenses", "returns", "customers", "stock_summary"].map(a => sbPost(a)));
  const profit = profitFigures({ invoices, purchases, expenses, payments, returns }), tb = trialBalance(buildJournal({ invoices, purchases, payments, expenses, returns })), bs = balanceSheet({ tb, stock });
  const owed = balances({ parties: customers.map(c => ({ ...c, openBal: c.open_bal })), documents: invoices, payments: payments.map(p => ({ ...p, partyId: p.party_id })), returns, type: "Received", docParty: "cust_id" }).reduce((s, r) => s + r.balance, 0);
  near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit against the report"); near(bs.ar, owed, "receivables");
  return { profit, bs, report: taxReport({ invoices, purchases, returns, estimate: CONFIG.taxRate }) };
};

test("several taxes on one line, one of them charged on top of the other", () => {
  const x = splitLine(100, 1, [T("a", 10), T("b", 5, { compound: true })], false);
  near(x.amounts[0], 10); near(x.amounts[1], 5.5); near(x.gross, 115.5);
  const back = splitLine(115.5, 1, [T("a", 10), T("b", 5, { compound: true })], true);
  near(back.net, 100); near(back.amounts[1], 5.5);
});
test("a fixed tax per unit works both ways, and never makes a price negative", () => {
  const t = [T("levy", 2, { kind: "unit" }), T("vat", 10, { compound: true })];
  near(splitLine(100, 5, t, false).gross, 121); near(splitLine(121, 5, t, true).net, 100);
  const free = splitLine(5, 5, t, true); assert.equal(free.net, 0); near(free.amounts.reduce((a, b) => a + b, 0), 5);
});
test("before tax plus taxes is always exactly the total, whatever the rounding", () => {
  for (const currency of ["USD", "PKR", "KWD"]) for (const included of [true, false]) for (let i = 1; i < 200; i++) {
    setConfig({ currency });
    const d = taxDocument([line(i, 1.37 * i), line(3, 0.33 * i)], { taxes: [T("a", 17.5), T("b", 3.3, { compound: true })], included, idsFor: () => ["a", "b"] });
    near(d.net_total + d.tax_total, d.total); near(d.taxes.reduce((s, t) => s + t.amount, 0), d.tax_total);
    if (included) near(d.total, taxDocument([line(i, 1.37 * i), line(3, 0.33 * i)], { taxes: [] }).total);
  }
});
test("a discount lowers the tax with the price", () => {
  const d = taxDocument([line(1, 118)], { taxes: [T("a", 18)], included: true, discount: 59, idsFor: () => ["a"] });
  near(d.total, 59); near(d.tax_total, 9); near(d.net_total, 50);
  assert.deepEqual(totalLines(d, 118).map(r => r.label), ["Subtotal", "Discount", "Total", "Before tax", "Includes A 18%"]);
});
test("only taxes that make sense are kept, and having none at all is a choice too", () => {
  assert.equal(cleanTaxes(undefined), undefined); assert.deepEqual(cleanTaxes([]), []);
  assert.deepEqual(cleanTaxes([T("a", 5), { name: "", rate: 5 }, { name: "x", rate: "" }, { name: "y", rate: -1 }, { name: "z", rate: "abc" }, T("a", 9), T("zero", 0)]).map(t => t.id), ["a", "zero"]);
  assert.deepEqual(cleanSettings({ taxes: [] }, "distribution").taxes, []); assert.ok(!("taxes" in cleanSettings({}, "distribution")));
});
test("a workspace that has not set taxes up works as before", async () => {
  await buy("P", [line(10, 100)]); await sell("I", [line(2, 200)]);
  const i = await row("invoices", "I"); assert.ok(!("taxes" in i)); near(i.total, 400);
  const b = await books(); near(b.profit.revenue, 400); near(b.bs.tax, 0); assert.ok(b.report.estimated); near(b.report.charged, 400 * 18 / 118);
});
test("tax is added to the invoice, but is neither income nor cost", async () => {
  use([T("vat", 20)]); await buy("P", [line(10, 100)]); await sell("I", [line(2, 200)]);
  near((await row("purchases", "P")).total, 1200); near((await row("invoices", "I")).total, 480); near(db.products[0].cost_price, 100, "unit cost without tax");
  const b = await books(); near(b.profit.revenue, 400); near(b.profit.net, 200); near(b.bs.tax, 80 - 200); near(b.report.due, -120); assert.ok(!b.report.estimated);
});
test("a tax that cannot be claimed back is part of what the goods cost", async () => {
  use([T("vat", 20, { claim: false })]); await buy("P", [line(10, 100)]);
  near(db.products[0].cost_price, 120); const b = await books(); near(b.bs.tax, 0); near(b.report.claimed, 0); near(b.report.rows[0].notClaimed, 200); near(b.profit.net, 0);
});
test("prices that include tax keep the total the person typed", async () => {
  use([T("vat", 25)], { salesPricesIncludeTax: true, purchasePricesIncludeTax: true }); await buy("P", [line(10, 125)]); await sell("I", [line(2, 250)]);
  const i = await row("invoices", "I"); near(i.total, 500); near(i.net_total, 400); near(db.products[0].cost_price, 100);
  near((await books()).profit.net, 200); near(priceWithTax("W", 250), 250);
});
test("exempt products and purchase-only taxes stay off the invoice", async () => {
  use([T("vat", 20), T("import", 5, { on: "purchases" }), T("special", 3, { auto: false })]);
  await sell("I", [line(1, 200), { product_id: "X", product_name: "Exempt item", qty: 1, rate: 50 }]);
  const i = await row("invoices", "I"); assert.deepEqual(i.taxes.map(t => [t.id, t.amount]), [["vat", 40]]); near(i.exempt_total, 50); near(i.total, 290); near((await books()).report.exemptSales, 50);
  near(priceWithTax("X", 50), 50); near(priceWithTax("W", 200), 240);
});
test("a saved invoice keeps its tax when the rate changes, also when it is edited", async () => {
  use([T("vat", 20)]); await buy("P", [line(10, 100)]); await sell("I", [line(2, 200)]);
  use([T("vat", 5), T("new", 1)]); const before = await row("invoices", "I"); near(before.tax_total, 80);
  const items = await sbPost("invoice_items", { invoice_id: "I" });
  await sell("I", [], withTaxes("sales", [line(3, 200, { tax_ids: items[0].tax_ids })], { before }));
  near((await row("invoices", "I")).tax_total, 120); await sell("J", [line(1, 200)]); near((await row("invoices", "J")).tax_total, 12); await books();
});
test("an invoice from before taxes were set up stays without", async () => {
  await sell("I", [line(2, 200)]); use([T("vat", 20)]);
  const before = await row("invoices", "I"), again = withTaxes("sales", [line(2, 200)], { before }); assert.ok(!("taxes" in again)); near(again.total, 400);
  near(withTaxes("sales", [line(1, 100, { tax_ids: ["vat"] }), line(1, 100)], { before }).total, 220, "only the chosen line is taxed");
  await sell("K", [line(1, 100)], { taxes: undefined, tax_total: undefined, total: 100 }); assert.deepEqual((await row("invoices", "K")).taxes, [], "a new document without taxes is not estimated later");
});
test("a return takes its share of the tax back, and a full return leaves nothing owed", async () => {
  use([T("vat", 17), T("levy", 2.5, { compound: true })]); await buy("P", [line(10, 100)]); await sell("I", [line(3, 33.33)]);
  use([T("vat", 50)]); const i = await row("invoices", "I"), l = (await sbPost("invoice_items", { invoice_id: "I" }))[0], price = Math.round(l.gross / l.qty * 1e4) / 1e4;
  const one = await sbPost("admin_create_return", { cust_id: "C", gas_invoice_id: "I", items: [{ product_id: "W", qty: 1, trade_price: price }] }); near(one.tax_total, i.tax_total / 3); await books();
  await sbPost("admin_create_return", { cust_id: "C", gas_invoice_id: "I", items: [{ product_id: "W", qty: 2, trade_price: price }] });
  assert.equal((await row("invoices", "I")).status, "Paid"); const b = await books(); near(b.profit.revenue, 0, "sales"); near(b.report.charged, 0, "tax charged");
});
test("an invoice made from a quotation keeps the taxes that were quoted", () => {
  use([T("vat", 20)]); const quote = withTaxes("sales", [line(2, 100)]); use([T("vat", 5)]);
  const inv = carryTaxes(quote, quote.items.map(i => ({ product_id: i.product_id, qty: i.qty, rate: i.rate, total: 200 }))); near(inv.total, 240); assert.equal(inv.taxes[0].rate, 20); assert.deepEqual(inv.items[0].tax_ids, ["vat"]);
});
test("the printed invoice names every tax, and text typed in a name cannot run", async () => {
  use([T("vat", 20, { name: "MwSt <b>" }), T("zero", 0, { name: "Zero" })]); await sell("I", [line(2, 200)]);
  const html = buildInvoiceHtml("I"); assert.match(html, /MwSt &lt;b&gt; 20%/); assert.match(html, /Zero 0%/); assert.ok(!html.includes("<b>MwSt") && !html.includes("MwSt <b>"));
});
test("tax paid to the government settles what is owed and is not a cost", () => {
  const j = buildJournal({ invoices: [{ id: "I", date: "2026-01-01", total: 120, tax_total: 20, cogs: 0 }], purchases: [], payments: [], expenses: [], bank: [{ id: "B", date: "2026-02-01", type: "Withdrawal", amount: 20, purpose: "Tax paid or refunded" }] });
  const bs = balanceSheet({ tb: trialBalance(j), stock: {} }); near(bs.tax, 0); near(bs.profit, 100); near(bs.funding, 0); near(bs.assets, bs.liabilitiesAndEquity);
});
