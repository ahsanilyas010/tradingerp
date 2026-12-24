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
  const profit = profitFigures({ invoices, purchases, expenses, returns, variances: stock.variances });
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments: [], expenses, returns, variances: stock.variances, accounts: [] })), stock });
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
test("goods bought again at the same price do not jump the queue", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await buy("PO3", [line("W", 10, 100)]);
  await sell("I1", [line("W", 10, 200)]); await sell("I2", [line("W", 10, 200)]); const { profit, bs } = await books(); near(profit.cogs, 1000 + 1600); near(bs.inventory, 1000);
});
test("units added to an invoice cost what they cost now", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await sell("I1", [line("W", 5, 200)]); await sell("I1", [line("W", 15, 200)]);
  const { profit, bs } = await books(); near(profit.cogs, 1800); near(bs.inventory, 800); near(P("W").cost_price, 160); near(bs.adjustments, 0);
});
test("a purchase taken back after the method changed leaves the other goods at their cost", async () => {
  use("standard"); Object.assign(P("W"), { cost_price: 120, current_stock: 10 }); await buy("PO1", [line("W", 10, 160)]); near((await books()).profit.direct, 400);
  use("average"); await sbPost("delete_purchase", { id: "PO1" }); near(P("W").cost_price, 120); near((await books()).bs.inventory, 1200);
});
test("a purchase corrected after the method changed still adds up", async () => {
  for (const [from, to] of [["average", "standard"], ["standard", "average"], ["fifo", "standard"], ["standard", "fifo"]]) {
    use(from); for (const t of ["invoices", "invoice_items", "vendors_purchases", "purchase_items"]) db[t] = []; Object.assign(P("W"), { current_stock: 0, cost_price: from === "standard" ? 120 : 0 }); delete P("W").layers;
    await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); near((await books()).bs.adjustments, 0, `${from} ${to} before`);
    use(to); await buy("PO2", [line("W", 8, 150)]); near((await books()).bs.adjustments, 0, `${from} ${to}`);
  }
});
test("with standard costs, a run that cost more or less than that changes profit, not the balance", async () => {
  use("standard"); P("W").cost_price = 150; await buy("PO1", [line("R", 100, 10)]);
  db.boms = [{ id: "B", product_id: "W", components: [{ product_id: "R", qty: 10 }] }]; db.production_orders = [{ id: "MO", bom_id: "B", product_id: "W", product_name: "Widget", qty: 10, status: "Planned" }];
  await sbPost("issue_materials", { id: "MO" }); await sbPost("upsert", { table: "production_orders", row: { id: "MO", status: "QC" } }); await sbPost("complete_production", { id: "MO", scrap: 0 });
  const { profit, bs } = await books(); near(profit.direct, -500); near(bs.inventory, 1500); near(bs.adjustments, 0);
});
test("a run that gave nothing is a cost", async () => {
  await buy("PO1", [line("R", 10, 5)]); db.boms = [{ id: "B", product_id: "W", components: [{ product_id: "R", qty: 1 }] }]; db.production_orders = [{ id: "MO", bom_id: "B", product_id: "W", product_name: "Widget", qty: 10, status: "Planned" }];
  await sbPost("issue_materials", { id: "MO" }); await sbPost("upsert", { table: "production_orders", row: { id: "MO", status: "QC" } }); await sbPost("complete_production", { id: "MO", scrap: 10 });
  const { profit, bs } = await books(); near(profit.direct, 50); near(bs.inventory, 0); near(bs.adjustments, 0);
});
test("goods that come back after the standard cost changed", async () => {
  db.customers = [{ id: "C", name: "Ali" }]; await buy("PO1", [line("W", 10, 100)]); await sell("I1", [line("W", 10, 200)]); use("standard"); P("W").cost_price = 120;
  await sbPost("admin_create_return", { cust_id: "C", gas_invoice_id: "I1", reason: "x", items: [{ product_id: "W", product_name: "Widget", qty: 10, trade_price: 200 }] });
  const { profit, bs } = await books(); near(bs.inventory, 1200); near(profit.cogs, -200); near(bs.adjustments, 0);
});
test("goods invoiced before they leave go at the cost on the invoice", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await sell("I1", [line("W", 10, 200)], { moves_stock: false }); await sell("I2", [line("W", 10, 200)]);
  await sbPost("adjust_stock", { pid: "W", delta: -10, invoice_id: "I1", sale: true }); const { profit, bs } = await books(); near(bs.inventory, 0); near(profit.cogs, 2000);
});
test("a lower count keeps the cost shown on the product", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await sbPost("update_product", { id: "W", current_stock: 10 });
  near((await books()).bs.inventory, 1300); const { unit_cost } = await sbPost("adjust_stock", { pid: "W", delta: -1 }); near(unit_cost, 130); near((await books()).bs.inventory, 1170);
});
const arrive = (id, qty) => sbPost("adjust_stock", { pid: "W", delta: qty, ordered: true, purchase_id: id });
test("first in, first out: a corrected purchase keeps its place, and what was sold keeps its cost", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); await buy("PO1", [line("W", 10, 110)]); await sell("I1", [line("W", 10, 200)]);
  let b = await books(); near(b.profit.cogs, 1100); near(b.bs.inventory, 1600); near(b.bs.adjustments, 0);
  await buy("PO1", [line("W", 10, 120)]); b = await books(); near(b.profit.cogs, 1100); near(b.profit.direct, 100); near(b.bs.inventory, 1600); near(b.bs.adjustments, 0);
});
test("first in, first out: goods back from a voided sale, and goods that arrived in two ways, get the corrected price", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await sell("I1", [line("W", 10, 200)]); await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED" } }); await buy("PO1", [line("W", 10, 120)]);
  let b = await books(); near(b.profit.direct, 0); near(b.bs.inventory, 1200);
  await buy("PO2", [line("W", 15, 100)], { status: "Ordered" }); await arrive("PO2", 10); await buy("PO2", [line("W", 15, 100)], { status: "Received" }); await buy("PO2", [line("W", 15, 150)]);
  b = await books(); near(b.profit.direct, 0); near(b.bs.inventory, 1200 + 15 * 150); near(b.bs.adjustments, 0);
});
test("the price of goods that already arrived is corrected", async () => {
  for (const how of ["average", "fifo", "standard"]) {
    use(how); for (const t of ["vendors_purchases", "purchase_items"]) db[t] = []; Object.assign(P("W"), { current_stock: 0, cost_price: how === "standard" ? 120 : 0 }); delete P("W").layers;
    await buy("PO1", [line("W", 10, 160)], { status: "Ordered" }); await arrive("PO1", 4); await arrive("PO1", 6); near((await books()).bs.adjustments, 0, how);
    await buy("PO1", [line("W", 10, 150)]); const { profit, bs } = await books(); near(profit.direct, how === "standard" ? 300 : 0, how); near(bs.adjustments, 0, how);
  }
});
test("a sale voided or changed after the standard cost changed still adds up", async () => {
  await buy("PO1", [line("W", 20, 100)]); await sell("I1", [line("W", 10, 200)]); use("standard"); P("W").cost_price = 120; const before = (await books()).bs.adjustments;
  await sell("I1", [line("W", 6, 200)]); near((await books()).bs.adjustments, before); await sbPost("upsert_invoice", { invoice: { id: "I1", status: "VOIDED" } }); near((await books()).bs.adjustments, before);
});
test("an invoice with one product on two lines at two costs is saved again", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 100)]); await buy("PO2", [line("W", 10, 160)]); const lines = [];
  for (const l of [line("W", 10, 200), line("W", 10, 200)]) lines.push({ ...l, unit_cost: (await sbPost("adjust_stock", { pid: "W", delta: -10, sale: true })).unit_cost });
  await sell("I1", lines, { moves_stock: false }); near((await books()).profit.cogs, 2600); await sell("I1", [line("W", 10, 200), line("W", 10, 200)]); const { profit, bs } = await books(); near(profit.cogs, 2600); near(bs.adjustments, 0);
});
test("whatever is bought, sold, corrected and voided, the books add up", async () => {
  let seed = 7; const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
  for (const how of ["fifo", "standard"]) for (let round = 0; round < 60; round++) {
    use(how); for (const t of ["invoices", "invoice_items", "vendors_purchases", "purchase_items"]) db[t] = []; Object.assign(P("W"), { current_stock: 0, cost_price: how === "standard" ? 120 : 0 }); delete P("W").layers;
    const did = [];
    for (let i = 0; i < 12; i++) {
      const k = rnd(4), n = 1 + rnd(12), price = 80 + rnd(100), stock = P("W").current_stock;
      if (k === 0 || !db.vendors_purchases.length) { const id = `PO${i}`; did.push([id, n, price]); await buy(id, [line("W", n, price)], rnd(3) ? {} : { status: "Ordered" }); if (db.vendors_purchases.find(x => x.id === id).status === "Ordered") await arrive(id, n); }
      else if (k === 1 && stock > 0) { const q = 1 + rnd(stock); did.push([`I${i}`, q]); await sell(`I${i}`, [line("W", q, 200)]); }
      else if (k === 2) { const pur = db.vendors_purchases[rnd(db.vendors_purchases.length)], had = db.purchase_items.find(x => x.purchase_id === pur.id).qty, qty = pur.received ? had : Math.max(1, had - Math.min(stock, rnd(4)) + rnd(3)); did.push(["fix", pur.id, qty, price]); await buy(pur.id, [line("W", qty, price)]); }
      else if (db.invoices.length) { const id = db.invoices[rnd(db.invoices.length)].id; did.push(["void", id]); await sbPost("upsert_invoice", { invoice: { id, status: "VOIDED" } }); }
      const { bs } = await books(); assert.ok(Math.abs(bs.adjustments) < 0.5, `${how} ${round}: ${bs.adjustments} after ${JSON.stringify(did)}`);
    }
  }
});

