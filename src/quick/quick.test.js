// Quick entries reach the workspace exactly once, whoever else is saving and however bad the line is.
// Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// The few browser parts these files touch.
const kept = new Map(), on = {};
globalThis.localStorage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) };
globalThis.document = { visibilityState: "visible", addEventListener: (e, f) => { on[e] = f; }, removeEventListener() {} };

const { getDb, sbPost, exportDb } = await import("../data/mockApi.js");
const { startPersistence, hasUnsaved } = await import("../lib/persist.js");
const { setConfig } = await import("../lib/config.js");
const { openWorkspace } = await import("../lib/workspace.js");
const { addEntry, sendWaiting } = await import("./sync.js");
const { readBook, readOutbox, makeBook } = await import("./store.js");
const { amountOf, bookedAmount, problemWith, blankEntry, freshRate, inCurrency, shareText, withSeenTaxes } = await import("./entries.js");

const ws = { user: { id: "u1", name: "Owner", email: "o@x.pk" }, role: "owner", settings: {}, tenant: { id: "t1", name: "Co", edition: "manufacturing", seed_mode: "blank", status: "active", open: true } };
let saved, backend, fail;
const copy = x => JSON.parse(JSON.stringify(x));
beforeEach(async () => {
  kept.clear(); fail = {};
  openWorkspace(ws, { db: {}, config: { currency: "PKR", taxRate: 18 } });
  await sbPost("insert_product", { product: { id: "P-001", name: "Bolt", trade_price: 20, cost_price: 12, current_stock: 100, type: "finished" } });
  await sbPost("upsert_customer", { customer: { id: "C1", name: "Ali Traders" } });
  saved = { snapshot: { db: exportDb(), company: {}, config: { currency: "PKR" } }, version: 1 };
  backend = {
    getWorkspace: async () => fail.who ?? ws,
    loadSnapshot: async () => { if (fail.empty) { fail.empty--; return null; } if (fail.load) throw new Error("Failed to fetch"); return copy(saved); },
    snapshotVersion: async () => saved.version,
    saveSnapshot: async (_t, snapshot, expected) => {
      if (fail.before) { const f = fail.before; fail.before = null; await f(); }
      if (expected !== saved.version) throw Object.assign(new Error("conflict"), { conflict: true });
      saved = { snapshot: copy(snapshot), version: expected + 1 };
      if (fail.answer) { fail.answer = false; throw new Error("Failed to fetch"); }
      return saved.version;
    },
  };
});
const inv = (qty = 5, party = { id: "C1", name: "Ali Traders" }) => addEntry(ws, "invoice", { ...blankEntry("invoice"), party, items: [{ product_id: "P-001", name: "Bolt", qty: String(qty), rate: "20" }] });
const online = () => saved.snapshot.db, stock = () => online().products.find(p => p.id === "P-001").current_stock;
// What somebody at a computer does between our load and our save.
const colleague = change => async () => { const s = copy(saved); change(s.snapshot.db); saved = { snapshot: s.snapshot, version: saved.version + 1 }; };

