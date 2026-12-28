// Customers billed and paying in a foreign currency, and foreign bank accounts. Run with: npm run test:rules
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sbPost, loadDb, getDb } from "./mockApi.js";
import { buildBlank } from "./seed.js";
import { PROFILES } from "./profiles.js";
import { balances, owedByCurrency } from "./settleRules.js";
import { bankBook, openingRate } from "./bankRules.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "./stockRules.js";
import { asIssued, carryTaxes, docAsIssued, invoiceSums, lineAsIssued } from "./taxDocs.js";
import { setConfig } from "../lib/config.js";
import { totalLines } from "../lib/taxes.js";
import { moveLine, movePrice, rateSince } from "../lib/exportCalc.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || "value"}: ${a} should be ${b}`);
const RATES = { USD: [["2026-01-01", 280], ["2026-02-01", 290]], EUR: [["2026-01-01", 300]] };
const rateAt = (code, day) => { const h = RATES[code] || []; return (h.filter(x => x[0] <= day).pop() || h[0] || [0, 0])[1]; };
const invoice = async (id, usd, { rate = 280, date = "2026-01-05", currency = "USD", before, lines } = {}) => sbPost("upsert_invoice", { invoice: { id, date, cust_id: "C1", cust_name: "Buyer", ...(before ? {} : { status: "Unpaid" }), ...invoiceSums(lines || [{ product_id: "", product_name: "Goods", qty: 1, rate: usd }], { currency, rate, before }) } });
const pay = (id, usd, rate, extra) => sbPost("upsert_payment", { payment: { id, date: "2026-01-20", type: "Received", party_id: "C1", currency: "USD", amount_fc: usd, fx_rate: rate, account_id: "", ...extra } });
const get = async id => (await sbPost("invoices")).find(i => i.id === id);
// Reads the books the way the screens do and checks that everything agrees.
const books = async () => {
  const [customers, invoices, purchases, payments, expenses, stock, returns] = await Promise.all(["customers", "invoices", "purchases", "payments", "expenses", "stock_summary", "returns"].map(a => sbPost(a))), db = getDb();
  const people = customers.map(c => ({ ...c, openBal: c.open_bal })), mine = payments.map(p => ({ ...p, partyId: p.party_id }));
  const balance = balances({ parties: people, documents: invoices.map(i => ({ ...i, custId: i.cust_id })), payments: mine, returns, type: "Received", docParty: "custId" })[0]?.balance ?? 0;
  const book = bankBook({ accounts: db.bank_accounts, transactions: db.bank_transactions, payments, expenses, currency: "PKR", rateAt }), profit = profitFigures({ invoices, purchases, expenses, payments, returns, rateGain: book.rateGain() });
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments: mine, expenses, returns, customers: people, accounts: book.valued, bank: book.typed })), stock });
  near(bs.ar, balance, "ledger against what the customer owes"); near(book.total, bs.cash, "accounts against the ledger"); near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit against the profit report");
  return { balance, book, bs, profit, owed: owedByCurrency({ invoices, payments, returns, custId: "C1", balance }) };
};

beforeEach(async () => {
  loadDb(buildBlank(PROFILES.exporter, { name: "T", email: "t@example.com" }), "exporter"); setConfig({ currency: "PKR", settings: { lists: {} } });
  await sbPost("upsert_customer", { customer: { id: "C1", name: "Buyer", mobile: "0300", open_bal: 5000 } });
  getDb().bank_accounts = [{ id: "P", name: "Rupees", type: "Bank", currency: "PKR", opening_balance: 1000 }, { id: "D", name: "Dollars", type: "Bank", currency: "USD", opening_balance: 0 }];
});

