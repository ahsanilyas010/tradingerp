// Each client chooses how stock is valued. Run with "npm run test:rules".
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { initDb, getDb, sbPost } from "./mockApi.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "./stockRules.js";
import { CONFIG, setConfig } from "../lib/config.js";
import { cleanSettings } from "../lib/settings.js";

let db;
const use = costing => setConfig({ settings: { ...CONFIG.settings, costing } });
beforeEach(() => {
  initDb("manufacturing"); db = getDb();
  ["customers", "vendors", "invoices", "invoice_items", "vendors_purchases", "purchase_items", "payments", "expenses", "boms", "production_orders", "returns", "return_items"].forEach(t => { db[t] = []; });
  db.products = [
    { id: "W", name: "Widget", type: "finished", category: "Goods", trade_price: 200, cost_price: 0, current_stock: 0 },
    { id: "R", name: "Resin", type: "raw", category: "Raw Material", trade_price: 0, cost_price: 0, current_stock: 0 },
  ];
});
afterEach(() => use(undefined));
const P = id => db.products.find(p => p.id === id);
const line = (product_id, qty, rate) => ({ product_id, product_name: product_id, qty, rate, total: qty * rate });
const total = items => items.reduce((s, i) => s + i.total, 0);
const buy = (id, items, more = {}) => sbPost("upsert_purchase", { purchase: { id, date: "2026-01-01", vendor_id: "V", total: total(items), items, ...more } });
const sell = (id, items, more = {}) => sbPost("upsert_invoice", { invoice: { id, date: "2026-01-02", cust_id: "C", total: total(items), status: "Unpaid", items, ...more } });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.05, `${msg || "value"}: ${a} should be ${b}`);
async function books() {
  const [invoices, purchases, expenses, returns, stock] = await Promise.all(["invoices", "purchases", "expenses", "returns", "stock_summary"].map(a => sbPost(a)));
  const profit = profitFigures({ invoices, purchases, expenses, returns });
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments: [], expenses, returns, accounts: [] })), stock });
  near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit");
  return { profit, bs };
}

test("first in, first out: the oldest goods leave first, at their own price", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]);
  await sell("I1", [line("W", 12, 200)]);
  const { profit, bs } = await books(); near(profit.cogs, 10 * 100 + 2 * 160); near(bs.inventory, 8 * 160); near(bs.adjustments, 0);
});
test("the three methods give the same goods their own cost", async () => {
  const cogs = {};
  for (const how of ["average", "fifo", "standard"]) {
    use(how); db.invoices = []; db.invoice_items = []; db.vendors_purchases = []; db.purchase_items = []; Object.assign(P("W"), { current_stock: 0, cost_price: how === "standard" ? 120 : 0 }); delete P("W").layers;
    await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await sell("I1", [line("W", 10, 200)]);
    const { profit, bs } = await books(); cogs[how] = [profit.cogs, profit.direct, bs.inventory]; near(bs.adjustments, 0, how);
  }
  assert.deepEqual(cogs, { average: [1300, 0, 1300], fifo: [1000, 0, 1600], standard: [1200, 200, 1200] });
});
test("changing the method leaves every earlier figure as it was", async () => {
  await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await sell("I1", [line("W", 5, 200)]);
  const before = await books();
  for (const how of ["fifo", "standard", "average", "fifo"]) { use(how); const now = await books(); near(now.profit.net, before.profit.net); near(now.bs.inventory, before.bs.inventory); }
  await buy("PO3", [line("W", 5, 200)]); await sell("I2", [line("W", 15, 200)]);   // what was there keeps its average of 130
  const after = await books(); near(after.profit.cogs, before.profit.cogs + 15 * 130); near(after.bs.inventory, 5 * 200); near(after.bs.adjustments, 0);
});
test("voiding, editing and returning put goods back where they came from", async () => {
  db.customers = [{ id: "C", name: "Ali" }];
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]);
  await sell("I1", [line("W", 10, 200)]); await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED" } });
  near((await books()).bs.inventory, 2600); await sell("I2", [line("W", 10, 200)]); near((await books()).profit.cogs, 1000);
  await sbPost("admin_create_return", { cust_id: "C", gas_invoice_id: "I2", reason: "x", items: [{ product_id: "W", product_name: "Widget", qty: 4, trade_price: 200 }] });
  const { profit, bs } = await books(); near(profit.cogs, 600); near(bs.inventory, 2000); near(bs.adjustments, 0);
  await sell("I3", [line("W", 4, 200)]); near((await books()).profit.cogs, 1000);
});
test("materials and finished goods follow the method", async () => {
  use("fifo"); await buy("PO1", [line("R", 10, 5)]); await buy("PO2", [line("R", 10, 9)]);
  db.boms = [{ id: "B", product_id: "W", components: [{ product_id: "R", qty: 1 }] }]; db.production_orders = [{ id: "MO", bom_id: "B", product_id: "W", product_name: "Widget", qty: 12, status: "Planned" }];
  await sbPost("issue_materials", { id: "MO" }); await sbPost("upsert", { table: "production_orders", row: { id: "MO", status: "QC" } }); await sbPost("complete_production", { id: "MO", scrap: 0 });
  near(P("W").cost_price * 12, 10 * 5 + 2 * 9); near((await books()).bs.adjustments, 0);
});
test("a screen that takes goods out itself passes their cost on", async () => {
  use("fifo"); await buy("PO1", [line("W", 1, 100)]); await buy("PO2", [line("W", 1, 160)]);
  const { unit_cost } = await sbPost("adjust_stock", { pid: "W", delta: -1 }); await sell("R1", [{ ...line("W", 1, 200), unit_cost }], { moves_stock: false });
  const { profit, bs } = await books(); near(profit.cogs, 100); near(bs.inventory, 160); near(bs.adjustments, 0);
});
test("whatever people do, the books balance and nothing gets lost", async () => {
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (const how of ["average", "fifo", "standard"]) {
    use(how); for (const t of ["invoices", "invoice_items", "vendors_purchases", "purchase_items"]) db[t] = []; Object.assign(P("W"), { current_stock: 0, cost_price: how === "standard" ? 90 : 0 }); delete P("W").layers;
    await buy("P0", [line("W", 500, 80)]);
    for (let i = 1; i <= 120; i++) {
      const k = rnd(6), s = `S${1 + rnd(i)}`, b = `P${1 + rnd(i)}`;
      if (k < 2) await buy(`P${i}`, [line("W", 1 + rnd(20), 50 + rnd(100))]);
      else if (k < 4) await sell(`S${i}`, [line("W", 1 + rnd(12), 200)]);
      else if (k === 4 && db.invoices.some(x => x.id === s)) await (rnd(2) ? sell(s, [line("W", 1 + rnd(9), 200)]) : sbPost("delete_invoice", { id: s }));
      else if (db.vendors_purchases.some(x => x.id === b) && b !== "P0") await buy(b, [line("W", 1 + rnd(20), 50 + rnd(100))]);
      const { bs } = await books(); assert.ok(Math.abs(bs.adjustments) < 1, `${how} step ${i}: ${bs.adjustments} of stock value is unexplained`);
      if (how === "fifo") { const q = P("W").layers.reduce((n, l) => n + l.qty, 0); near(q, P("W").current_stock, "layers"); assert.ok(P("W").layers.every(l => l.cost >= 0)); }
    }
  }
});
test("only the known methods are kept", () => {
  assert.equal(cleanSettings({ costing: "fifo" }).costing, "fifo"); assert.equal(cleanSettings({ costing: "lifo" }).costing, undefined); assert.equal(cleanSettings({ costing: "average" }).costing, undefined);
});
