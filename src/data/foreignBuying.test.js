// Purchases, vendor payments and expenses in a foreign currency. Run with: npm run test:rules
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sbPost, loadDb, getDb } from "./mockApi.js";
import { buildBlank } from "./seed.js";
import { PROFILES } from "./profiles.js";
import { balances, owedByCurrency } from "./settleRules.js";
import { bankBook } from "./bankRules.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "./stockRules.js";
import { invoiceSums } from "./taxDocs.js";
import { setConfig } from "../lib/config.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || "value"}: ${a} should be ${b}`);
const line = (qty, rate, product_id = "A") => ({ product_id, product_name: "Goods", qty, rate });
const buy = async (id, items, { rate = 280, currency = "USD", date = "2026-01-05", before, ...more } = {}) => sbPost("upsert_purchase", { purchase: { id, date, vendor_id: "V1", ...invoiceSums(items, { currency, rate, before, side: "purchases" }), ...more } });
const pay = (id, usd, rate, extra) => sbPost("upsert_payment", { payment: { id, date: "2026-01-20", type: "Made", party_id: "V1", currency: "USD", amount_fc: usd, fx_rate: rate, account_id: "", ...extra } });
const get = async id => (await sbPost("purchases")).find(p => p.id === id);
const books = async () => {
  const [vendors, invoices, purchases, payments, expenses, stock] = await Promise.all(["vendors", "invoices", "purchases", "payments", "expenses", "stock_summary"].map(a => sbPost(a))), db = getDb();
  const people = vendors.map(v => ({ ...v, openBal: v.open_bal })), mine = payments.map(p => ({ ...p, partyId: p.party_id }));
  const balance = balances({ parties: people, documents: purchases.map(p => ({ ...p, vendorId: p.vendor_id })), payments: mine, type: "Made", docParty: "vendorId" })[0]?.balance ?? 0;
  const book = bankBook({ accounts: db.bank_accounts, transactions: [], payments, expenses, currency: "PKR", rateAt: () => 280 }), profit = profitFigures({ invoices, purchases, expenses, payments, returns: [], rateGain: book.rateGain() });
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments: mine, expenses, vendors: people, accounts: book.valued, bank: book.typed })), stock });
  near(bs.ap, balance, "ledger against what is owed"); near(book.total, bs.cash, "accounts against the ledger"); near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit against the profit report");
  return { balance, book, bs, profit, owed: owedByCurrency({ invoices: purchases, payments, custId: "V1", balance, type: "Made" }) };
};

beforeEach(async () => {
  loadDb(buildBlank(PROFILES.manufacturing || PROFILES.distribution, { name: "T", email: "t@example.com" }), "distribution"); setConfig({ currency: "PKR", settings: { lists: {} } });
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Supplier", open_bal: 5000 } });
  getDb().products = [{ id: "A", name: "Goods", category: "X", trade_price: 0, cost_price: 0, current_stock: 0 }];
  getDb().bank_accounts = [{ id: "P", name: "Rupees", type: "Bank", currency: "PKR", opening_balance: 1000 }, { id: "D", name: "Dollars", type: "Bank", currency: "USD", opening_balance: 1000 }];
});