test("an invoice in dollars is owed in dollars and booked at the rate of its day", async () => {
  await invoice("I1", 1000.5);
  const i = await get("I1"); assert.deepEqual([i.total, i.total_fc, i.due_fc, i.due, i.status], [280140, 1000.5, 1000.5, 280140, "Unpaid"]);
  const { balance, owed, profit } = await books(); near(balance, 285140); near(owed.foreign[0].fc, 1000.5); near(owed.rest, 5000); near(profit.revenue, 280140);
});
test("receipts settle it at its own rate, and the difference is a gain or a loss", async () => {
  await invoice("I1", 1000); await pay("P1", 400, 285, { ref_id: "I1", account_id: "P" });
  let i = await get("I1"); assert.deepEqual([i.status, i.due_fc, i.due], ["Partial", 600, 168000]);
  near((await books()).profit.exchange, -2000);
  await pay("P2", 600, 270, { ref_id: "I1", account_id: "P" }); i = await get("I1"); assert.deepEqual([i.status, i.due_fc, i.due], ["Paid", 0, 0]);
  const b = await books(); near(b.profit.exchange, 4000); near(b.balance, 5000); near(b.book.balance.P, 1000 + 400 * 285 + 600 * 270);
  await sbPost("delete_payment", { id: "P1" }); i = await get("I1"); assert.deepEqual([i.status, i.due_fc], ["Partial", 400]); await books();
});
test("the last part takes the exact rest, so nothing is left in either currency", async () => {
  await invoice("I1", 100, { rate: 277.77 });
  for (const [k, x] of [33.33, 33.33, 33.34].entries()) await pay(`P${k}`, x, 280, { ref_id: "I1" });
  const i = await get("I1"); assert.deepEqual([i.status, i.due_fc, i.due, i.paid], ["Paid", 0, 0, 27777]); near((await books()).balance, 5000);
});
test("money paid ahead waits in its currency and settles the next invoice", async () => {
  await pay("P1", 500, 290); let b = await books(); near(b.owed.foreign[0].fc, -500); near(b.owed.rest, 5000);
  await invoice("I1", 300); await invoice("I2", 400);
  assert.deepEqual([(await get("I1")).status, (await get("I2")).status, (await get("I2")).due_fc], ["Paid", "Partial", 200]);
  b = await books(); near(b.owed.foreign[0].fc, 200); near(b.profit.exchange, -5000);
});
test("more than the invoice goes to the customer's other invoices in that currency only", async () => {
  await invoice("I1", 100, { date: "2026-01-02" }); await invoice("I2", 100); await invoice("I3", 100, { currency: "EUR", rate: 300 });
  await sbPost("upsert_invoice", { invoice: { id: "I4", date: "2026-01-01", cust_id: "C1", cust_name: "Buyer", status: "Unpaid", total: 1000 } });
  await pay("P1", 150, 280, { ref_id: "I2" });
  assert.deepEqual(await Promise.all(["I1", "I2", "I3", "I4"].map(async id => (await get(id)).status)), ["Partial", "Paid", "Unpaid", "Unpaid"]); await books();
  await sbPost("upsert_payment", { payment: { id: "P2", date: "2026-01-21", type: "Received", party_id: "C1", amount: 50000 } });
  assert.deepEqual([(await get("I3")).status, (await get("I4")).status], ["Unpaid", "Paid"], "rupees never settle a foreign invoice"); await books();
});
test("a receipt pays the invoice it names first, even when an older one is open", async () => {
  for (const [id, day] of [["I1", "05"], ["I2", "06"], ["I3", "07"]]) await invoice(id, 100, { date: `2026-01-${day}` });
  await pay("P1", 150, 280, { ref_id: "I2" });
  assert.deepEqual([(await get("I1")).due_fc, (await get("I2")).due_fc, (await get("I3")).due_fc], [50, 0, 100]);
});
test("an invoice and its payment must be in one currency", async () => {
  await invoice("I1", 100);
  await assert.rejects(sbPost("upsert_payment", { payment: { id: "P1", type: "Received", party_id: "C1", ref_id: "I1", amount: 100 } }), /in USD/);
  await assert.rejects(pay("P1", 100, 300, { ref_id: "I1", currency: "EUR" }), /in USD/); await assert.rejects(pay("P1", 100, 0), /exchange rate/);
  assert.equal((await sbPost("payments")).length, 0);
  await pay("P1", 50, 280, { ref_id: "I1" }); const before = await get("I1");
  await assert.rejects(invoice("I1", 100, { currency: "PKR", before }), /cannot change/); assert.equal((await get("I1")).currency, "USD");
});
test("changing the amount or the rate works out again what was settled", async () => {
  await invoice("I1", 1000); await pay("P1", 1000, 285, { ref_id: "I1" });
  await invoice("I1", 1200, { rate: 290, before: await get("I1") });
  let i = await get("I1"); assert.deepEqual([i.status, i.due_fc, i.due, i.total], ["Partial", 200, 58000, 348000]); near((await books()).profit.exchange, 5000);
  await invoice("I1", 600, { before: i }); i = await get("I1"); assert.equal(i.status, "Paid"); near((await books()).owed.foreign[0].fc, -400);
});
test("a voided invoice gives its money back, and restoring it takes it again", async () => {
  await invoice("I1", 1000); await pay("P1", 1000, 285, { ref_id: "I1" }); const i = await get("I1");
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED", total: 0 } }); near((await books()).owed.foreign[0].fc, -1000);
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: i.status, total: i.total } }); const b = await books(); assert.equal((await get("I1")).status, "Paid"); near(b.balance, 5000); assert.equal(b.owed.foreign.length, 0);
  await sbPost("delete_invoice", { id: "I1" }); near((await books()).owed.foreign[0].fc, -1000);
});
test("an invoice can go back to the books' own currency", async () => {
  await invoice("I1", 1000); await invoice("I1", 1000, { currency: "PKR", before: await get("I1") });
  const i = await get("I1"); assert.deepEqual([i.total, i.total_fc, i.due, i.currency], [1000, null, 1000, null]); await books();
});
test("goods sent back lower the dollars that are owed", async () => {
  await sbPost("insert_product", { product: { id: "A", name: "A", cost_price: 100, current_stock: 10 } });
  await invoice("I1", 0, { lines: [{ product_id: "A", product_name: "A", qty: 4, rate: 25 }] }); await pay("P1", 30, 285, { ref_id: "I1" });
  await sbPost("admin_create_return", { cust_id: "C1", gas_invoice_id: "I1", items: [{ product_id: "A", qty: 1, trade_price: 7000 }] });
  let i = await get("I1"); assert.deepEqual([i.due_fc, i.due, i.status], [45, 12600, "Partial"]); await books();
  await invoice("I1", 0, { rate: 290, before: i, lines: [{ product_id: "A", product_name: "A", qty: 4, rate: 25 }] }); await books();
  await pay("P2", (await get("I1")).due_fc, 285, { ref_id: "I1" }); i = await get("I1"); assert.deepEqual([i.due_fc, i.due, i.status], [0, 0, "Paid"]); await books();
});
test("taxes are worked out in the customer's currency and booked in the client's", async () => {
  setConfig({ settings: { lists: {}, taxes: [{ id: "v", name: "VAT", rate: 10, kind: "percent", on: "both", auto: true, claim: true }, { id: "e", name: "Excise", rate: 28, kind: "unit", on: "sales", auto: true, claim: true }] } });
  await invoice("I1", 0, { lines: [{ product_id: "", product_name: "Goods", qty: 3, rate: 33.33 }] });
  const i = await get("I1"), seen = asIssued(i); assert.deepEqual([seen.total, seen.taxes.map(t => t.amount)], [110.29, [10, 0.3]]);
  assert.deepEqual([i.total, i.taxes.map(t => t.amount), i.net_total], [30881, [2800, 84], 27997]); assert.equal(totalLines(seen, 99.99).at(-1).value, 110.29); await books();
});
test("a dollar account holds dollars and gains as the dollar rises", async () => {
  await invoice("I1", 1000); await pay("P1", 1000, 285, { ref_id: "I1", account_id: undefined });
  assert.equal((await sbPost("payments"))[0].account_id, "D", "the only account in that currency");
  const { book, profit } = await books(); near(book.balance.D, 1000); near(book.value.D, 290000); near(profit.exchange, -10000);
  near(book.rateGain("2026-01-01", "2026-01-31"), -5000, "January, at January's rate"); near(book.rateGain("2026-02-01", "2026-02-28"), 10000, "February");
});
test("moving dollars to a rupee account changes no profit beyond the rate", async () => {
  getDb().bank_accounts[1].opening_balance = 1000; getDb().bank_accounts[1].opening_rate = 280;
  getDb().bank_transactions = [{ id: "T1", date: "2026-02-03", account_id: "D", type: "Withdrawal", amount: 600, fx_rate: 288, transfer: "TR" }, { id: "T2", date: "2026-02-03", account_id: "P", type: "Deposit", amount: 172800, transfer: "TR" }];
  const { book, profit } = await books(); near(book.balance.D, 400); near(book.balance.P, 173800); near(profit.exchange, -(600 * 8 + 400 * 10));
});
test("a receipt never keeps pointing at a deleted invoice, or at one that changed currency", async () => {
  await invoice("I1", 100); await pay("P1", 100, 280, { ref_id: "I1" });
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED", total: 0 } }); await sbPost("delete_invoice", { id: "I1" });
  await invoice("I1", 5000, { currency: "PKR" }); await invoice("I2", 100);
  assert.deepEqual([(await get("I1")).status, (await get("I2")).status], ["Unpaid", "Paid"]); await books();
  await invoice("I3", 100); await pay("P3", 100, 280, { ref_id: "I3" }); await sbPost("upsert_invoice", { invoice: { id: "I3", status: "VOIDED", total: 0 } });
  await invoice("I3", 100, { currency: "PKR", before: await get("I3") }); await invoice("I4", 60); assert.equal((await get("I4")).status, "Paid"); await books();
});
const goods = async (id, qty, usd, rate) => invoice(id, 0, { rate, lines: [{ product_id: "A", product_name: "A", qty, rate: usd }] });
const sendBack = (id, qty, trade_price) => sbPost("admin_create_return", { cust_id: "C1", gas_invoice_id: id, items: [{ product_id: "A", qty, trade_price }] });
test("goods sent back on a paid invoice lower the next invoice in that currency", async () => {
  await sbPost("insert_product", { product: { id: "A", name: "A", cost_price: 100, current_stock: 50 } });
  await goods("I1", 4, 25, 280); await pay("P1", 100, 280, { ref_id: "I1" }); await sendBack("I1", 1, 7000);
  let b = await books(); near(b.owed.foreign[0].fc, -25); near(b.owed.rest, 5000);
  await sbPost("upsert_invoice", { invoice: { id: "R1", date: "2026-01-06", cust_id: "C1", cust_name: "Buyer", status: "Unpaid", total: 9000 } }); assert.equal((await get("R1")).due, 9000, "not an invoice in rupees");
  await goods("I2", 2, 25, 290); let i = await get("I2"); assert.deepEqual([i.due_fc, i.due, i.status], [25, 7250, "Partial"]);
  b = await books(); near(b.profit.exchange, 250, "the credit was worth 280 and settled dollars booked at 290");
  await goods("I3", 1, 10, 290); await pay("P2", 35, 290, { ref_id: "I2" }); assert.deepEqual([(await get("I2")).status, (await get("I3")).status], ["Paid", "Paid"]); await books();
  await sbPost("upsert_invoice", { invoice: { id: "I2", status: "VOIDED", total: 0 } }); b = await books(); near(b.owed.foreign[0].fc, -50);
});
test("correcting the rate of an invoice changes no dollars", async () => {
  setConfig({ settings: { lists: {}, taxes: [{ id: "v", name: "VAT", rate: 10, kind: "percent", on: "both", auto: true, claim: true }] } });
  await sbPost("insert_product", { product: { id: "A", name: "A", cost_price: 100, current_stock: 50 } });
  await goods("I1", 4, 25, 280); await sendBack("I1", 1, 7700); assert.equal((await get("I1")).due_fc, 82.5); await books();
  await invoice("I1", 0, { rate: 300, before: await get("I1"), lines: [{ product_id: "A", product_name: "A", qty: 4, rate: 25 }] });
  const i = await get("I1"), [r] = await sbPost("returns"); assert.deepEqual([i.due_fc, i.due, r.total, r.total_fc, r.tax_total, r.net_total], [82.5, 24750, 8250, 27.5, 750, 7500]); await books();
});
test("the form's lines add up in the customer's currency", () => {
  setConfig({ settings: { lists: {}, taxes: [{ id: "v", name: "VAT", rate: 10, kind: "percent", on: "both", auto: true, claim: true }] } });
  const sums = invoiceSums([{ product_id: "", qty: 1, rate: 1000 }], { currency: "USD", rate: 280 }), lines = sums.items.map(i => lineAsIssued(sums, i));
  assert.deepEqual(totalLines(asIssued(sums), lines.reduce((s, i) => s + i.total, 0)).map(r => r.value), [1000, 100, 1100]);
});
test("an opening balance keeps its rate until it is entered again", () => {
  const old = { id: "D", currency: "USD", opening_balance: 1000, opening_rate: 280 };
  assert.equal(openingRate(old, { ...old, name: "New name" }, 290), 280); assert.equal(openingRate({ ...old, opening_rate: undefined }, old, 290), undefined, "the first known rate still counts");
  assert.equal(openingRate(old, { ...old, currency: "IDR" }, 0.017), 0.017); assert.equal(openingRate(null, old, 290), 290); assert.equal(openingRate({ ...old, opening_balance: 0 }, old, 290), 290);
});
test("an accepted quotation keeps its dollars and is booked at the rate of the invoice's day", async () => {
  const items = [{ product_id: "", product_name: "Goods", qty: 3, rate: 33.33 }], line = i => ({ product_id: "", product_name: i.product_name, qty: i.qty, rate: i.rate, total: i.total });
  for (const taxes of [undefined, [{ id: "v", name: "VAT", rate: 10, kind: "percent", on: "both", auto: true, claim: true }]]) {
    setConfig({ settings: { lists: {}, taxes } });
    const quote = JSON.parse(JSON.stringify({ id: "QT-1", ...invoiceSums(items, { currency: "USD", rate: 280 }) })), seen = docAsIssued(quote);
    if (taxes) setConfig({ settings: { lists: {}, taxes: [{ ...taxes[0], rate: 50 }] } });   // a tax changed later is not what was agreed
    const sums = carryTaxes(quote, quote.items.map(line), 290); await sbPost("upsert_invoice", { invoice: { id: taxes ? "I2" : "I1", date: "2026-02-03", cust_id: "C1", cust_name: "Buyer", status: "Unpaid", ...sums } });
    const i = await get(taxes ? "I2" : "I1"), total = taxes ? 109.99 : 99.99;
    assert.deepEqual([seen.total, seen.items[0].rate, i.currency, i.total_fc, i.due_fc, i.fx_rate, i.total], [total, 33.33, "USD", total, total, 290, Math.round(total * 290)]);
    assert.deepEqual(asIssued(i).taxes?.map(t => t.amount), taxes && [10]); near(sums.items[0].total, 99.99 * 290); if (taxes) near(sums.items[0].net, 99.99 * 290);
    assert.equal(carryTaxes(quote, quote.items.map(line)).fx_rate, 280, "no rate for today: the quotation's"); await books();
  }
});
test("prices move between currencies only when both rates are known", () => {
  const rateOf = c => ({ PKR: 1, USD: 280, EUR: 300 })[c] || 0;
  assert.deepEqual([movePrice(2800, "PKR", "USD", rateOf), movePrice(10, "USD", "PKR", rateOf), movePrice(30, "USD", "EUR", rateOf), movePrice(5, "USD", "USD", rateOf), movePrice(2800, "PKR", "GBP", rateOf)], [10, 2800, 28, 5, 0]);
});
test("changing the currency of a form and back gives the price that was entered", () => {
  const rateOf = c => ({ PKR: 1, USD: 280 })[c] || 0, there = moveLine({ qty: 1, rate: "12345" }, "PKR", "USD", rateOf); assert.equal(there.rate, 44.09);
  assert.equal(moveLine(there, "USD", "PKR", rateOf).rate, 12345); assert.equal(moveLine({ ...there, rate: "50" }, "USD", "PKR", rateOf).rate, 14000, "typed over: 50 dollars");
  assert.equal(moveLine(moveLine({ rate: 12 }, "PKR", "GBP", rateOf), "GBP", "PKR", rateOf).rate, 12, "also without a rate");
});
test("a quotation is invoiced at a newer rate only if one was entered since", () => {
  const doc = { date: "2026-02-10", fx_rate: 295 }, h = date => [{ date: "2026-01-01", rate: 280 }, { date, rate: 300 }];
  assert.deepEqual([rateSince(h("2026-02-01"), doc), rateSince(h("2026-02-10"), doc), rateSince(h("2026-02-11"), doc), rateSince([], doc)], [295, 295, 300, 295]);
});
test("a fixed tax per unit stays the same amount in the books at another rate", () => {
  setConfig({ settings: { lists: {}, taxes: [{ id: "l", name: "Levy", rate: 50, kind: "unit", on: "both", auto: true, claim: true }, { id: "v", name: "VAT", rate: 10, kind: "percent", on: "both", auto: true, claim: true }] } });
  const quote = invoiceSums([{ product_id: "", product_name: "Goods", qty: 10, rate: 100 }], { currency: "USD", rate: 280 }), sums = carryTaxes(quote, quote.items, 350), of = (d, k) => d.taxes[k].amount;
  assert.equal(of(sums, 0), of(quote, 0)); assert.equal(of(sums, 1), 35000); assert.equal(sums.total, Math.round(quote.total_fc * 350)); assert.equal(sums.net_total + sums.tax_total, sums.total); assert.deepEqual(sums.fc.taxes.map(t => t.amount), quote.fc.taxes.map(t => t.amount));
});