test("an invoice gets the next number, moves stock and is marked saved", async () => {
  inv(); await sendWaiting(backend, ws);
  assert.deepEqual([online().invoices.length, online().invoices[0].id, online().invoices[0].total, stock()], [1, "INV-1000", 100, 95]);
  assert.deepEqual([readOutbox(ws)[0].state, readOutbox(ws)[0].ref], ["saved", "INV-1000"]);
});
test("when a colleague saves first, both invoices are kept under their own numbers", async () => {
  inv(); fail.before = colleague(db => db.invoices.push({ id: "INV-1000", total: 7, cust_id: "C1", status: "Unpaid" }));
  await sendWaiting(backend, ws);
  assert.deepEqual(online().invoices.map(i => i.id).sort(), ["INV-1000", "INV-1001"]);
  assert.equal(online().invoices.find(i => i.id === "INV-1000").total, 7); assert.equal(readOutbox(ws)[0].ref, "INV-1001"); assert.equal(stock(), 95);
});
test("a lost answer or no connection never loses an entry or counts it twice", async () => {
  addEntry(ws, "stock", { product_id: "P-001", name: "Bolt", direction: "in", qty: "10", reason: "", date: "2026-12-23" });
  addEntry(ws, "payment", { ...blankEntry("payment"), party: { id: "C1", name: "Ali Traders" }, amount: "50" }); inv();
  fail.load = true; await assert.rejects(sendWaiting(backend, ws)); assert.equal(readOutbox(ws).filter(e => e.state === "waiting").length, 3);
  fail.load = false; fail.answer = true; await assert.rejects(sendWaiting(backend, ws)); assert.equal(readOutbox(ws).filter(e => e.state === "waiting").length, 3);
  await sendWaiting(backend, ws); await sendWaiting(backend, ws);
  assert.deepEqual([stock(), online().payments.length, online().invoices.length, saved.version], [105, 1, 1, 2]);
  assert.ok(readOutbox(ws).every(e => e.state === "saved"));
});
test("an entry that cannot be saved says why and does not hold up the others", async () => {
  addEntry(ws, "stock", { product_id: "P-404", name: "Old nut", direction: "out", qty: "1", reason: "", date: "2026-12-23" }); inv();
  await sendWaiting(backend, ws);
  const bad = readOutbox(ws).find(e => e.kind === "stock");
  assert.equal(bad.state, "problem"); assert.match(bad.error, /Old nut is no longer/); assert.equal(online().invoices.length, 1);
});
test("a phone keeps the client's own settings and uses them", async () => {
  const settings = { lists: { payMethods: ["Cash", "Raast"], expenseCats: ["Diesel"], payTerms: ["Advance"] }, fiscalMonth: 1, invoicePrefix: "AB" };
  saved.snapshot.config.settings = settings;
  inv(); await sendWaiting(backend, ws);
  assert.deepEqual(saved.snapshot.config.settings, settings);
  assert.deepEqual([online().invoices[0].id, online().invoices[0].pay_terms], ["AB-1000", "Advance"]);
  const book = makeBook(ws); assert.deepEqual([book.methods, book.categories], [["Cash", "Raast"], ["Diesel"]]);
});
test("amounts are rounded to what the client's currency is kept in", async () => {
  const items = [{ product_id: "P-001", name: "Bolt", qty: "3", rate: "1.115" }, { product_id: "", name: "Nut", qty: "3", rate: "0.335" }];
  const add = () => addEntry(ws, "invoice", { ...blankEntry("invoice"), party: { id: "C1", name: "Ali Traders" }, items });
  add(); await sendWaiting(backend, ws); assert.deepEqual([online().invoices[0].total, online().invoice_items.map(i => i.total)], [4, [3, 1]]);
  saved.snapshot.config.currency = "USD"; saved.snapshot.db.invoices = []; saved.snapshot.db.invoice_items = []; add(); await sendWaiting(backend, ws);
  assert.deepEqual([online().invoices[0].total, online().invoice_items.map(i => i.total)], [4.36, [3.35, 1.01]]);
});
test("an entry keeps the taxes the person saw, and its message adds up", async () => {
  const vat = rate => ({ id: "v", name: "VAT", rate, kind: "percent", on: "both", compound: false, auto: true, claim: true });
  saved.snapshot.config.settings = { taxes: [vat(10)] }; saved.snapshot.db.products.push({ id: "P-002", name: "Milk", trade_price: 50, current_stock: 9, tax_ids: [] });
  await sendWaiting(backend, ws); const book = readBook(ws), party = { id: "C1", name: "Ali Traders" };
  const items = [{ product_id: "P-001", name: "Bolt", qty: "5", rate: "20" }, { product_id: "P-002", name: "Milk", qty: "1", rate: "50" }, { product_id: "", name: "Fitting", qty: "1", rate: "100" }];
  const add = kind => addEntry(ws, kind, withSeenTaxes({ ...blankEntry(kind), party, items }, book));
  const e = add("invoice"); add("quote"); assert.equal(amountOf(e), 270);
  openWorkspace(ws, { ...copy(saved.snapshot), config: { currency: "PKR" } }); assert.equal(amountOf(e), 270, "also before the workspace is loaded");
  saved.snapshot.config.settings = { taxes: [vat(50)] }; await sendWaiting(backend, ws);
  for (const doc of [online().invoices[0], online().quotes[0]]) assert.deepEqual([doc.total, doc.tax_total, doc.taxes[0].rate, doc.exempt_total], [270, 20, 10, 50]);
  assert.match(shareText(e, "INV-1", "Co", n => String(n)), /Subtotal: 250\nVAT 10%: 20\nTotal: 270/);
});
test("what was quoted before taxes were set up stays without tax", async () => {
  await sendWaiting(backend, ws); const book = readBook(ws); assert.equal(book.tax, null);
  addEntry(ws, "quote", withSeenTaxes({ ...blankEntry("quote"), party: { id: "C1", name: "Ali Traders" }, items: [{ product_id: "P-001", name: "Bolt", qty: "5", rate: "20" }] }, book));
  saved.snapshot.config.settings = { taxes: [{ id: "v", name: "VAT", rate: 10, auto: true }] }; await sendWaiting(backend, ws);
  assert.deepEqual([online().quotes[0].total, online().quotes[0].taxes], [100, []]);
});
test("an amount typed before the books changed currency goes back to the person, a stock change does not", async () => {
  addEntry(ws, "expense", { ...blankEntry("expense"), category: "Misc", amount: "500" }, undefined, "PKR");
  addEntry(ws, "stock", { product_id: "P-001", name: "Bolt", direction: "in", qty: "10", reason: "", date: "2026-12-23" }, undefined, "PKR");
  saved.snapshot.config.currency = "USD"; await sendWaiting(backend, ws);
  const e = readOutbox(ws).find(x => x.kind === "expense"); assert.equal(e.state, "problem"); assert.match(e.error, /in PKR.*now in USD/);
  assert.deepEqual([online().expenses.length, stock()], [0, 110]);
  addEntry(ws, "expense", { ...e.data, amount: "1.80" }, e.id, "USD"); await sendWaiting(backend, ws); assert.deepEqual(online().expenses.map(x => x.amount), [1.8]);
});
// ── Billing abroad ──
const abroadInv = (more = {}, kind = "invoice") => addEntry(ws, kind, { ...blankEntry(kind), party: { id: "C1", name: "Ali Traders" }, items: [{ product_id: "P-001", name: "Bolt", qty: "3", rate: "10.55" }], currency: "USD", fx_rate: 280, ...more }, undefined, "PKR");
test("a foreign invoice and its payment keep both amounts and the rate", async () => {
  const e = abroadInv(); assert.deepEqual([amountOf(e), bookedAmount(e)], [31.65, 8862]);
  await sendWaiting(backend, ws); const i = online().invoices[0];
  assert.deepEqual([i.currency, i.fx_rate, i.total_fc, i.total, i.fc.total, stock()], ["USD", 280, 31.65, 8862, 31.65, 97]);
  assert.deepEqual([online().invoice_items[0].rate_fc, online().invoice_items[0].total_fc, online().invoice_items[0].rate], [10.55, 31.65, 2954]);
  assert.match(shareText(e, "INV-1", "Co", n => `USD ${n}`), /3 x USD 10.55 = USD 31.65\n\nTotal: USD 31.65/);
  const b = readBook(ws); assert.deepEqual([b.customers[0].currency, b.rates.USD, b.currencies.includes("USD")], ["USD", 280, true]); assert.equal(online().fx_history.length, 1);
  addEntry(ws, "payment", { ...blankEntry("payment"), party: { id: "C1", name: "Ali Traders" }, amount: "31.65", currency: "USD", fx_rate: 285 }, undefined, "PKR"); await sendWaiting(backend, ws);
  assert.deepEqual([online().payments[0].currency, online().payments[0].amount_fc, online().payments[0].fx_rate, online().invoices[0].status, online().fx_rates[0].rate], ["USD", 31.65, 285, "Paid", 280]);
});
test("a foreign quotation is saved like a foreign invoice, with the taxes the person saw", async () => {
  saved.snapshot.config.settings = { taxes: [{ id: "v", name: "VAT", rate: 10, kind: "percent", on: "both", auto: true, claim: true }, { id: "l", name: "Levy", rate: 28, kind: "unit", on: "both", auto: true, claim: true }] };
  await sendWaiting(backend, ws); const book = readBook(ws);
  const d = withSeenTaxes({ ...blankEntry("quote"), party: { id: "C1", name: "Ali Traders" }, items: [{ product_id: "P-001", name: "Bolt", qty: "10", rate: "10" }], currency: "USD", fx_rate: 280 }, book);
  const e = addEntry(ws, "quote", d, undefined, "PKR"); assert.equal(amountOf(e), 111); assert.equal(amountOf({ ...e, data: { ...d, fx_rate: "" } }), 110, "no rate yet");
  await sendWaiting(backend, ws); const q = online().quotes[0];
  assert.deepEqual([q.currency, q.fx_rate, q.total_fc, q.total, q.tax_total, q.fc.tax_total, q.items[0].rate_fc], ["USD", 280, 111, 31080, 3080, 11, 10]);
});
test("prices follow the currency and come back unchanged", () => {
  const book = { currency: "PKR", rates: { USD: 285 }, history: { USD: [{ date: "2026-12-01", rate: 270 }, { date: "2026-12-20", rate: 285 }] }, products: [{ id: "P1", price: 2850 }] };
  const d = { date: "2026-12-23", items: [{ product_id: "P1", name: "Bolt", rate: "2850" }, { product_id: "", name: "Gate", rate: "123456" }] };
  const usd = inCurrency(d, "USD", book); assert.deepEqual([usd.currency, usd.fx_rate, usd.items.map(i => i.rate)], ["USD", 285, ["10", "433.2"]]);
  const eur = inCurrency(usd, "EUR", book); assert.deepEqual([eur.fx_rate, eur.items.map(i => i.rate)], ["", ["", ""]], "no rate, no price");
  const back = inCurrency(eur, "PKR", book); assert.deepEqual([back.currency, back.items.map(i => i.rate)], [undefined, ["2850", "123456"]]);
  assert.equal(freshRate({ ...usd, date: "2026-12-05" }, book).fx_rate, 270, "the rate of the day"); assert.equal(freshRate({ ...usd, rate_typed: true, fx_rate: 300 }, book).fx_rate, 300);
  assert.equal(freshRate({ ...usd, rate_typed: true, fx_rate: 300 }, { ...book, currency: "AED", rates: {}, history: {} }, "PKR").fx_rate, "", "a rate against other books");
});
test("a payment starts in the currency that is owed, an invoice in the last one billed", async () => {
  saved.snapshot.db.invoices = [{ id: "I2", date: "2026-12-10", cust_id: "C1", status: "Paid", currency: "USD", total: 28000, total_fc: 100, fx_rate: 280 }, { id: "I1", date: "2026-12-01", cust_id: "C1", status: "Unpaid", total: 50000 }];
  await sendWaiting(backend, ws); let c = readBook(ws).customers[0]; assert.deepEqual([c.currency, c.pays], ["USD", "PKR"]);
  saved.snapshot.db.invoices[0].status = "Partial"; saved.snapshot.db.invoices[1].status = "Paid"; await sendWaiting(backend, ws); c = readBook(ws).customers[0]; assert.equal(c.pays, "USD");
  saved.snapshot.db.customers[0].open_bal = 900; await sendWaiting(backend, ws); assert.equal(readBook(ws).customers[0].pays, "PKR");
});
test("a foreign entry needs a rate, and small amounts count", () => {
  const p = { ...blankEntry("payment"), party: { id: "C1", name: "Ali Traders" }, amount: "0.40", currency: "USD" };
  assert.equal(problemWith("payment", p), "Enter the exchange rate for USD"); assert.equal(problemWith("payment", { ...p, fx_rate: 280 }), ""); assert.equal(problemWith("payment", { ...p, currency: undefined }), "Enter the amount");
});
test("money paid out stays in the books' currency", async () => {
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Steel Co" } }); saved.snapshot.db = exportDb();
  addEntry(ws, "payment", { ...blankEntry("payment"), type: "Made", party: { id: "V1", name: "Steel Co" }, amount: "500", currency: "USD", fx_rate: 280 }, undefined, "PKR"); await sendWaiting(backend, ws);
  assert.deepEqual([online().payments[0].amount, online().payments[0].amount_fc], [500, undefined]);
});
test("an older app on the phone does not erase what a newer one saved", async () => {
  saved.snapshot.later = 1; saved.snapshot.config.fromLater = { a: 1 }; saved.snapshot.db.later_table = [{ id: 1 }];
  inv(); await sendWaiting(backend, ws);
  assert.deepEqual([saved.snapshot.later, saved.snapshot.config.fromLater, online().later_table, online().invoices.length], [1, { a: 1 }, [{ id: 1 }], 1]);
});
test("taxes survive one last save by the version from before taxes", async () => {
  const taxes = [{ id: "v", name: "VAT", rate: 10 }]; saved.snapshot.config.settings = { taxes, salesPricesIncludeTax: true }; inv(); await sendWaiting(backend, ws);
  saved.snapshot.config.settings = { lists: {} };                                // what that version leaves of the settings
  inv(); await sendWaiting(backend, ws);
  assert.deepEqual([online().invoices[0].total, online().invoices[0].tax_total, saved.snapshot.config.settings.taxes[0].name], [100, 9, "VAT"]);
  openWorkspace(ws, copy(saved.snapshot)); setConfig({ settings: { lists: {} } }); inv(); saved.snapshot.db.tax_settings = [{}]; saved.snapshot.config.settings = { lists: {} };
  await sendWaiting(backend, ws); assert.equal(online().invoices[0].taxes, undefined, "a client can still be without taxes");
});
test("a login being renewed is not taken for an empty workspace", async () => {
  inv(); fail.empty = 1; await sendWaiting(backend, ws); assert.equal(readOutbox(ws)[0].state, "saved"); assert.equal(online().customers.length, 1);
  inv(); fail.empty = 9; fail.who = { ...ws, tenant: { ...ws.tenant, open: false } }; await assert.rejects(sendWaiting(backend, ws), /not open for writing/); assert.equal(readOutbox(ws)[0].state, "waiting");
});
test("a new customer typed on the phone is added once, and matched to one a colleague added", async () => {
  inv(1, { name: "New Shop", mobile: "0300" }); inv(1, { name: "new  shop" }); await sendWaiting(backend, ws);
  assert.equal(online().customers.filter(c => /new/i.test(c.name)).length, 1); assert.equal(new Set(online().invoices.map(i => i.cust_id)).size, 1);
});
test("quotations are numbered and leave stock alone; expenses are recorded", async () => {
  addEntry(ws, "quote", { ...blankEntry("quote"), party: { id: "C1", name: "Ali Traders" }, items: [{ product_id: "", name: "Fitting work", qty: "2", rate: "500" }] });
  addEntry(ws, "expense", { ...blankEntry("expense"), category: "Rent", amount: "900" }); await sendWaiting(backend, ws);
  assert.deepEqual([online().quotes[0].total, online().quotes[0].status, stock(), online().expenses[0].amount], [1000, "Draft", 100, 900]); assert.match(online().quotes[0].id, /^QT-/);
});
test("forms say what is missing", () => {
  assert.equal(problemWith("invoice", blankEntry("invoice")), "Choose the customer"); assert.equal(problemWith("expense", { ...blankEntry("expense"), category: "Rent" }), "Enter the amount");
  assert.equal(problemWith("stock", { ...blankEntry("stock"), product_id: "P", qty: "-3" }), "Enter the quantity");
});
test("the phone only keeps the lists a role may use", () => {
  const b = makeBook({ ...ws, role: "storekeeper" }); assert.deepEqual([b.customers.length, b.vendors.length, b.products.length], [0, 0, 1]);
});

