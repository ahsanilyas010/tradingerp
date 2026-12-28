// Two people working at the same time: what each of them did is kept, once. Run with "npm run test:rules".
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

globalThis.document = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
const { getDb, sbPost, exportDb, loadDb, setRecorder } = await import("../data/mockApi.js");
const { startPersistence, hasUnsaved } = await import("./persist.js");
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
const click = () => p.click(), start = (more = {}) => { open = false; notes = []; seen = []; p = startPersistence(backend, "t1", saved.version, (s, m) => { seen.push(s); if (s === "merged") notes.push(...(m || [])); }, { delay: 5, poll: 0, quiet: 20, saves: saved.snapshot.saves, formOpen: () => open, ...more }); return p; };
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
test("nothing comes in between two steps of one click", async () => {
  const land = await colleague(() => invoice("INV-1001", 5)); start({ quiet: 80 }); land();
  click(); await invoice("INV-1001", 7); await settle(40);          // the first step was refused by now
  assert.equal(getDb().invoices.find(i => i.id === "INV-1001").total, 140);
  await sbPost("upsert_payment", { payment: { id: "PAY-1", date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1001", amount: 140, method: "Cash" } }); await settle(400);
  assert.deepEqual([get("payments", "PAY-1").ref_id, get("invoices", "INV-1001").status, get("invoices", "INV-1002").status], ["INV-1002", "Unpaid", "Paid"]);
  click(); await sbPost("upsert_invoice", { invoice: { id: "INV-1001", notes: "for theirs" } }); await settle(300); assert.equal(get("invoices", "INV-1001").notes, "for theirs");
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
  await sbPost("adjust_stock", { pid: "P-001", delta: 1 }); await p.save(); await settle();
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
test("nothing comes in while a form is open, and what the form saves is combined afterwards", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(async () => { await customer({ ...c, mobile: "0333" }); await invoice("INV-1001", 5); }); start({ poll: 10 }); open = true; land(); await settle();
  assert.equal(getDb().customers[0].mobile, "0300");
  click(); await customer({ ...c, city: "Quetta" }); click(); await invoice("INV-1001", 4); await sbPost("upsert_invoice", { invoice: { id: "INV-1001", notes: "second step" } }); await settle();
  assert.equal(seen.at(-1), "waiting"); assert.equal(online().invoices.length, 2);
  open = false; await settle();
  assert.deepEqual([get("customers", "C1").mobile, get("customers", "C1").city], ["0333", "Quetta"]);
  assert.deepEqual(online().invoices.map(i => [i.id, i.total, i.notes]).sort(), [["INV-1000", 200, ""], ["INV-1001", 100, ""], ["INV-1002", 80, "second step"]]);
});
test("signing out saves without waiting for an open form", async () => {
  const land = await colleague(() => customer({ id: "C2", name: "Theirs" })); start(); open = true; land();
  await customer({ id: "C3", name: "Mine" }); await p.flush(); assert.equal(online().customers.length, 3);
});
test("the cost of dispatched goods stays on the order when a colleague saved something else", async () => {
  const items = [{ product_id: "P-001", qty: 10, rate: 5 }]; await sbPost("upsert", { table: "sales_orders", row: { id: "SO-1", customer: "Ali", status: "Picking", items } }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const land = await colleague(() => invoice("INV-1001", 1)); start({ poll: 10 }); open = true; land(); await settle(); click();
  await sbPost("adjust_stock", { pid: "P-001", delta: -10, sale: true }); await sbPost("upsert", { table: "sales_orders", row: { id: "SO-1", status: "Dispatched", items: [{ ...items[0], unit_cost: 7 }] } }); open = false; await settle();
  const so = getDb().sales_orders.find(o => o.id === "SO-1"); assert.equal(so.status, "Dispatched"); assert.equal(so.items[0].unit_cost, 7);
});
test("an order that both dispatched leaves stock once, and the whole second click is left out", async () => {
  await sbPost("upsert", { table: "sales_orders", row: { id: "SO-1", customer: "Ali", status: "Picking" } }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const dispatch = async () => { await sbPost("adjust_stock", { pid: "P-001", delta: -10 }); await sbPost("upsert", { table: "sales_orders", row: { id: "SO-1", status: "Dispatched" } }); };
  const land = await colleague(dispatch); start({ poll: 10 }); open = true; land(); await settle(); click(); await dispatch(); open = false; await settle();
  assert.equal(stock(), 80); assert.equal(notes.length, 1); assert.match(notes[0].text, /already changed SO-1 to "Dispatched"/);
});
test("voiding an invoice that a colleague was just paid for changes nothing", async () => {
  const land = await colleague(() => sbPost("upsert_payment", { payment: { id: "PAY-9", date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1000", amount: 200, method: "Cash" } })); start(); land();
  await sbPost("upsert_invoice", { invoice: { id: "INV-1000", status: "VOIDED", total: 0 } }); await settle();
  assert.deepEqual([get("invoices", "INV-1000").status, get("invoices", "INV-1000").total, stock()], ["Paid", 200, 90]); assert.match(notes[0].text, /already changed INV-1000|already changed Ali Traders/);
});
test("a customer that a colleague just used is not deleted, and one a colleague deleted comes back when it was used", async () => {
  await customer({ id: "C2", name: "Two" }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  let land = await colleague(() => invoice("INV-1001", 1, { cust_id: "C2" })); start(); land(); await sbPost("delete_customer", { id: "C2" }); await settle();
  assert.ok(get("customers", "C2")); assert.match(notes[0].text, /not deleted.*INV-1001/); p.stop();
  await customer({ id: "C3", name: "Three" }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 9 };
  land = await colleague(() => sbPost("delete_customer", { id: "C3" })); start(); land(); await invoice("INV-1005", 1, { cust_id: "C3" }); await settle();
  assert.equal(get("customers", "C3").name, "Three"); assert.ok(get("invoices", "INV-1005")); assert.match(notes[0].text, /It is back/);
});
test("what a colleague deleted gets no payment", async () => {
  const land = await colleague(() => sbPost("delete_invoice", { id: "INV-1000" })); start(); land();
  await sbPost("upsert_payment", { payment: { id: "PAY-1", date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1000", amount: 200, method: "Cash" } }); await settle();
  assert.equal(online().payments.length, 0); assert.match(notes[0].text, /INV-1000 was deleted by a colleague/);
});
test("an invoice that both marked paid is paid once, unless the person adds it anyway", async () => {
  const pay = id => sbPost("upsert_payment", { payment: { id, date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1000", amount: 200, method: "Cash" } });
  const land = await colleague(() => pay("PAY-7")); start(); land(); await pay("PAY-8"); await settle();
  assert.deepEqual(online().payments.map(x => x.id), ["PAY-7"]); assert.match(notes[0].text, /was not added/);
  p.useMine(notes[0]); await settle(); assert.equal(online().payments.length, 2);
});
test("two people dividing one advance do not create money", async () => {
  await sbPost("upsert", { table: "payments", row: { id: "ADV-1", type: "Made", party_id: "V1", amount: 1000 } }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const divide = async (use, rest) => { await sbPost("upsert_payment", { payment: { id: rest, type: "Made", party_id: "V1", amount: 1000 - use } }); await sbPost("upsert_payment", { payment: { id: "ADV-1", type: "Made", party_id: "V1", amount: use, notes: `used ${use}` } }); };
  const land = await colleague(() => divide(400, "ADV-2")); start(); land(); click(); await divide(700, "ADV-3"); await settle();
  assert.equal(online().payments.reduce((s, x) => s + x.amount, 0), 1000); assert.match(notes[0].text, /not saved/);
});
test("'Use mine' does nothing to a record that was deleted meanwhile", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(() => customer({ ...c, mobile: "0333" })); start(); land(); await customer({ ...c, mobile: "0321" }); await settle();
  await sbPost("delete_customer", { id: "C1" }); p.useMine(notes[0]); await settle(); assert.equal(online().customers.length, 0); assert.match(notes.at(-1).text, /deleted or voided in the meantime/);
});
test("both change one invoice: theirs stays whole, and the person is asked to do theirs again", async () => {
  for (const [ours, theirs] of [[{ notes: "mine" }, 20], [{ status: "VOIDED", total: 0 }, 20]]) {
    const land = await colleague(() => invoice("INV-1000", theirs)); notes = []; start(); land(); await sbPost("upsert_invoice", { invoice: { id: "INV-1000", ...ours } }); await settle(); p.stop();
    const i = get("invoices", "INV-1000"); assert.deepEqual([i.total, i.status, i.notes, stock()], [400, "Unpaid", "", 80]); assert.match(notes[0].text, /do it again/);
    await invoice("INV-1000", 10); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: saved.version + 1 };
  }
});
test("different company settings are both kept, the same one keeps theirs", async () => {
  const land = await colleague(async () => {}, { taxRate: 5, settings: { lists: { units: ["kg", "box"] } } }); start(); land();
  setCompany({ phone: "2" }); setConfig({ settings: { lists: { units: ["ton"], payMethods: ["Cash"] } } }); await settle();
  const { company, config } = saved.snapshot;
  assert.deepEqual([company.phone, config.taxRate, config.settings.lists.units, config.settings.lists.payMethods], ["2", 5, ["kg", "box"], ["Cash"]]);
  assert.equal(notes.length, 1); p.useMine(notes[0]); await settle(); assert.deepEqual(saved.snapshot.config.settings.lists.units, ["ton"]); assert.equal(CONFIG.taxRate, 5);
});
test("two people's rider commission changes both stay in the history", async () => {
  const rate = (since, first) => ({ first, large: 2, small: 1, from: 9, since }), ten = "2026-12-01T10:00:00.000Z", five = "2026-12-01T10:05:00.000Z";
  openWorkspace({ ...ws, tenant: { ...ws.tenant, edition: "distribution" } }, copy(saved.snapshot));
  const land = await colleague(async () => {}, { settings: { lists: {}, riderRates: [rate(five, 7)] } }); start(); land();
  setConfig({ settings: { lists: {}, riderRates: [rate(ten, 5)] } }); await settle();
  assert.deepEqual(saved.snapshot.config.settings.riderRates.map(r => [r.since, r.first]), [[ten, 5], [five, 7]]); assert.equal(notes.length, 0);
});
test("a void undone while a colleague's payment came in is undone", async () => {
  await sbPost("upsert_payment", { payment: { id: "PAY-0", date: "2026-12-23", type: "Received", party_id: "C1", amount: 20 } }); saved.snapshot.db = copy(exportDb());
  const land = await colleague(() => sbPost("upsert_payment", { payment: { id: "PAY-1", date: "2026-12-23", type: "Received", party_id: "C1", amount: 50 } })); start(); land();
  click(); await sbPost("upsert_invoice", { invoice: { id: "INV-1000", status: "VOIDED", total: 0 } }); click(); await sbPost("upsert_invoice", { invoice: { id: "INV-1000", status: "Partial", total: 200 } }); await settle();
  const i = get("invoices", "INV-1000"); assert.deepEqual([i.status, i.total, notes], ["Partial", 200, []]); assert.equal(i.void_was, undefined);
});
test("many people saving at once all get through", async () => {
  start(); let n = 0; const again = () => { saved = { snapshot: { ...copy(saved.snapshot), db: { ...online(), vendors: [...online().vendors, { id: `V${++n}`, name: "v" }] } }, version: saved.version + 1 }; if (n < 5) fail.before = again; };
  fail.before = again; await sbPost("adjust_stock", { pid: "P-001", delta: -3 }); await settle(400);
  assert.equal(online().vendors.length, 5); assert.equal(stock(), 87); assert.equal(seen.at(-1), "saved");
});
test("work done without a connection is combined when it returns", async () => {
  start(); fail.offline = true; await invoice("INV-1001", 2); await settle(); (await colleague(() => invoice("INV-1001", 3)))();
  fail.offline = false; await p.save(); await settle(); assert.equal(online().invoices.length, 3); assert.equal(stock(), 85);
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
test("what was done to a record that was not saved never reaches a colleague's record with the same number", async () => {
  await sbPost("upsert", { table: "sales_orders", row: { id: "SO-1", status: "Ready" } }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const bill = async () => { await invoice("INV-1001", 2); await sbPost("upsert", { table: "sales_orders", row: { id: "SO-1", status: "Invoiced" } }); };
  const land = await colleague(bill); start(); land(); click(); await bill(); click(); await sbPost("upsert_invoice", { invoice: { id: "INV-1001", status: "VOIDED", total: 0 } }); await settle();
  assert.deepEqual([online().invoices.length, get("invoices", "INV-1001").status, get("invoices", "INV-1001").total, stock()], [2, "Unpaid", 40, 88]); assert.match(notes[1].text, /INV-1001 itself was not saved/);
});
test("links between unsaved records still hold when a second colleague saves before ours gets through", async () => {
  const land = await colleague(() => invoice("INV-1001", 5)); start(); land();
  fail.before = null; await invoice("INV-1001", 7); await sbPost("upsert_payment", { payment: { id: "PAY-1", date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1001", amount: 140, method: "Cash" } });
  let n = 0; const load = backend.loadSnapshot; backend.loadSnapshot = async () => { const r = await load(); if (!n++) { const db = copy(online()); db.invoices = db.invoices.filter(i => i.id !== "INV-1001"); saved = { snapshot: { ...saved.snapshot, db }, version: saved.version + 1 }; } return r; };
  await settle(300); backend.loadSnapshot = load;
  assert.equal(get("payments", "PAY-1").ref_id, "INV-1002"); assert.equal(get("invoices", "INV-1002").status, "Paid"); assert.equal(get("invoices", "INV-1001"), undefined);
});
test("a refused payment is not added to an invoice that was deleted after the note", async () => {
  const pay = id => sbPost("upsert_payment", { payment: { id, date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-1000", amount: 200, method: "Cash" } });
  const land = await colleague(() => pay("PAY-7")); start(); land(); await pay("PAY-8"); await settle();
  await sbPost("delete_invoice", { id: "INV-1000" }); p.useMine(notes[0]); await settle(); assert.equal(online().payments.length, 1); assert.match(notes.at(-1).text, /deleted or voided/);
});
test("a change made with 'Use mine' counts as unsaved at once", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(() => customer({ ...c, mobile: "0333" })); start(); land(); await customer({ ...c, mobile: "0321" }); await settle();
  assert.equal(hasUnsaved(), false); p.useMine(notes[0]); assert.equal(hasUnsaved(), true); await settle(); assert.equal(hasUnsaved(), false);
});
test("editing an invoice does not bring back a customer that a colleague replaced on it", async () => {
  await customer({ id: "C2", name: "Double" }); await invoice("INV-1000", 10, { cust_id: "C2" }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const land = await colleague(async () => { await invoice("INV-1000", 10, { cust_id: "C1" }); await sbPost("delete_customer", { id: "C2" }); }); start(); land();
  await invoice("INV-1000", 10, { cust_id: "C2", notes: "mine" }); await settle();
  assert.deepEqual([online().customers.length, get("invoices", "INV-1000").cust_id, get("invoices", "INV-1000").notes], [1, "C1", ""]); assert.match(notes[0].text, /do it again/);
});
test("'Use mine' waits while a form is open", async () => {
  const c = { ...get("customers", "C1") }, land = await colleague(() => customer({ ...c, mobile: "0333" })); start(); land(); await customer({ ...c, mobile: "0321" }); await settle();
  open = true; assert.equal(p.useMine(notes[0]), false); open = false; assert.equal(p.useMine(notes[0]), true); await settle(); assert.equal(get("customers", "C1").mobile, "0321");
});
const emptyBooks = () => { for (const t of ["invoices", "invoice_items"]) saved.snapshot.db[t] = []; openWorkspace(ws, copy(saved.snapshot)); };
test("an invoice entered right after a currency change that could not hold is not counted in the old currency", async () => {
  emptyBooks(); const land = await colleague(() => invoice("INV-1000", 1)); start(); land();
  click(); setConfig({ currency: "USD" }); click(); await invoice("INV-1000", 7); await settle(300);
  assert.deepEqual([saved.snapshot.config.currency, online().invoices.map(i => i.total)], ["PKR", [20]], JSON.stringify(notes));
});
test("two people choose different currencies: theirs stays, and nothing typed in ours is counted in theirs", async () => {
  emptyBooks(); const land = await colleague(async () => {}, { currency: "EUR" }); start(); land();
  click(); setConfig({ currency: "USD" }); click(); await invoice("INV-1000", 7); await settle(300);
  assert.deepEqual([saved.snapshot.config.currency, online().invoices.length], ["EUR", 0], JSON.stringify(notes));
});
test("two people choose the same currency: both entries are kept", async () => {
  emptyBooks(); const land = await colleague(() => invoice("INV-1000", 1), { currency: "USD" }); start(); land();
  click(); setConfig({ currency: "USD" }); click(); await invoice("INV-1000", 7); await settle(300);
  assert.deepEqual([saved.snapshot.config.currency, online().invoices.map(i => i.total).sort()], ["USD", [140, 20]]); assert.deepEqual(notes.map(n => n.kind), ["number"]);
});
test("an exchange rate typed in the old currency while a colleague switches", async () => {
  emptyBooks(); const land = await colleague(async () => {}, { currency: "USD" }); start(); land();
  click(); await sbPost("upsert", { table: "fx_rates", key: "code", row: { code: "EUR", rate: 300 } }); await settle(300);
  assert.deepEqual([saved.snapshot.config.currency, (online().fx_rates || []).length], ["USD", 0], JSON.stringify(notes));
});
test("an exchange rate a colleague typed in the old currency does not survive our change", async () => {
  emptyBooks(); const land = await colleague(() => sbPost("upsert", { table: "fx_rates", key: "code", row: { code: "EUR", rate: 300 } })); start(); land();
  click(); setConfig({ currency: "USD" }); await settle(300);
  assert.ok(saved.snapshot.config.currency === "PKR" || !(online().fx_rates || []).length, JSON.stringify([saved.snapshot.config.currency, online().fx_rates, notes]));
});
const buy = (id, fc, rate) => sbPost("upsert_purchase", { purchase: { id, date: "2026-12-23", vendor_id: "V1", total: fc * rate, status: "Ordered", moves_stock: false, currency: "EUR", total_fc: fc, fx_rate: rate, items: [] } });
const settleFc = (id, ref, fc, rate) => sbPost("upsert_payment", { payment: { id, date: "2026-12-23", type: "Made", party_id: "V1", ref_id: ref, amount: fc * rate, currency: "EUR", amount_fc: fc, fx_rate: rate, method: "Bank Transfer" } });
test("two foreign purchases at once keep currency, amount and rate, each its number", async () => {
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Euro Co", currency: "EUR" } }); saved = { ...saved, snapshot: { ...saved.snapshot, db: exportDb() } };
  const land = await colleague(() => buy("PO-1", 100, 300)); start(); land(); click(); await buy("PO-1", 50, 310); await settle(300);
  assert.deepEqual(online().vendors_purchases.map(p => [p.id, p.currency, p.total_fc, p.fx_rate, p.total]).sort(), [["PO-1", "EUR", 100, 300, 30000], ["PO-2", "EUR", 50, 310, 15500]]);
});
test("two payments in foreign currency: one invoice is not paid twice, parts that fit both count", async () => {
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Euro Co", currency: "EUR" } }); await buy("PO-1", 100, 300); saved = { ...saved, snapshot: { ...saved.snapshot, db: exportDb() } }; const base = copy(saved);
  let land = await colleague(() => settleFc("PAY-1", "PO-1", 100, 305)); start(); land(); click(); await settleFc("PAY-2", "PO-1", 100, 310); await settle(300);
  assert.deepEqual(online().payments.map(p => [p.id, p.amount_fc]), [["PAY-1", 100]]); assert.equal(notes.length, 1); p.stop();
  saved = base; openWorkspace(ws, copy(saved.snapshot)); land = await colleague(() => settleFc("PAY-1", "PO-1", 40, 305)); start(); land(); click(); await settleFc("PAY-2", "PO-1", 60, 310); await settle(300);
  assert.deepEqual(online().payments.map(p => p.amount_fc).sort(), [40, 60]); assert.deepEqual(notes, []);
});
// ── Buying in a foreign currency (settleRules.js divides these payments over the vendor's purchases) ──
const euro = async (...purchases) => { await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Euro Co", currency: "EUR" } }); for (const p of purchases) await buy(...p); saved = { ...saved, snapshot: { ...saved.snapshot, db: exportDb() } }; };
const rateNow = (rate, date = "2026-12-23") => Promise.all([sbPost("upsert", { table: "fx_rates", key: "code", row: { code: "EUR", rate } }), sbPost("upsert", { table: "fx_history", row: { id: `EUR-${date}`, code: "EUR", date, rate } })]);
test("money on account that a colleague's entry used for a purchase counts when we pay that purchase", async () => {
  await euro(["PO-1", 100, 300]);
  const land = await colleague(() => settleFc("PAY-1", null, 100, 305)); start(); land(); click(); await settleFc("PAY-2", "PO-1", 100, 310); await settle(300);
  assert.deepEqual(online().payments.map(p => p.id), ["PAY-1"]); assert.match(notes[0].text, /was not added/);
});
test("a purchase gets another rate while a colleague pays it: both are kept and it is settled in the books", async () => {
  await euro(["PO-1", 100, 300]);
  const land = await colleague(() => settleFc("PAY-1", "PO-1", 100, 305)); start(); land(); click(); await buy("PO-1", 100, 320); await settle(300);
  assert.deepEqual([get("vendors_purchases", "PO-1").total, get("payments", "PAY-1").amount, get("payments", "PAY-1").amount_fc, notes], [32000, 32000, 100, []]);
});
test("a payment's note is kept although a colleague's new rate changed what it takes off in the books", async () => {
  await euro(["PO-1", 100, 300]); await settleFc("PAY-1", "PO-1", 100, 305); saved = { ...saved, snapshot: { ...saved.snapshot, db: exportDb() } };
  const pay = copy(get("payments", "PAY-1")), land = await colleague(() => buy("PO-1", 100, 320)); start(); land(); click(); await sbPost("upsert_payment", { payment: { ...pay, notes: "By wire" } }); await settle(300);
  assert.deepEqual([get("payments", "PAY-1").notes, get("payments", "PAY-1").amount, notes], ["By wire", 32000, []]);
});
test("a payment edited by both in the amount paid stays refused", async () => {
  await euro(["PO-1", 100, 300]); await settleFc("PAY-1", "PO-1", 50, 305); saved = { ...saved, snapshot: { ...saved.snapshot, db: exportDb() } };
  const land = await colleague(() => settleFc("PAY-1", "PO-1", 60, 305)); start(); land(); click(); await settleFc("PAY-1", "PO-1", 70, 305); await settle(300);
  assert.equal(get("payments", "PAY-1").amount_fc, 60); assert.equal(notes.length, 1);
});
test("a purchase cannot change currency when a colleague just paid it", async () => {
  await euro(["PO-1", 100, 300]);
  const land = await colleague(() => settleFc("PAY-1", "PO-1", 100, 305)); start(); land(); click();
  await sbPost("upsert_purchase", { purchase: { ...copy(get("vendors_purchases", "PO-1")), currency: "USD", fx_rate: 280, total: 28000 } }); await settle(300);
  assert.deepEqual([get("vendors_purchases", "PO-1").currency, get("vendors_purchases", "PO-1").total], ["EUR", 30000]); assert.match(notes[0].text, /currency cannot change/);
});
test("the first rate of a currency, remembered with two purchases at once, refuses neither purchase", async () => {
  await euro();
  const land = await colleague(async () => { await buy("PO-1", 100, 300); await rateNow(300); }); start(); land(); click(); await buy("PO-1", 50, 310); await rateNow(310); await settle(300);
  assert.deepEqual(online().vendors_purchases.map(p => [p.id, p.fx_rate]).sort(), [["PO-1", 300], ["PO-2", 310]]);
  assert.deepEqual([online().fx_rates.map(x => x.rate), online().fx_history.map(x => x.rate)], [[300], [300]]); assert.deepEqual(notes.map(n => n.kind).sort(), ["field", "number"]);
});
const spend = (id, fc, rate, more = {}) => sbPost("upsert_expense", { expense: { id, date: "2026-12-23", category: "Freight", amount: fc * rate, currency: "EUR", amount_fc: fc, fx_rate: rate, ...more } });
test("two foreign expenses at once are both kept; one that both changed is not mixed", async () => {
  let land = await colleague(() => spend("EXP-1", 10, 300)); start(); land(); click(); await spend("EXP-1", 20, 310); await settle(300);
  assert.deepEqual(online().expenses.map(e => [e.id, e.amount_fc, e.fx_rate, e.amount]).sort(), [["EXP-1", 10, 300, 3000], ["EXP-2", 20, 310, 6200]]); p.stop();
  openWorkspace(ws, copy(saved.snapshot)); land = await colleague(() => spend("EXP-1", 10, 320)); start(); land(); click(); await spend("EXP-1", 15, 300); await settle(300);
  const e = get("expenses", "EXP-1"); assert.deepEqual([e.amount_fc, e.fx_rate, e.amount], [10, 320, 3200]); assert.equal(notes.length, 1);
});
test("a foreign cheque that both cleared is one payment, at the first person's rate", async () => {
  await euro(["PO-1", 100, 300]); await sbPost("upsert", { table: "cheques", row: { id: "CHQ-1", type: "Issued", party_id: "V1", number: "77", amount: 100, currency: "EUR", status: "Deposited" } }); saved = { ...saved, snapshot: { ...saved.snapshot, db: exportDb() } };
  const clear = async rate => { await sbPost("upsert", { table: "cheques", row: { ...copy(get("cheques", "CHQ-1")), status: "Cleared" } }); await sbPost("upsert_payment", { payment: { id: "PAY-CHQ-1", date: "2026-12-23", type: "Made", party_id: "V1", amount: 100 * rate, currency: "EUR", amount_fc: 100, fx_rate: rate, method: "Cheque" } }); };
  const land = await colleague(() => clear(305)); start(); land(); click(); await clear(315); await settle(300);
  assert.deepEqual(online().payments.map(x => [x.id, x.fx_rate, x.amount]), [["PAY-CHQ-1", 305, 30000]]); assert.equal(get("cheques", "CHQ-1").status, "Cleared"); assert.equal(notes.length, 1);
});
test("two people set the rate of one currency", async () => {
  const set = r => sbPost("upsert", { table: "fx_rates", key: "code", row: { code: "EUR", rate: r } });
  const land = await colleague(() => set(300)); start(); land(); click(); await set(310); await settle(300);
  assert.deepEqual([online().fx_rates.length, online().fx_rates[0].rate], [1, 300]); assert.equal(notes[0]?.kind, "field", JSON.stringify(notes));
});
test("a customer added while a colleague changes the currency is kept", async () => {
  emptyBooks(); const land = await colleague(() => invoice("INV-1000", 1), { currency: "USD" }); start(); land(); await customer({ id: "C2", name: "Mine" }); await settle();
  assert.equal(get("customers", "C2")?.name, "Mine"); assert.deepEqual(notes, []);
});

after(() => p?.stop());
test("the database giving fields back in another order is not a change", async () => {
  const turned = v => (Array.isArray(v) ? v.map(turned) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v);
  await sbPost("upsert", { table: "boms", row: { id: "BOM-1", name: "Kit", components: [{ product_id: "P-001", qty: 1 }] } });
  await sbPost("upsert_invoice", { invoice: { id: "INV-1000", taxes: [{ id: "v", name: "VAT", rate: 10, amount: 20 }], tax_total: 20, total: 220 } });
  saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 }; const land = await colleague(() => customer({ id: "C2", name: "Theirs" })); start();
  land(); saved.snapshot = turned(saved.snapshot);
  await sbPost("upsert_invoice", { invoice: { id: "INV-1000", taxes: [{ id: "v", name: "VAT", rate: 20, amount: 40 }], tax_total: 40, total: 240 } }); click(); await sbPost("remove", { table: "boms", id: "BOM-1" }); await settle();
  assert.deepEqual([get("invoices", "INV-1000").total, online().boms.length, notes], [240, 0, []]);
});
test("a save whose answer was lost is recognised after many other saves", async () => {
  start(); fail.answer = true; await sbPost("adjust_stock", { pid: "P-001", delta: 10 }); await settle();
  assert.equal(stock(), 100); const mark = saved.snapshot.saves.at(-1);
  saved = { snapshot: { ...saved.snapshot, saves: [mark, ...Array.from({ length: 60 }, (_, i) => `other${i}.1`)] }, version: saved.version + 60 };
  fail.answer = false; await p.save(); await settle(); assert.equal(stock(), 100);
});
test("two people doing the same monthly invoices or using the same points: the second is left out", async () => {
  await sbPost("upsert", { table: "retainers", row: { id: "R-1", next_invoice: "2026-12-01" } }); await sbPost("upsert", { table: "loyalty", key: "customer_id", row: { customer_id: "C1", points: 600, visits: 1 } });
  saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const bill = async () => { await invoice("INV-1001", 1); await sbPost("upsert", { table: "retainers", row: { id: "R-1", next_invoice: "2027-01-01" } }); };
  const redeem = () => sbPost("upsert", { table: "loyalty", key: "customer_id", row: { customer_id: "C1", points: 100, visits: 1 } });
  const land = await colleague(async () => { await bill(); await redeem(); }); start(); land(); click(); await bill(); click(); await redeem(); await settle();
  assert.deepEqual([online().invoices.length, online().loyalty[0].points, notes.length], [2, 100, 2]);
});
test("two people merging the same customers never leave invoices without one", async () => {
  await customer({ id: "C2", name: "Ali Traders" }); await invoice("INV-1001", 1, { cust_id: "C2" }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const merge = (keepId, gone) => sbPost("merge_customers", { groups: [{ keepId, mergeIds: [gone] }] });
  const land = await colleague(() => merge("C2", "C1")); start(); land(); await merge("C1", "C2"); await settle();
  assert.deepEqual(online().customers.map(c => c.id), ["C2"]); assert.ok(online().invoices.every(i => i.cust_id === "C2")); assert.match(notes[0].text, /merge was not made/);
});
test("a new number is followed in links and notes, not in what a person typed elsewhere", async () => {
  const land = await colleague(() => invoice("INV-1001", 1)); start(); land(); await invoice("INV-1001", 2);
  await sbPost("upsert_purchase", { purchase: { id: "PO-1", date: "2026-12-23", vendor_id: "V1", vendor_inv_no: "INV-1001", notes: "For INV-1001", total: 0 } }); await settle();
  assert.deepEqual([get("vendors_purchases", "PO-1").vendor_inv_no, get("vendors_purchases", "PO-1").notes], ["INV-1001", "For INV-1002"]);
});
test("deleting an invoice does not take away lines a colleague changed to the same total", async () => {
  const land = await colleague(() => invoice("INV-1000", 20, { total: 200, items: [{ product_id: "P-001", product_name: "Bolt", qty: 20, rate: 10, total: 200 }] })); start(); land();
  await sbPost("delete_invoice", { id: "INV-1000" }); await settle(); assert.ok(get("invoices", "INV-1000")); assert.match(notes[0].text, /not deleted/);
});
test("a person's own next step counts although a colleague's purchase changed the cost of the materials", async () => {
  await sbPost("upsert", { table: "boms", row: { id: "BOM-1", name: "Kit", components: [{ product_id: "P-001", qty: 1 }] } });
  await sbPost("upsert", { table: "production_orders", row: { id: "MO-1", bom_id: "BOM-1", product_id: "P-001", product_name: "Bolt", qty: 10, status: "Planned" } });
  saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const land = await colleague(() => sbPost("upsert_purchase", { purchase: { id: "PO-1", date: "2026-12-23", vendor_id: "V1", total: 5000, status: "Received", moves_stock: true, items: [{ product_id: "P-001", product_name: "Bolt", qty: 50, rate: 100, total: 5000 }] } })); start(); land();
  await sbPost("issue_materials", { id: "MO-1" }); click(); await sbPost("upsert", { table: "production_orders", row: { id: "MO-1", status: "QC" } }); await settle();
  assert.deepEqual([get("production_orders", "MO-1").status, notes], ["QC", []]);
});
test("time billed on an invoice that got another number points to that number", async () => {
  await sbPost("upsert", { table: "timesheets", row: { id: "TS-1", hours: 2 } }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const land = await colleague(() => invoice("TX26-1001", 1)); start(); land(); click();
  await invoice("TX26-1001", 2, { notes: "Hours on TX26-1001" }); await sbPost("upsert", { table: "timesheets", row: { id: "TS-1", invoiced: "TX26-1001" } }); await settle();
  assert.deepEqual([online().timesheets[0].invoiced, get("invoices", "TX26-1002").notes], ["TX26-1002", "Hours on TX26-1002"]);
});
test("a foreign invoice that both marked paid is paid once", async () => {
  await sbPost("upsert_invoice", { invoice: { id: "INV-2000", date: "2026-12-23", cust_id: "C1", total: 2800, currency: "USD", fx_rate: 280, total_fc: 10, status: "Unpaid", items: [] } }); saved = { snapshot: { ...saved.snapshot, db: exportDb() }, version: 2 };
  const pay = id => sbPost("upsert_payment", { payment: { id, date: "2026-12-23", type: "Received", party_id: "C1", ref_id: "INV-2000", currency: "USD", amount_fc: 10, fx_rate: 280, amount: 2800, method: "Cash" } });
  const land = await colleague(() => pay("PAY-7")); start(); land(); await pay("PAY-8"); await settle();
  assert.deepEqual([online().payments.map(x => x.id), get("invoices", "INV-2000").status], [["PAY-7"], "Paid"]); assert.match(notes[0].text, /was not added/);
});
test("goods sold at the till keep the cost on the bill when a colleague's purchase changes the average", async () => {
  const buy = () => sbPost("upsert_purchase", { purchase: { id: "PO-1", date: "2026-12-23", vendor_id: "V", total: 2400, items: [{ product_id: "P-001", product_name: "Bolt", qty: 100, rate: 24, total: 2400 }] } });
  const value = () => { const x = get("products", "P-001"); return x.current_stock * x.cost_price; }, before = value(), land = await colleague(buy); start({ quiet: 60 }); land(); click();
  const { unit_cost } = await sbPost("adjust_stock", { pid: "P-001", delta: -10, sale: true });
  await sbPost("upsert_invoice", { invoice: { id: "POS-1", date: "2026-12-23", cust_id: "C1", total: 200, status: "Paid", moves_stock: false, items: [{ product_id: "P-001", product_name: "Bolt", qty: 10, rate: 20, total: 200, unit_cost }] } }); await settle(400);
  assert.equal(online().invoice_items.find(i => i.invoice_id === "POS-1").unit_cost, 12); assert.ok(Math.abs(value() - (before + 2400 - 120)) < 0.01, `${value()}`);
});
test("what was done after switching to first in, first out is done that way again", async () => {
  const land = await colleague(() => customer({ id: "C2", name: "Theirs" })); start({ quiet: 60 }); land();
  setConfig({ settings: { ...CONFIG.settings, costing: "fifo" } }); await settle(5); click();
  await sbPost("upsert_purchase", { purchase: { id: "PO-1", date: "2026-12-23", vendor_id: "V", total: 2400, items: [{ product_id: "P-001", product_name: "Bolt", qty: 100, rate: 24, total: 2400 }] } }); await settle(400);
  assert.deepEqual(get("products", "P-001").layers.map(l => l.cost), [12, 24]); assert.equal(saved.snapshot.config.settings.costing, "fifo"); assert.equal(CONFIG.settings.costing, "fifo"); assert.ok(online().customers.some(c => c.id === "C2")); assert.deepEqual(notes, []);
});