test("first in, first out: a corrected price reaches goods that are in stock, also after their cost price was edited", async () => {
  use("fifo"); await buy("PO1", [line("W", 10, 10)]); await buy("PO2", [line("W", 10, 20)]); await sbPost("update_product", { id: "W", cost_price: 16 });
  const before = await books(); await buy("PO1", [line("W", 10, 12)]); const after = await books();
  near(after.bs.inventory, before.bs.inventory + 20); near(after.profit.net, before.profit.net); near(after.bs.adjustments, before.bs.adjustments);
  await sell("I1", [line("W", 20, 200)]); await buy("PO1", [line("W", 10, 15)]);                       // all sold: now it is a cost
  const sold = await books(); near(sold.bs.inventory, 0); near(sold.profit.direct, 30); near(sold.bs.adjustments, before.bs.adjustments);
});
test("standard cost: deleting a sale after the cost changed keeps the difference in profit", async () => {
  use("standard"); P("W").cost_price = 10; await buy("PO1", [line("W", 10, 10)]); await sell("I1", [line("W", 10, 200)]); P("W").cost_price = 12;
  const before = await books(); await sbPost("delete_invoice", { id: "I1" }); let b = await books(); near(b.bs.inventory, 120); near(b.profit.net, 20); near(b.bs.adjustments, before.bs.adjustments);
  await sell("I2", [line("W", 10, 200)]); P("W").cost_price = 15; await sbPost("upsert_invoice", { invoice: { id: "I2", status: "VOIDED", total: 0 } });
  b = await books(); near(b.profit.net, 50); await sbPost("delete_invoice", { id: "I2" }); near((await books()).profit.net, 50, "a voided sale that is deleted");
});
test("standard cost: goods that leave after their invoice, at a new cost, show the difference", async () => {
  use("standard"); P("W").cost_price = 10; await buy("PO1", [line("W", 10, 10)]); await sell("I1", [line("W", 10, 200)], { moves_stock: false }); P("W").cost_price = 12;
  await sbPost("adjust_stock", { pid: "W", delta: -10, invoice_id: "I1" }); const b = await books(); near(b.bs.inventory, 0); near(b.profit.cogs + b.profit.direct, 120);
});
