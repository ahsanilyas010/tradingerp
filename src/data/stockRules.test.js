// What every purchase, sale and production run must do to stock, cost and profit. Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initDb, getDb, onDbChange, sbPost } from "./mockApi.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "./stockRules.js";

let db;
const TABLES = ["customers", "vendors", "invoices", "invoice_items", "vendors_purchases", "purchase_items", "payments", "expenses", "boms", "production_orders"];
beforeEach(() => {
  initDb("manufacturing"); db = getDb();
  TABLES.forEach(t => { db[t] = []; });
  db.products = [
    { id: "W", name: "Widget", type: "finished", category: "Goods", trade_price: 200, cost_price: 0, current_stock: 0 },
    { id: "R", name: "Resin", type: "raw", category: "Raw Material", trade_price: 0, cost_price: 0, current_stock: 0 },
    { id: "S", name: "Repair", type: "service", category: "Service", trade_price: 500, cost_price: 390, current_stock: 0 },
  ];
});
const P = id => db.products.find(p => p.id === id);
const line = (product_id, qty, rate) => ({ product_id, product_name: product_id, qty, rate, total: qty * rate });
const total = items => items.reduce((s, i) => s + i.total, 0);
const buy = (id, items, more = {}) => sbPost("upsert_purchase", { purchase: { id, date: "2026-01-01", vendor_id: "V", total: total(items), items, ...more } });
const sell = (id, items, more = {}) => sbPost("upsert_invoice", { invoice: { id, date: "2026-01-02", cust_id: "C", total: total(items), status: "Unpaid", items, ...more } });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || "value"}: ${a} should be ${b}`);
const books = async (opening = 0) => {
  const [invoices, purchases, payments, expenses, stock] = await Promise.all(["invoices", "purchases", "payments", "expenses", "stock_summary"].map(a => sbPost(a)));
  const profit = profitFigures({ invoices, purchases, expenses, payments });
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments: payments.map(p => ({ ...p, partyId: p.party_id })), expenses, accounts: [{ id: "B", name: "Bank", opening_balance: opening }] })), stock });
  near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit against the profit report");
  return { profit, bs, stock };
};

test("buying adds stock and selling takes it out; only what was sold is a cost", async () => {
  await buy("PO1", [line("W", 10, 100)]);
  assert.equal(P("W").current_stock, 10); assert.equal(P("W").cost_price, 100);
  assert.equal((await books()).profit.net, 0, "unsold goods are not a loss");
  await sell("I1", [line("W", 4, 200)]);
  assert.equal(P("W").current_stock, 6);
  const { profit, bs } = await books();
  near(profit.net, 400); near(bs.inventory, 600); near(bs.adjustments, 0);
});
test("cost is the weighted average of what was bought", async () => {
  await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 30, 120)]);
  near(P("W").cost_price, 115);
  await sell("I1", [line("W", 10, 200)]);
  near(P("W").cost_price, 115); near((await books()).bs.inventory, 30 * 115);
});
test("saving the same document again moves nothing", async () => {
  await buy("PO1", [line("W", 10, 100)]); await buy("PO1", [line("W", 10, 100)]);
  await sell("I1", [line("W", 4, 200)]); await sell("I1", [line("W", 4, 200)]);
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: "Paid" } });
  assert.equal(P("W").current_stock, 6);
});
test("editing moves the difference", async () => {
  await buy("PO1", [line("W", 10, 100)]); await sell("I1", [line("W", 4, 200)]);
  await sell("I1", [line("W", 7, 200)]); assert.equal(P("W").current_stock, 3);
  await buy("PO1", [line("W", 12, 100)]); assert.equal(P("W").current_stock, 5);
  near((await books()).bs.adjustments, 0);
});
test("editing an invoice keeps the status and the cost at the time of sale", async () => {
  await buy("PO1", [line("W", 10, 100)]); await sell("I1", [line("W", 4, 200)]); await buy("PO2", [line("W", 6, 300)]);
  await sell("I1", [line("W", 4, 250)], { status: undefined });
  const [inv] = await sbPost("invoices"); assert.equal(inv.status, "Unpaid"); near(inv.cogs, 400);
  near((await books()).bs.adjustments, 0);
});
test("voiding puts goods back, undoing the void takes them out again", async () => {
  await buy("PO1", [line("W", 10, 100)]); await sell("I1", [line("W", 4, 200)]);
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED", total: 0 } });
  assert.equal(P("W").current_stock, 10); assert.equal((await books()).profit.net, 0);
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: "Unpaid", total: 800 } });
  assert.equal(P("W").current_stock, 6); near((await books()).profit.net, 400);
});
test("deleting reverses, and deleting a voided invoice does not reverse twice", async () => {
  await buy("PO1", [line("W", 10, 100)]); await sell("I1", [line("W", 4, 200)]);
  await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED", total: 0 } }); await sbPost("delete_invoice", { id: "I1" });
  assert.equal(P("W").current_stock, 10);
  await sbPost("delete_purchase", { id: "PO1" });
  assert.equal(P("W").current_stock, 0); assert.equal(db.purchase_items.length, 0);
});
test("goods on order are not in stock until received, and are not a cost", async () => {
  await buy("PO1", [line("W", 10, 100)], { status: "Ordered" });
  assert.equal(P("W").current_stock, 0);
  let b = await books(); near(b.stock.in_transit, 1000); assert.equal(b.profit.net, 0);
  for (let i = 0; i < 2; i++) await sbPost("upsert_purchase", { purchase: { id: "PO1", status: "Received", moves_stock: true } });
  assert.equal(P("W").current_stock, 10); b = await books(); near(b.stock.in_transit, 0); near(b.bs.adjustments, 0);
});
test("screens that move stock themselves are not counted twice", async () => {
  await buy("PO1", [line("W", 10, 100)]);
  await sbPost("adjust_stock", { pid: "W", delta: -4 }); await sell("I1", [line("W", 4, 200)], { moves_stock: false });
  assert.equal(P("W").current_stock, 6);
  const { profit, bs } = await books(); near(profit.cogs, 400); near(bs.adjustments, 0);
});
test("documents from before this rule never change stock later", async () => {
  db.invoices.push({ id: "OLD", date: "2025-01-01", cust_id: "C", total: 200, status: "Unpaid" }); db.invoice_items.push({ id: 1, invoice_id: "OLD", ...line("W", 1, 200) });
  P("W").current_stock = 5;
  await sbPost("upsert_invoice", { invoice: { id: "OLD", status: "VOIDED", total: 0 } }); await sbPost("delete_invoice", { id: "OLD" });
  assert.equal(P("W").current_stock, 5);
});
test("goods sold before the purchase is recorded get their cost once it is", async () => {
  await sell("I1", [line("W", 5, 200)]);
  assert.deepEqual((await books()).profit.uncosted, ["Widget"]);
  await buy("PO1", [line("W", 10, 100)]);
  const { profit, bs } = await books();
  assert.equal(P("W").current_stock, 5); near(profit.cogs, 500); assert.deepEqual(profit.uncosted, []); near(bs.adjustments, 0);
});
test("services and purchases without a product are a cost at once and hold no stock", async () => {
  await sell("I1", [line("S", 2, 500)]); await buy("PO1", [{ product_id: "", product_name: "Cartons", qty: 1, rate: 300, total: 300 }]);
  await sbPost("upsert_purchase", { purchase: { id: "PO2", date: "2026-01-01", vendor_id: "V", total: 50 } });
  const { profit } = await books();
  assert.equal(P("S").current_stock, 0); assert.equal(profit.cogs, 0); assert.equal(profit.direct, 350); assert.equal(profit.net, 650);
});
test("production uses exact quantities and gives the good units the cost of the materials", async () => {
  await buy("PO1", [line("R", 100, 10)]);
  db.boms.push({ id: "B", product_id: "W", components: [{ product_id: "R", qty: 0.055 }] });
  db.production_orders.push({ id: "MO", bom_id: "B", product_id: "W", product_name: "Widget", qty: 90, status: "Planned" });
  await sbPost("issue_materials", { id: "MO" });
  assert.equal(P("R").current_stock, 95.05); near((await books()).stock.in_production, 49.5);
  await assert.rejects(sbPost("issue_materials", { id: "MO" }), /already started/);
  await assert.rejects(sbPost("complete_production", { id: "MO", scrap: 0 }), /through QC first/);
  await sbPost("upsert", { table: "production_orders", row: { id: "MO", status: "QC" } });
  await assert.rejects(sbPost("complete_production", { id: "MO", scrap: 91 }), /Scrap/);
  await sbPost("complete_production", { id: "MO", scrap: 10 });
  assert.equal(P("W").current_stock, 80); near(P("W").cost_price * 80, 49.5);
  await assert.rejects(sbPost("complete_production", { id: "MO", scrap: 0 }));
  const { bs, profit } = await books(); near(bs.inventory, 1000); near(bs.adjustments, 0); near(profit.net, 0);
});
test("goods arriving by consignment come in at the vendor invoice's price, and only once", async () => {
  await buy("PO1", [line("W", 10, 100)], { status: "Ordered", moves_stock: false }); await buy("PO2", [line("W", 10, 130)], { status: "Ordered", moves_stock: false });
  await sbPost("adjust_stock", { pid: "W", delta: 15, ordered: true, purchase_id: "PO2", unit_cost: 999 });
  assert.equal(P("W").current_stock, 15); near(P("W").cost_price * 15, 1300 + 500);
  const b = await books(); near(b.stock.in_transit, 500); near(b.bs.adjustments, 0);
  await sbPost("upsert_purchase", { purchase: { id: "PO1", status: "Received", moves_stock: true } });
  assert.equal(P("W").current_stock, 20); near((await books()).bs.adjustments, 0);
});
test("opening stock appears as equity, never as profit", async () => {
  P("W").current_stock = 10; P("W").cost_price = 50;
  const { bs, profit } = await books(1000); assert.equal(profit.net, 0); near(bs.adjustments, 500); near(bs.assets, 1500);
});
test("totals count every invoice, however many there are", async () => {
  for (let i = 0; i < 1200; i++) db.invoices.push({ id: `X${i}`, date: "2026-01-01", total: 1, status: "Paid" });
  assert.equal((await books()).profit.revenue, 1200);
});
test("a stock correction and an import are saved", async () => {
  let saves = 0; const off = onDbChange(() => { saves++; });
  await sbPost("adjust_stock", { pid: "W", delta: 3 }); await sbPost("bulk_import_financial", { customers: [{ id: "C9", name: "New" }] }); off();
  assert.equal(saves, 2);
});
test("every edition's sample data balances", async () => {
  for (const key of ["distribution", "importer", "retail", "wholesale", "services", "manufacturing", "automotive", "exporter"]) { initDb(key); db = getDb(); const { profit } = await books(5000); assert.ok(Number.isFinite(profit.net), key); }
});
