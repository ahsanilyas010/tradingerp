// What a customer's return does to stock, sales, profit and what they owe. Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initDb, getDb, sbPost } from "./mockApi.js";
import { balances } from "./settleRules.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "./stockRules.js";

let db;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || "value"}: ${a} should be ${b}`);
const line = (qty, rate = 200) => ({ product_id: "W", product_name: "Widget", qty, rate, total: qty * rate });
const sell = (id, qty, more = {}) => sbPost("upsert_invoice", { invoice: { id, date: "2026-01-02", cust_id: "C", total: qty * 200, status: "Unpaid", items: [line(qty)], ...more } });
const back = (qty, more = {}) => sbPost("admin_create_return", { cust_id: "C", items: [{ product_id: "W", qty, trade_price: 200 }], ...more });
const pay = (id, amount, ref_id) => sbPost("upsert_payment", { payment: { id, date: "2026-01-03", type: "Received", party_id: "C", amount, ref_id } });
const inv = async id => (await sbPost("invoices")).find(i => i.id === id);
beforeEach(async () => {
  initDb("exporter"); db = getDb();
  ["vendors", "invoices", "invoice_items", "vendors_purchases", "purchase_items", "payments", "expenses", "production_orders", "returns", "return_items", "stores"].forEach(t => { db[t] = []; });
  db.customers = [{ id: "C", name: "Buyer", open_bal: 0 }, { id: "D", name: "Other", open_bal: 0 }];
  db.products = [{ id: "W", name: "Widget", type: "finished", category: "Goods", trade_price: 200, cost_price: 0, current_stock: 0 }];
  await sbPost("upsert_purchase", { purchase: { id: "PO", date: "2026-01-01", vendor_id: "V", total: 1000, items: [line(10, 100)] } });
});
const books = async () => {
  const [invoices, purchases, payments, expenses, returns, customers, stock] = await Promise.all(["invoices", "purchases", "payments", "expenses", "returns", "customers", "stock_summary"].map(a => sbPost(a)));
  const profit = profitFigures({ invoices, purchases, expenses, payments, returns });
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments, expenses, returns })), stock });
  const owed = balances({ parties: customers, documents: invoices, payments: payments.map(p => ({ ...p, partyId: p.party_id })), returns, type: "Received", docParty: "cust_id" }).reduce((s, r) => s + r.balance, 0);
  near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit against the profit report"); near(bs.ar, owed, "receivables against customer balances");
  return { profit, bs, owed, stock: db.products[0].current_stock };
};

test("goods come back at the cost they left with, and sales, cost and debt go down", async () => {
  await sell("I1", 4); await back(1, { gas_invoice_id: "I1" });
  const r = await books(); assert.equal(r.stock, 7); near(r.profit.revenue, 600); near(r.profit.returned, 200); near(r.profit.net, 300); near(r.owed, 600); near(r.bs.adjustments, 0);
  const i = await inv("I1"); near(i.due, 600); near(i.returned, 200); assert.equal(i.status, "Partial");
});
test("damaged goods stay out of stock and remain a cost", async () => {
  await sell("I1", 4); await back(1, { gas_invoice_id: "I1", restocked: false });
  const r = await books(); assert.equal(r.stock, 6); near(r.profit.net, 200); near(r.bs.adjustments, 0);
});
test("a return on a paid invoice becomes credit for the next open one", async () => {
  await sell("I1", 4); await pay("P1", 800, "I1"); await sell("I2", 2, { date: "2026-01-04" });
  await back(1, { gas_invoice_id: "I1" });
  assert.equal((await inv("I1")).status, "Paid"); near((await inv("I2")).due, 200); near((await books()).owed, 200);
});
test("a payment after a return only settles what is left", async () => {
  await sell("I1", 4); await sell("I2", 2, { date: "2026-01-04" }); await back(1, { gas_invoice_id: "I1" });
  await pay("P1", 700); assert.equal((await inv("I1")).status, "Paid"); near((await inv("I2")).due, 300); near((await books()).owed, 300);
});
test("nobody can return more than was sold, or from someone else's invoice", async () => {
  await sell("I1", 4); await back(3, { gas_invoice_id: "I1" });
  await assert.rejects(back(2, { gas_invoice_id: "I1" }), /Only 1 of Widget/); await assert.rejects(back(1, { gas_invoice_id: "I1", cust_id: "D" }), /not an open or paid invoice/);
  await assert.rejects(back(1, { cust_id: undefined }), /Choose the customer/); await assert.rejects(back(0), /valid quantity/);
  assert.equal((await books()).stock, 9);
});
test("deleting a return undoes all of it", async () => {
  await sell("I1", 4); const before = await books(); const { id } = await back(4, { gas_invoice_id: "I1" }); assert.equal((await inv("I1")).status, "Paid");
  await sbPost("delete_return", { id }); assert.deepEqual(await books(), before); assert.equal((await inv("I1")).status, "Unpaid");
});
test("an invoice with a return cannot be voided, deleted or cut below what came back", async () => {
  await sell("I1", 4); await back(2, { gas_invoice_id: "I1" });
  await assert.rejects(sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED" } }), /Delete the return first/); await assert.rejects(sbPost("delete_invoice", { id: "I1" }), /Delete the return first/);
  await assert.rejects(sell("I1", 1), /cannot have fewer/); await sell("I1", 3, { status: undefined }); near((await inv("I1")).due, 200); await books();
});
test("returns saved before these rules change nothing", async () => {
  await sell("I1", 4); const before = await books(); db.returns.push({ id: "old", return_no: 301, store_id: "S", gas_invoice_id: "I1", total: 200, created_at: "2026-01-02" });
  assert.deepEqual(await books(), before);
});
