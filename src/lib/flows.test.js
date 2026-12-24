// Each client's own order steps: work happens once, whatever they change. Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanFlows, cleanSteps, isDone, nextStep, phaseOf, stepFilters, stepName, stepsOf, taken } from "./flows.js";
import { cleanSettings, settingsOf, settingsTable } from "./settings.js";
import { setConfig } from "./config.js";
import { getDb, initDb, sbPost } from "../data/mockApi.js";

const use = flows => setConfig({ vertical: "wholesale", settings: { flows } });
const S = (...ids) => ids.map(id => (Array.isArray(id) ? { id: id[0], name: id[1] } : { id }));
beforeEach(() => use(undefined));
/** Takes an order to the end and says which work was done. */
function walk(flow, row) { const did = [], names = []; for (let s; (s = nextStep(flow, row)); ) { if (s.does) did.push(s.does); names.push(s.name); row = { ...row, ...taken(flow, row, s) }; assert.ok(names.length < 20); } return { did, names, row }; }

test("the usual steps", () => {
  assert.deepEqual(walk("sales_order", { status: "Confirmed" }).names, ["Picking", "Dispatched", "Delivered", "Invoiced"]);
  assert.deepEqual(walk("sales_order", { status: "Delivered" }).did, ["invoice"]);
});
test("a client renames, adds, removes and moves steps", () => {
  use({ sales_order: S("Confirmed", ["x1", "Approved by manager"], ["Invoiced", "Billed"], ["Dispatched", "On the truck"]) });
  assert.deepEqual(walk("sales_order", { status: "Confirmed" }).names, ["Approved by manager", "Billed", "On the truck"]); assert.equal(stepName("sales_order", "Dispatched"), "On the truck");
});
test("orders on their way when the steps change get every piece of work exactly once", () => {
  const orders = ["Confirmed", "Picking", "Dispatched", "Delivered", "Invoiced"].map(status => ({ status, before: ["stock_out", "invoice"].filter(d => isDone("sales_order", { status }, d)) }));
  for (const flow of [S("Confirmed", "Invoiced", "Dispatched"), S("Confirmed", "Dispatched", "Invoiced", ["z", "Archived"]), S("Confirmed", ["a", "Check"], "Picking", "Invoiced", "Dispatched", "Delivered")]) {
    use({ sales_order: flow });
    for (const o of orders) { const { did, row } = walk("sales_order", { status: o.status }); assert.deepEqual([...o.before, ...did].sort(), ["invoice", "stock_out"], `${o.status} → ${JSON.stringify(flow)}`); assert.equal(nextStep("sales_order", row), null); }
  }
});
test("an order whose step was removed goes on", () => {
  use({ sales_order: S("Confirmed", ["q", "Quality"], "Dispatched", "Invoiced") }); let row = { status: "Confirmed" }; row = { ...row, ...taken("sales_order", row, nextStep("sales_order", row)) };
  use(undefined); assert.equal(nextStep("sales_order", row).id, "Picking"); assert.deepEqual(walk("sales_order", row).did, ["stock_out", "invoice"]);
});
test("steps that make no sense are refused", () => {
  assert.equal(cleanSteps("sales_order", S("Confirmed", "Dispatched")), null, "no invoice"); assert.equal(cleanSteps("sales_order", S("Dispatched", "Confirmed", "Invoiced")), null, "another start");
  assert.equal(cleanSteps("sales_order", S("Confirmed", "Dispatched", ["y", "dispatched"], "Invoiced")), null, "same name"); assert.equal(cleanSteps("production", S("Planned", "Completed", "In Progress")), null, "finished before started");
  assert.equal(cleanSteps("sales_order", S("Confirmed", "Dispatched", ["y", "Picking"], "Invoiced")), null, "the name of a removed step");
  assert.equal(cleanSteps("sales_order", S("Confirmed", "Picking", "Dispatched", "Delivered", "Invoiced")), undefined, "the usual ones"); assert.equal(cleanFlows({ production: S("Planned") }, "wholesale"), undefined);
  assert.deepEqual(cleanSettings({ flows: { sales_order: S("Confirmed", "Dispatched", "Invoiced") } }, "wholesale").flows, { sales_order: S("Confirmed", "Dispatched", "Invoiced") });
});
test("production moves stock once with a client's own steps", async () => {
  initDb("manufacturing"); const db = getDb(); setConfig({ vertical: "manufacturing", settings: { flows: { production: S("Planned", ["c", "Cutting"], ["In Progress", "Stitching"], ["Completed", "In store"], ["p", "Packed"]) } } });
  db.products = [{ id: "W", name: "Shirt", type: "finished", cost_price: 0, current_stock: 0 }, { id: "R", name: "Cloth", type: "raw", category: "Raw Material", trade_price: 5, current_stock: 100 }];
  db.boms = [{ id: "B", product_id: "W", components: [{ product_id: "R", qty: 2 }] }]; db.production_orders = [{ id: "MO", bom_id: "B", product_id: "W", product_name: "Shirt", qty: 10, status: "Planned" }];
  const mo = () => db.production_orders[0], step = async () => { const s = nextStep("production", mo()); if (s.does === "materials") await sbPost("issue_materials", { id: "MO" }); else if (s.does === "finish") await sbPost("complete_production", { id: "MO", scrap: 1 }); else await sbPost("upsert", { table: "production_orders", row: { id: "MO", ...taken("production", mo(), s) } }); };
  await step(); assert.equal(db.products[1].current_stock, 100); await assert.rejects(sbPost("complete_production", { id: "MO" }), /not started/);
  await step(); assert.equal(db.products[1].current_stock, 80); assert.equal((await sbPost("stock_summary")).in_production, 100); await assert.rejects(sbPost("issue_materials", { id: "MO" }), /already started/);
  await step(); await step(); assert.deepEqual([mo().status, db.products[0].current_stock, db.products[1].current_stock, nextStep("production", mo())], ["p", 9, 80, null]); await assert.rejects(sbPost("complete_production", { id: "MO" }), /already completed/);
  assert.equal((await sbPost("stock_summary")).in_production, 0); assert.equal(stepsOf("production").length, 5);
});
test("finished orders stay finished when steps are added or moved", () => {
  const end = walk("sales_order", { status: "Confirmed" }).row;
  for (const flow of [S("Confirmed", "Dispatched", "Invoiced", ["z", "Archived"]), S("Confirmed", "Invoiced", "Dispatched", "Delivered")]) { use({ sales_order: flow }); assert.equal(nextStep("sales_order", end), null); assert.equal(nextStep("sales_order", { status: "Invoiced" }), null); }
});
test("an order at a removed step keeps the name of that step", () => {
  use({ sales_order: S("Confirmed", ["step-1", "Cutting"], "Dispatched", "Invoiced") }); let row = { status: "Confirmed" }; row = { ...row, ...taken("sales_order", row, nextStep("sales_order", row)) };
  use(undefined); assert.equal(stepName("sales_order", row.status, row), "Cutting"); assert.deepEqual(stepFilters("sales_order", [row]).at(-1), { id: "step-1", name: "Cutting" });
  row = { ...row, ...taken("sales_order", row, nextStep("sales_order", row)) }; assert.equal(row.step_name, null);
});
test("a version that does not know costing and steps cannot lose them", () => {
  const own = cleanSettings({ costing: "fifo", flows: { sales_order: S("Confirmed", "Dispatched", "Invoiced") } }, "wholesale");
  assert.deepEqual(settingsOf({ config: { settings: {} }, db: { tax_settings: settingsTable(own) } }, "wholesale"), own);
});

