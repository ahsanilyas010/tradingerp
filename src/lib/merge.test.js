// Two people working at the same time: what each of them did is kept, once. Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
const { getDb, sbPost, exportDb, loadDb, setRecorder } = await import("../data/mockApi.js");
const { startPersistence } = await import("./persist.js");
const { openWorkspace } = await import("./workspace.js");
const { CONFIG, setCompany, setConfig } = await import("./config.js");

const ws = { user: { id: "u1", name: "Owner", email: "o@x.pk" }, role: "owner", settings: {}, tenant: { id: "t1", name: "Co", edition: "manufacturing", seed_mode: "blank", status: "active", open: true } };
const copy = x => JSON.parse(JSON.stringify(x)), settle = (ms = 150) => new Promise(r => setTimeout(r, ms));
let saved, fail, notes, seen, p, open;
const online = () => saved.snapshot.db, get = (t, id) => online()[t].find(r => r.id === id), stock = () => get("products", "P-001").current_stock;
const backend = {
  loadSnapshot: async () => { if (fail.load) throw new Error("Failed to fetch"); return copy(saved); },
  snapshotVersion: async () => saved.version,
  saveSnapshot: async (_t, snapshot, expected) => {
    if (fail.offline) throw new Error("Failed to fetch");
    if (fail.before) { const f = fail.before; fail.before = null; f(); }
    if (expected !== saved.version) throw Object.assign(new Error("conflict"), { conflict: true });
    saved = { snapshot: copy(snapshot), version: expected + 1 };
    if (fail.answer) { fail.answer = false; throw new Error("Failed to fetch"); }
    return saved.version;
  },
};
const start = (more = {}) => { open = false; notes = []; seen = []; p = startPersistence(backend, "t1", saved.version, (s, m) => { seen.push(s); if (s === "merged") notes.push(...(m || [])); }, { delay: 5, poll: 0, saves: saved.snapshot.saves, formOpen: () => open, ...more }); return p; };
/** What a colleague does on their own computer, through the same rules, from the version saved now. */
async function colleague(work, config) {
  const mine = exportDb(), key = mine._profile; const rec = setRecorder(null); loadDb(online(), key); await work(); const db = exportDb(); loadDb(mine, key); setRecorder(rec);
  return () => { saved = { snapshot: { ...copy(saved.snapshot), db, ...(config ? { config: { ...saved.snapshot.config, ...config } } : {}) }, version: saved.version + 1 }; };
}
const customer = c => sbPost("upsert_customer", { customer: c });
const invoice = (id, qty, more = {}) => sbPost("upsert_invoice", { invoice: { id, date: "2026-12-23", cust_id: "C1", cust_name: "Ali Traders", total: qty * 20, status: "Unpaid", items: [{ product_id: "P-001", product_name: "Bolt", qty, rate: 20, total: qty * 20 }], ...more } });
beforeEach(async () => {
  p?.stop(); fail = {};
  openWorkspace(ws, null);
  await sbPost("insert_product", { product: { id: "P-001", name: "Bolt", trade_price: 20, cost_price: 12, current_stock: 100, type: "finished" } });
  await customer({ id: "C1", name: "Ali Traders", mobile: "0300", city: "Lahore", open_bal: 0 });
  await invoice("INV-1000", 10);
  saved = { snapshot: { db: exportDb(), company: { name: "Co", phone: "1" }, config: { currency: "PKR", taxRate: 18, settings: { lists: { units: ["kg"] } } } }, version: 1 };
  openWorkspace(ws, copy(saved.snapshot));
});