// ── A computer that has the workspace open while a phone saves ──
// One page holds one workspace in memory, so the phone's work is prepared first and lands while the computer is open.
async function phoneSaves(add) { const before = saved; add(); await sendWaiting(backend, ws); const after = saved; saved = before; openWorkspace(ws, copy(before.snapshot)); return () => { saved = after; }; }
const computer = async (more = {}) => { const seen = []; const p = startPersistence(backend, "t1", saved.version, s => seen.push(s), { delay: 5, poll: 0, quiet: 20, ...more }); return { p, seen }; };
const settle = () => new Promise(r => setTimeout(r, 200));

test("an open computer takes in a phone entry and keeps working", async () => {
  const land = await phoneSaves(() => inv()); const { p, seen } = await computer({ poll: 20 });
  land(); await settle();
  assert.ok(seen.includes("merged")); assert.ok(!seen.includes("stale")); assert.equal(getDb().invoices.length, 1);
  await sbPost("upsert_customer", { customer: { id: "C2", name: "Second" } }); await settle(); p.stop();
  assert.deepEqual([online().customers.length, online().invoices.length, stock()], [2, 1, 95]); assert.equal(hasUnsaved(), false);
});
test("a computer that was typing when the phone saved keeps both", async () => {
  const land = await phoneSaves(() => inv()); const { p, seen } = await computer();
  land(); await sbPost("upsert_customer", { customer: { id: "C2", name: "Second" } }); await settle(); p.stop();
  assert.ok(!seen.includes("conflict"), seen.join()); assert.deepEqual([online().customers.length, online().invoices.length, stock(), saved.version], [2, 1, 95, 3]);
});
test("a foreign phone entry keeps its currency on a computer that was typing, and an older version does not misread it", async () => {
  const land = await phoneSaves(() => abroadInv()); const { p, seen } = await computer();
  land(); await sbPost("upsert_customer", { customer: { id: "C2", name: "Second" } }); await settle(); p.stop();
  assert.ok(!seen.includes("conflict"), seen.join()); assert.deepEqual([online().customers.length, online().invoices[0].currency, online().invoices[0].total_fc, online().invoices[0].total], [2, "USD", 31.65, 8862]);
  assert.equal(online().quick_entries[0].kind, "invoice-fx");       // unknown to the version before, which then stops and asks
});
test("the same number on both keeps both invoices", async () => {
  const land = await phoneSaves(() => inv()); const { p, seen } = await computer();
  land(); await sbPost("upsert_invoice", { invoice: { id: "INV-1000", total: 9, cust_id: "C1", status: "Unpaid" } }); await settle(); p.stop();
  assert.ok(!seen.includes("conflict")); assert.deepEqual(online().invoices.map(i => [i.id, i.total]).sort(), [["INV-1000", 100], ["INV-1001", 9]]);
});
test("a foreign phone quotation and one made on a computer with the same number are both kept in their own currency", async () => {
  const land = await phoneSaves(() => abroadInv({}, "quote")); const { p, seen } = await computer();
  land(); await sbPost("upsert", { table: "quotes", prefix: "QT", label: "Quotation", row: { date: "2026-12-23", cust_id: "C1", cust_name: "Ali Traders", total: 500, status: "Draft", items: [] } }); await settle(); p.stop();
  assert.ok(!seen.includes("conflict"), seen.join()); assert.equal(new Set(online().quotes.map(q => q.id)).size, 2);
  assert.deepEqual(online().quotes.map(q => [q.currency, q.total_fc, q.total]).sort((x, y) => x[2] - y[2]), [[undefined, undefined, 500], ["USD", 31.65, 8862]]);
  assert.deepEqual(online().fx_rates.map(r => [r.code, r.rate]), [["USD", 280]]);
});
test("a dropped connection while catching up is retried, not reported as a conflict", async () => {
  const land = await phoneSaves(() => inv()); const { p, seen } = await computer(); land(); fail.load = true;
  await sbPost("upsert_customer", { customer: { id: "C2", name: "Second" } }); await settle();
  assert.equal(seen.at(-1), "error"); fail.load = false; await p.save(); p.stop(); assert.equal(online().customers.length, 2);
});
test("a phone entry in the old currency never lands in books that are just changing currency", async () => {
  const land = await phoneSaves(() => addEntry(ws, "expense", { ...blankEntry("expense"), category: "Misc", amount: "500" }, undefined, "PKR")); const { p, seen } = await computer();
  land(); setConfig({ currency: "USD" }); await settle(); p.stop();
  assert.ok(!seen.includes("conflict"), seen.join()); assert.deepEqual([saved.snapshot.config.currency, online().expenses.length], ["PKR", 1]);
});

test("an entry from before the sample data was cleared never lands on a new record that got the same number", async () => {
  const e = addEntry(ws, "stock", { ...blankEntry("stock"), product_id: "P-001", name: "Bolt", direction: "out", qty: "5" });
  await colleague(d => { d._cleared_at = new Date(Date.parse(e.at) + 1000).toISOString(); d.products[0].name = "Steel bar"; })();
  await sendWaiting(backend, ws);
  assert.equal(stock(), 100); assert.match(readOutbox(ws)[0].error, /Bolt is no longer in your product list/);
});