test("shipments keep their step under `stage`, and take the client's own steps", () => {
  use(undefined);
  const usual = walk("shipment", { stage: "Quotation" }); assert.deepEqual(usual.did, ["stock_in"]); assert.equal(usual.row.stage, "In Warehouse"); assert.equal(usual.row.status, undefined); assert.equal(usual.row.finished, true);
  assert.equal(nextStep("shipment", { stage: "In Warehouse" }), null);                                  // saved before steps were recorded
  use({ shipment: S("Quotation", "Shipped", ["bank", "Bank papers"], ["In Warehouse", "At our store"], ["closed", "Closed"]) });
  const own = walk("shipment", { stage: "Quotation" }); assert.deepEqual(own.names, ["Shipped", "Bank papers", "At our store", "Closed"]); assert.deepEqual(own.did, ["stock_in"]);
  assert.deepEqual(walk("shipment", { stage: "Customs" }).names, ["Bank papers", "At our store", "Closed"]); assert.deepEqual(walk("shipment", { stage: "Customs" }).did, ["stock_in"]);
  assert.deepEqual(stepFilters("shipment", [{ stage: "Customs" }]).map(s => s.name).at(-1), "Customs");
});
test("goods on the move are counted with the client's own steps too", () => {
  use({ consignment: S("Sourcing", ["check", "Checked"], "With Cargo Co.", ["sea", "At sea"], "Arrived", ["port", "Port papers"], ["Delivered", "In our store"], ["paid", "Paid"]) });
  const at = status => phaseOf("consignment", { status });
  assert.deepEqual(["Sourcing", "check", "With Cargo Co.", "sea", "Arrived", "port", "Delivered"].map(at), [undefined, undefined, "way", "way", "here", "here", undefined]);
  assert.equal(at("In Transit"), "way");                                                                  // a removed step that some are still at
  assert.equal(phaseOf("consignment", { status: "paid", did: ["stock_in"] }), undefined); assert.equal(phaseOf("shipment", { stage: "Customs" }), "customs");
});
test("goods at a step the client added go on from there when the step is removed", () => {
  use({ shipment: S("Quotation", "Shipped", "Customs", ["bank", "Bank papers"], "Cleared", "In Warehouse") }); let row = { stage: "Customs" }; row = { ...row, ...taken("shipment", row, nextStep("shipment", row)) }; assert.equal(row.stage, "bank");
  use(undefined); assert.equal(nextStep("shipment", row).id, "Cleared"); assert.equal(phaseOf("shipment", row), "customs"); assert.equal(stepName("shipment", "bank", row), "Bank papers");
});
test("rider orders take the client's own steps, and undoing one puts the order back", async () => {
  use(undefined); assert.deepEqual(walk("rider_order", { status: "Pending" }).names, ["Approved", "Packed", "Dispatched", "Delivered"]);
  assert.equal(cleanSteps("rider_order", S("Pending", "Packed", "Delivered")), null, "approving stays");
  use({ rider_order: S("Pending", "Approved", ["van", "On the van"], "Delivered", ["cash", "Cash collected"]) });
  assert.deepEqual(walk("rider_order", { status: "Packed" }).names, ["On the van", "Delivered", "Cash collected"]);
  assert.ok(isDone("rider_order", walk("rider_order", { status: "Pending" }).row, "deliver"), "still counts as delivered at a later step");
});
test("work moved to an earlier step is caught up without sending the order back", () => {
  use({ sales_order: S("Confirmed", "Invoiced", "Picking", "Dispatched", "Delivered") });
  let row = { status: "Delivered", did: ["stock_out"], step_name: null }; const step = nextStep("sales_order", row); assert.equal(step.id, "Invoiced");
  row = { ...row, ...taken("sales_order", row, step) }; assert.deepEqual([row.status, row.did, row.finished, nextStep("sales_order", row)], ["Delivered", ["stock_out", "invoice"], true, null]);
});