test("different records are both kept", async () => {
  const land = await colleague(() => customer({ id: "C2", name: "Theirs" })); start(); land();
  await customer({ id: "C3", name: "Mine" }); await settle();
  assert.deepEqual(online().customers.map(c => c.id).sort(), ["C1", "C2", "C3"]); assert.deepEqual(notes, []); assert.equal(seen.at(-1), "saved");
});
test("different fields of one record are both kept, although a form sends all of them", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(() => customer({ ...c, mobile: "0333" })); start(); land();
  await customer({ ...c, city: "Karachi" }); await settle();
  assert.deepEqual([get("customers", "C1").mobile, get("customers", "C1").city], ["0333", "Karachi"]); assert.deepEqual(notes, []);
});
test("the same field keeps theirs, says so, and 'Use mine' puts ours back", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(() => customer({ ...c, mobile: "0333" })); start(); land();
  await customer({ ...c, mobile: "0321", city: "Multan" }); await settle();
  assert.deepEqual([get("customers", "C1").mobile, get("customers", "C1").city], ["0333", "Multan"]);
  assert.equal(notes.length, 1); assert.deepEqual(notes[0].fields, [{ field: "mobile", mine: "0321", theirs: "0333" }]); assert.match(notes[0].what, /Ali Traders/);
  p.useMine(notes[0]); await settle(); assert.equal(get("customers", "C1").mobile, "0321"); assert.equal(get("customers", "C1").city, "Multan");
});
test("two sales of one product take both quantities out of stock and get their own numbers", async () => {
  const land = await colleague(() => invoice("INV-1001", 5)); start(); land();
  await invoice("INV-1001", 7);
  await sbPost("upsert_payment", { payment: { id: "PAY-1", date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1001", amount: 140, method: "Cash", notes: "Payment for INV-1001" } }); await settle();
  assert.equal(stock(), 78); assert.deepEqual(online().invoices.map(i => [i.id, i.total, i.status]).sort(), [["INV-1000", 200, "Unpaid"], ["INV-1001", 100, "Unpaid"], ["INV-1002", 140, "Paid"]]);
  assert.deepEqual([get("payments", "PAY-1").ref_id, get("payments", "PAY-1").notes], ["INV-1002", "Payment for INV-1002"]);
  assert.equal(notes.length, 1); assert.match(notes[0].text, /INV-1001 is now INV-1002/);
  assert.equal(online().invoice_items.filter(i => i.invoice_id === "INV-1002").length, 1);
});
test("a colleague's change that comes in between two steps of one click is followed too", async () => {
  const land = await colleague(() => invoice("INV-1001", 5)); start(); land();
  await invoice("INV-1001", 7); await settle();                   // merged and saved here
  await sbPost("upsert_payment", { payment: { id: "PAY-1", date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1001", amount: 140, method: "Cash" } }); await settle();
  assert.deepEqual([get("payments", "PAY-1").ref_id, get("invoices", "INV-1001").status, get("invoices", "INV-1002").status], ["INV-1002", "Unpaid", "Paid"]);
  p.click(); await sbPost("upsert_invoice", { invoice: { id: "INV-1001", notes: "for theirs" } }); await settle(); assert.equal(get("invoices", "INV-1001").notes, "for theirs");
});
test("several new numbers in a row all move up", async () => {
  const land = await colleague(() => invoice("INV-1001", 1)); start(); land();
  await invoice("INV-1001", 2); await invoice("INV-1002", 3); await settle();
  assert.deepEqual(online().invoices.map(i => [i.id, i.total]).sort(), [["INV-1000", 200], ["INV-1001", 20], ["INV-1002", 40], ["INV-1003", 60]]); assert.equal(stock(), 84);
});
test("payments from two people both count", async () => {
  const pay = (id, amount) => sbPost("upsert_payment", { payment: { id, date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1000", amount, method: "Cash" } });
  const land = await colleague(() => pay("PAY-7", 120)); start(); land(); await pay("PAY-8", 80); await settle();
  assert.equal(online().payments.length, 2); assert.equal(get("invoices", "INV-1000").status, "Paid"); assert.deepEqual(notes, []);
});
test("a save whose answer was lost is not counted twice, even when a colleague saved after it", async () => {
  start(); fail.answer = true; await sbPost("adjust_stock", { pid: "P-001", delta: 10 }); await settle(); assert.equal(seen.at(-1), "error");
  (await colleague(() => customer({ id: "C2", name: "Theirs" })))();
  await sbPost("adjust_stock", { pid: "P-001", delta: 1 }); await p.save();
  assert.equal(stock(), 101); assert.equal(online().customers.length, 2); assert.equal(getDb().products[0].current_stock, 101);
});
test("a step that both took happens once, with everything the click did", async () => {
  await sbPost("upsert", { table: "boms", row: { id: "BOM-1", name: "Kit", components: [{ product_id: "P-001", qty: 1 }] } });
  await sbPost("upsert", { table: "production_orders", row: { id: "MO-1", bom_id: "BOM-1", product_id: "P-001", product_name: "Bolt", qty: 10, status: "Planned" } });
  saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const land = await colleague(() => sbPost("issue_materials", { id: "MO-1" })); start(); land();
  await sbPost("issue_materials", { id: "MO-1" }); await settle();
  assert.equal(stock(), 80); assert.equal(notes.length, 1); assert.match(notes[0].text, /already started/);
});
test("editing what a colleague deleted, and deleting what a colleague changed, is reported", async () => {
  const c = { ...get("customers", "C1") };
  let land = await colleague(() => sbPost("delete_customer", { id: "C1" })); start(); land(); await customer({ ...c, city: "X" }); await settle();
  assert.equal(online().customers.length, 0); assert.match(notes[0].text, /deleted by a colleague/); p.stop();
  await customer({ id: "C5", name: "Five", city: "A" }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 9 };
  land = await colleague(() => customer({ id: "C5", city: "B" })); start(); land(); await sbPost("delete_customer", { id: "C5" }); await settle();
  assert.equal(get("customers", "C5").city, "B"); assert.match(notes[0].text, /not deleted/);
});
test("a form that was open while a colleague's change came in does not undo it", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(async () => { await customer({ ...c, mobile: "0333" }); await invoice("INV-1001", 5); }); start({ poll: 10 }); open = true; land(); await settle();
  assert.equal(getDb().customers[0].mobile, "0333");
  await customer({ ...c, city: "Quetta" });                        // the form still holds the old mobile number
  await invoice("INV-1001", 4); await sbPost("upsert_invoice", { invoice: { id: "INV-1001", notes: "second step" } }); open = false; await settle();
  assert.deepEqual([get("customers", "C1").mobile, get("customers", "C1").city], ["0333", "Quetta"]);
  assert.deepEqual(online().invoices.map(i => [i.id, i.total, i.notes]).sort(), [["INV-1000", 200, ""], ["INV-1001", 100, ""], ["INV-1002", 80, "second step"]]);
});
test("both change the lines of one invoice: theirs stays with its total", async () => {
  const land = await colleague(() => invoice("INV-1000", 20)); start(); land(); await invoice("INV-1000", 1, { notes: "mine" }); await settle();
  const i = get("invoices", "INV-1000"); assert.deepEqual([i.total, i.notes, stock()], [400, "mine", 80]); assert.equal(notes[0].fields.length, 2);
  p.useMine(notes[0]); await settle(); assert.deepEqual([get("invoices", "INV-1000").total, stock()], [20, 99]);
});
test("different company settings are both kept, the same one keeps theirs", async () => {
  const land = await colleague(async () => {}, { taxRate: 5, settings: { lists: { units: ["kg", "box"] } } }); start(); land();
  setCompany({ phone: "2" }); setConfig({ settings: { lists: { units: ["ton"], payMethods: ["Cash"] } } }); await settle();
  const { company, config } = saved.snapshot;
  assert.deepEqual([company.phone, config.taxRate, config.settings.lists.units, config.settings.lists.payMethods], ["2", 5, ["kg", "box"], ["Cash"]]);
  assert.equal(notes.length, 1); p.useMine(notes[0]); await settle(); assert.deepEqual(saved.snapshot.config.settings.lists.units, ["ton"]); assert.equal(CONFIG.taxRate, 5);
});
test("many people saving at once all get through", async () => {
  start(); let n = 0; const again = () => { saved = { snapshot: { ...copy(saved.snapshot), db: { ...online(), vendors: [...online().vendors, { id: `V${++n}`, name: "v" }] } }, version: saved.version + 1 }; if (n < 5) fail.before = again; };
  fail.before = again; await sbPost("adjust_stock", { pid: "P-001", delta: -3 }); await settle(400);
  assert.equal(online().vendors.length, 5); assert.equal(stock(), 87); assert.equal(seen.at(-1), "saved");
});
test("work done without a connection is combined when it returns", async () => {
  start(); fail.offline = true; await invoice("INV-1001", 2); await settle(); (await colleague(() => invoice("INV-1001", 3)))();
  fail.offline = false; await p.save(); assert.equal(online().invoices.length, 3); assert.equal(stock(), 85);
});

test("the books never change currency under an entry somebody made at the same time", async () => {
  // A workspace with nothing recorded yet, so its currency can still change.
  for (const t of ["invoices", "invoice_items"]) saved.snapshot.db[t] = [];
  openWorkspace(ws, copy(saved.snapshot));
  let land = await colleague(() => invoice("INV-1000", 1)); start(); land();
  setConfig({ currency: "USD" }); await settle();
  assert.equal(saved.snapshot.config.currency, "PKR"); assert.equal(online().invoices.length, 1); assert.match(notes[0].text, /currency of your books was not changed/); p.stop();

  for (const t of ["invoices", "invoice_items"]) saved.snapshot.db[t] = [];
  openWorkspace(ws, copy(saved.snapshot));
  land = await colleague(async () => {}, { currency: "USD" }); start(); land();
  await invoice("INV-1000", 1); await settle();
  assert.equal(CONFIG.currency, "USD"); assert.equal(online().invoices.length, 0); assert.match(notes[0].text, /from PKR to USD/);
});