test("a purchase in dollars is owed in dollars, and its goods cost what they are worth in the books", async () => {
  await buy("PO1", [line(10, 2.5)]);
  const p = await get("PO1"); assert.deepEqual([p.total, p.total_fc, p.due_fc, p.due, p.goods_value], [7000, 25, 25, 7000, 7000]);
  const a = getDb().products[0]; assert.deepEqual([a.current_stock, a.cost_price], [10, 700]);
  const { owed, balance } = await books(); near(balance, 12000); near(owed.foreign[0].fc, 25); near(owed.rest, 5000);
});
test("cents lost to rounding are not a separate cost", async () => {
  await buy("PO1", [line(3, 0.333)]); const p = await get("PO1");
  assert.equal(p.total_fc, 1); near(p.goods_value, 280); near(p.other_value, 0); await books();
});
test("payments settle it at its own rate, oldest first, and the difference is a gain or a loss", async () => {
  await buy("PO1", [line(1, 100)]); await buy("PO2", [line(1, 100)], { date: "2026-01-06" });
  await pay("P1", 150, 290, { account_id: "D" });
  assert.deepEqual([(await get("PO1")).due_fc, (await get("PO2")).due_fc, (await get("PO2")).due], [0, 50, 14000]);
  let b = await books(); near(b.profit.exchange, 0, "a loss on the rate paid, and the same gain on the dollars used"); near(b.book.balance.D, 850); near(b.owed.foreign[0].fc, 50);
  await pay("P2", 80, 270, { account_id: "P" }); b = await books(); near(b.owed.foreign[0].fc, -30, "paid ahead"); near(b.owed.rest, 5000);
  await buy("PO3", [line(1, 100)], { date: "2026-01-07" }); assert.equal((await get("PO3")).due_fc, 70, "money paid ahead settles the next one"); await books();
});
test("rupees and dollars never settle each other", async () => {
  await buy("PO1", [line(1, 100)]);
  await sbPost("upsert_payment", { payment: { id: "P1", date: "2026-01-20", type: "Made", party_id: "V1", amount: 50000, account_id: "" } });
  assert.equal((await get("PO1")).due_fc, 100); await books();
  await assert.rejects(sbPost("upsert_payment", { payment: { id: "P2", type: "Made", party_id: "V1", ref_id: "PO1", amount: 100 } }), /in USD/);
  await assert.rejects(pay("P2", 100, 0), /exchange rate/);
});
test("editing, deleting and going back to the books' currency", async () => {
  await buy("PO1", [line(1, 100)]); await pay("P1", 100, 285, { ref_id: "PO1" });
  await buy("PO1", [line(1, 120)], { before: await get("PO1") }); assert.equal((await get("PO1")).due_fc, 20); near((await books()).profit.exchange, 500, "a loss: the dollars cost more than the purchase was booked at");
  await assert.rejects(buy("PO1", [line(1, 100)], { currency: "PKR", before: await get("PO1") }), /cannot change/);
  await sbPost("delete_payment", { id: "P1" }); await buy("PO1", [line(1, 100)], { currency: "PKR", before: await get("PO1") });
  const p = await get("PO1"); assert.deepEqual([p.total, p.total_fc, p.currency, p.due_fc], [100, null, null, undefined]); near((await books()).balance, 5100);
  await buy("PO2", [line(1, 50)]); await pay("P2", 50, 280, { ref_id: "PO2" }); await sbPost("delete_purchase", { id: "PO2" }); near((await books()).owed.foreign[0].fc, -50);
});
test("a non-claimable tax is part of the cost, in the books' currency", async () => {
  setConfig({ currency: "PKR", settings: { lists: {}, taxes: [{ id: "g", name: "GST", rate: 10, kind: "percent", on: "purchases", auto: true, claim: true }, { id: "d", name: "Duty", rate: 5, kind: "percent", on: "purchases", auto: true, claim: false }] } });
  await buy("PO1", [line(10, 10)]); const p = await get("PO1");
  assert.deepEqual([p.total_fc, p.total, p.tax_claimed], [115, 32200, 2800]); near(p.goods_value, 29400); near(getDb().products[0].cost_price, 2940); await books();
});
test("the exporter's payments, divided by hand, still count for what is open", async () => {
  await buy("PO1", [line(1, 100)], { moves_stock: false, status: "Ordered" });
  await pay("P1", 40, 285, { kind: "Settlement", ref_id: "PO1", amount: 11200 });
  assert.equal((await get("PO1")).due_fc, 60);
});
test("an expense in dollars comes out of the dollar account", async () => {
  await sbPost("upsert_expense", { expense: { id: "E1", date: "2026-01-10", category: "Travel", amount: 28500, currency: "USD", amount_fc: 100, fx_rate: 285 } });
  assert.equal(getDb().expenses[0].account_id, "D"); let b = await books(); near(b.book.balance.D, 900); near(b.profit.expenses, 28500);
  await sbPost("upsert_expense", { expense: { id: "E1", amount: 500, account_id: "P", currency: null, amount_fc: null, fx_rate: null } }); b = await books(); near(b.book.balance.D, 1000); near(b.book.balance.P, 500);
});
