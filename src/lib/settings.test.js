import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIG, setConfig } from "./config.js";
import { cleanSettings, listOf, options, startWith, listsOf, ageBand, ageBands, nextInvoiceId, fiscalYear, periods, within, LISTS, START, importCharges, taxNumberLabel, country, fiscalMonth, smallMoney } from "./settings.js";
import { PROFILES, BEFORE } from "../data/profiles.js";
import { buildSeed } from "../data/seed.js";
import { readFileSync } from "node:fs";
import { openWorkspace } from "./workspace.js";
import { clearSamples, loadEarlierSamples, planClear, withoutSamples } from "./samples.js";
import { exportDb, loadDb, sbPost } from "../data/mockApi.js";
import { makeSnapshot } from "./persist.js";
import { TEXTS, HOME } from "./siteText.js";

const use = (settings, vertical = "manufacturing") => { setConfig({ vertical }); setConfig({ settings: cleanSettings(settings, vertical) }); };

test("a workspace that never changed its settings gets the edition's own lists", () => {
  for (const key of Object.keys(PROFILES)) { use(undefined, key); for (const name of listsOf(key)) assert.ok(listOf(name).length, `${key} ${name}`); assert.deepEqual(listOf("expenseCats"), BEFORE[key].expenseCats || PROFILES[key].expenseCats); }
  use({}, "manufacturing"); assert.ok(!listsOf("manufacturing").includes("goodsTypes")); assert.ok(listsOf("exporter").includes("goodsTypes"));
});
test("a changed list is tidied, and one put back to the original is not stored", () => {
  use({ lists: { units: [" ton ", "", "Ton", "bag"] } });
  assert.deepEqual(listOf("units"), ["Ton", "bag"]);
  assert.deepEqual(cleanSettings({ lists: { units: LISTS.units.items() } }, "manufacturing").lists, {});
  assert.deepEqual(cleanSettings({ lists: { units: ["", " "] } }, "manufacturing").lists, {});
});
test("cash stays a payment method, because the till and the cash account need it", () => {
  use({ lists: { payMethods: ["Raast"] } }); assert.deepEqual(listOf("payMethods"), ["Cash", "Raast"]);
});
test("a record keeps wording that was taken off the list, and new forms do not start with it", () => {
  use({ lists: { banks: ["Faysal"] } });
  assert.deepEqual(options("banks", "HBL"), ["Faysal", "HBL"]); assert.equal(startWith("banks", "HBL"), "Faysal"); assert.equal(startWith("banks", "Faysal"), "Faysal");
});
test("junk in a saved workspace is ignored", () => {
  for (const s of [null, "x", { lists: 5, overdue: [30, 15, 45], fiscalMonth: 13 }, { lists: { units: "kg", other: ["a"] }, overdue: ["1", 2, 3] }]) assert.deepEqual(cleanSettings(s, "manufacturing"), { lists: {} });
});
test("overdue limits decide the age bands", () => {
  use({}); assert.deepEqual([0, 15, 16, 31, 46].map(ageBand), [0, 0, 1, 2, 3]);
  use({ overdue: [30, 60, 90] }); assert.deepEqual([30, 31, 61, 91].map(ageBand), [0, 1, 2, 3]); assert.deepEqual(ageBands().map(b => b.days), ["0–30", "31–60", "61–90", "90+"]);
});
test("invoice numbers go on after the prefix changes", () => {
  use({}); assert.equal(nextInvoiceId([]), "INV-1000"); assert.equal(nextInvoiceId([{ id: "INV-1041" }, { id: "INV-1002" }]), "INV-1042");
  use({ invoicePrefix: "abc/2026 " }); assert.equal(nextInvoiceId([{ id: "INV-1041" }]), "ABC-2026-1042"); assert.equal(nextInvoiceId([{ id: "INV-1041" }, { id: "ABC-2026-1042" }], 2), "ABC-2026-1045");
});
test("the financial year follows its first month", () => {
  assert.deepEqual(fiscalYear("2026-12-23", 0, 7), { from: "2026-07-01", to: "2027-06-30", label: "2026-27" });
  assert.deepEqual(fiscalYear("2026-06-30", 0, 7), { from: "2025-07-01", to: "2026-06-30", label: "2025-26" });
  assert.deepEqual(fiscalYear("2026-12-23", 1, 1), { from: "2025-01-01", to: "2025-12-31", label: "2025" });
  assert.equal(fiscalYear("2027-05-01", 0, 3).to, "2028-02-29");
});
test("periods cover whole months, also in January", () => {
  use({}); const p = Object.fromEntries(periods("2027-01-15").map(x => [x.key, x]));
  assert.equal(p["last-month"].from, "2026-12-01"); assert.equal(p["last-month"].to, "2026-12-31"); assert.equal(p.year.label, "Financial year 2026-27");
  assert.ok(within(p["last-month"])({ date: "2026-12-31T20:00" })); assert.ok(!within(p["last-month"])({ date: "2027-01-01" })); assert.ok(within(p.all)({ date: "" }));
});

const workspace = (edition, seed_mode = "blank") => ({ user: { id: "u", name: "Owner", email: "o@example.com" }, role: "owner", tenant: { id: "t", name: "Co", edition, seed_mode, plan: "trial", status: "active" } });
const LOCAL = /pakistan|\bPKR\b|rupees|jazzcash|easypaisa|karachi|lahore|islamabad|rawalpindi|\bNTN\b|\bSTRN\b|\bHBL\b|meezan|godown|\+92/i;
const values = x => JSON.stringify(x).replace(/"\w+":/g, "");      // without the names of the fields
test("a new workspace starts in dollars, with nothing in its settings that belongs to one country's past clients", () => {
  for (const edition of Object.keys(PROFILES)) for (const start of ["blank", "sample"]) {
    openWorkspace(workspace(edition, start), null);
    assert.deepEqual([CONFIG.currency, CONFIG.taxRate, fiscalMonth(), taxNumberLabel("taxNumberLabel")], ["USD", 0, 1, "Tax ID"], edition);
    assert.ok(!LOCAL.test(values([listsOf(edition).map(listOf), importCharges(), country("homeCountry"), makeSnapshot()])), edition);
    assert.equal(CONFIG.company.address, "");
    const again = makeSnapshot(); setConfig({ currency: "PKR", settings: { lists: {} } }); openWorkspace(workspace(edition, start), JSON.parse(JSON.stringify(again)));
    assert.deepEqual(makeSnapshot().config, again.config, "the same after it was saved and opened again");
  }
  openWorkspace(workspace("retail"), null); assert.equal(smallMoney(500), 5); setConfig({ currency: "PKR" }); assert.equal(smallMoney(500), 500);
});
test("a new workspace in Pakistan that starts empty has rupees and local settings, in every edition, and keeps them", () => {
  const inCountry = (edition, seed, country) => { const ws = workspace(edition, seed); return { ...ws, user: { ...ws.user, country } }; };
  const now = () => [CONFIG.currency, CONFIG.taxRate, fiscalMonth(), taxNumberLabel("taxNumberLabel")];
  for (const edition of Object.keys(PROFILES)) {
    openWorkspace(inCountry(edition, "blank", "Pakistan"), null); assert.deepEqual(now(), ["PKR", 18, 7, "NTN"], edition);
    assert.ok(listOf("payMethods").includes("JazzCash")); assert.equal(CONFIG.company.address, "");
    const saved = JSON.parse(JSON.stringify(makeSnapshot())); openWorkspace(workspace(edition), saved); assert.deepEqual(makeSnapshot().config, saved.config, "the same for a colleague who opens it later");
    for (const [seed, country] of [["sample", "Pakistan"], ["blank", "Germany"], ["blank", ""], ["blank", undefined]]) { openWorkspace(inCountry(edition, seed, country), null); assert.deepEqual(now(), ["USD", 0, 1, "Tax ID"], `${edition} ${seed} ${country}`); }
  }
  const dollars = { v: 1, db: {}, config: { currency: "USD", taxRate: 0, settings: START.settings } };
  openWorkspace(inCountry("distribution", "blank", "Pakistan"), dollars); assert.deepEqual(now(), ["USD", 0, 1, "Tax ID"], "one that was saved in dollars stays in dollars");
});
test("an older workspace keeps everything it started with", () => {
  for (const config of [undefined, {}, { currency: "PKR", taxRate: 18, settings: { lists: {} } }]) {
    openWorkspace(workspace("importer"), { v: 1, db: {}, company: { name: "Old Co", ...BEFORE.importer.company, phone: "0300 1112223" }, config });
    assert.deepEqual([CONFIG.currency, CONFIG.taxRate, fiscalMonth(), taxNumberLabel("taxNumberLabel"), taxNumberLabel("salesTaxNumberLabel"), country("homeCountry")], ["PKR", 18, 7, "NTN", "STRN", "Pakistan"]);
    assert.deepEqual(importCharges().map(c => c.rate), [20, 18, 5.5]); assert.deepEqual(listOf("payMethods"), ["Cash", "Bank Transfer", "EasyPaisa", "JazzCash", "Cheque"]); assert.equal(listOf("banks")[0], "HBL"); assert.deepEqual(listOf("arrivalPorts"), ["Karachi (KICT)"]);
    assert.deepEqual([CONFIG.company.address, CONFIG.company.phone], ["", "0300 1112223"], "the old sample address is not theirs, their own phone is"); assert.equal(smallMoney(1000), 1000);
  }
  openWorkspace(workspace("wholesale"), { db: {}, config: { currency: "PKR" } }); assert.ok(listOf("payTerms").includes("Udhaar 45")); assert.ok(listOf("expenseCats").includes("Godown Rent"));
});
test("local payment methods and rupees can still be chosen in a new workspace", () => {
  setConfig({ vertical: "distribution", currency: "PKR", settings: cleanSettings({ ...START.settings, lists: { payMethods: ["Cash", "JazzCash", "EasyPaisa"] }, taxNumberLabel: "NTN" }, "distribution") });
  assert.deepEqual(listOf("payMethods"), ["Cash", "JazzCash", "EasyPaisa"]); assert.equal(taxNumberLabel("taxNumberLabel"), "NTN");
});
test("the public pages and the demos name no country's currency, taxes or places as the default", () => {
  assert.doesNotMatch(JSON.stringify({ ...TEXTS, ...HOME }), LOCAL); assert.match(TEXTS.terms, /Assorted Business LLC/); assert.doesNotMatch(TEXTS.terms, /Assorted Group/);
  for (const p of Object.values(PROFILES)) { const text = values([p, buildSeed(p)]); assert.ok(!LOCAL.test(text), `${p.key}: ${LOCAL.exec(text)}`); }
});

// ── Clearing the sample data ──
const OWNER = { name: "Owner", email: "o@example.com" }, copy = x => JSON.parse(JSON.stringify(x));
const KEPT_LISTS = ["app_settings", "users", "tax_settings", "_samples"], filled = db => Object.keys(db).filter(k => Array.isArray(db[k]) && db[k].length && !KEPT_LISTS.includes(k));
const store = (snapshot, more) => ({ saved: null, getWorkspace: async () => ({ role: "owner", tenant: { id: "t" } }), loadSnapshot: async () => ({ snapshot: copy(snapshot), version: 4 }), async saveSnapshot(id, snap, expected) { this.saved = copy({ id, snap, expected }); return expected + 1; }, ...more });

test("clearing empties a workspace that holds only samples, in every edition and whatever day it was opened", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-26T05:00:00Z") });
  const opened = Object.fromEntries(Object.keys(PROFILES).map(k => [k, copy(buildSeed(PROFILES[k]))]));
  t.mock.timers.setTime(Date.parse("2027-08-03T21:00:00Z"));
  for (const [edition, db] of Object.entries(opened)) {
    const was = copy(db), out = withoutSamples(db, edition, OWNER);
    assert.equal(planClear(db, edition).own, 0, edition); assert.deepEqual(filled(out), [], edition); assert.deepEqual(db, was, "the workspace itself is not changed");
    assert.deepEqual([out.users.map(u => u.email), out.app_settings.length, out._samples], [["o@example.com"], db.app_settings.length, []]);
    assert.doesNotMatch(JSON.stringify(out), /tradedesk\.demo/); assert.equal(planClear(out, edition).removed, 0);
  }
});
test("clearing knows the samples from before 25 December 2026", async () => {
  const db = JSON.parse(readFileSync(new URL("../../tests/earlier-samples.json", import.meta.url)));
  await loadEarlierSamples({ seed_mode: "sample", created_at: "2026-12-23T21:41:00Z" });
  assert.equal(planClear(db, "manufacturing").own, 0); assert.deepEqual(filled(withoutSamples(db, "manufacturing", OWNER)), []);
});
test("a client's own records stay, with the samples they use, and the rest can be cleared later", async () => {
  openWorkspace(workspace("manufacturing", "sample"), null); const db = exportDb(), item = (p, qty) => ({ product_id: p.id, product_name: p.name, qty, rate: 10, total: qty * 10 });
  const [renamed, used] = db.customers, [, sampleProduct] = db.products, sampleInvoice = db.invoices.find(i => i.status === "Unpaid" && i.cust_id !== used.id), lines = db.invoice_items.filter(i => i.invoice_id === sampleInvoice.id).length;
  await sbPost("upsert_customer", { customer: { id: renamed.id, name: "My first customer" } });
  await sbPost("upsert_customer", { customer: { id: "C-900", name: "My second customer" } });
  await sbPost("insert_product", { product: { id: "P-900", name: "My product", trade_price: 10 } });
  await sbPost("upsert_invoice", { invoice: { id: "INV-9000", date: "2026-12-25", cust_id: "C-900", cust_name: "My second customer", total: 20, status: "Unpaid", created_by: OWNER.email, items: [item({ id: "P-900", name: "My product" }, 2)] } });
  await sbPost("upsert_invoice", { invoice: { id: "INV-9001", date: "2026-12-25", cust_id: used.id, cust_name: used.name, total: 30, status: "Unpaid", created_by: OWNER.email, items: [item(sampleProduct, 3)] } });
  await sbPost("upsert_payment", { payment: { id: "PAY-9000", date: "2026-12-25", type: "Received", party_id: "C-900", ref_id: "INV-9000", amount: 5, method: "Cash", account_id: "BA-3" } });
  await sbPost("upsert_payment", { payment: { id: "PAY-9001", date: "2026-12-25", type: "Received", party_id: sampleInvoice.cust_id, ref_id: sampleInvoice.id, amount: 1, method: "Cash" } });
  await sbPost("upsert_expense", { expense: { id: "EXP-900", date: "2026-12-25", category: "Rent", amount: 7 } });
  const out = withoutSamples(exportDb(), "manufacturing", OWNER), ids = t => out[t].map(r => r.id).sort();
  assert.deepEqual(ids("customers"), [renamed.id, used.id, sampleInvoice.cust_id, "C-900"].sort()); assert.equal(out.customers.find(c => c.id === renamed.id).name, "My first customer");
  assert.deepEqual(ids("invoices"), ["INV-9000", "INV-9001", sampleInvoice.id].sort()); assert.deepEqual(ids("payments"), ["PAY-9000", "PAY-9001"]); assert.deepEqual(ids("expenses"), ["EXP-900"]);
  assert.equal(out.invoice_items.length, 2 + lines); assert.ok(out.invoice_items.every(i => out.products.some(p => p.id === i.product_id))); assert.ok(ids("products").includes("P-900") && ids("products").includes(sampleProduct.id));
  assert.deepEqual([out.bank_accounts, out.boms, out.vendors, out.vendors_purchases, out.production_orders], [[], [], [], [], []]); assert.equal(out.payments.find(p => p.id === "PAY-9000").account_id, "", "the client chooses one of their own accounts");
  assert.deepEqual(["INV-9000", "INV-9001"].map(id => out.invoices.find(i => i.id === id).status), ["Partial", "Unpaid"]);
  assert.equal(planClear(out, "manufacturing").removed, 0, "nothing more to clear while they are used");
  loadDb(out, "manufacturing"); await sbPost("delete_invoice", { id: "INV-9001" });
  assert.deepEqual([...planClear(exportDb(), "manufacturing").gone.keys()], [used.id, sampleProduct.id].filter(id => !out.invoice_items.some(i => i.invoice_id === sampleInvoice.id && i.product_id === id)));
});
test("after clearing, a client's own records are not taken for samples, even with the same numbers", () => {
  const db = withoutSamples(buildSeed(PROFILES.manufacturing), "manufacturing", OWNER), first = buildSeed(PROFILES.manufacturing);
  Object.assign(db, { customers: [first.customers[0]], payments: [first.payments[0]], orders: [] });
  assert.equal(planClear(db, "manufacturing").removed, 0);
});
test("an invoice of theirs that a sample return had paid is owed again", () => {
  const db = copy(buildSeed(PROFILES.retail)), ret = db.returns.find(r => r.counted);
  db.invoices.push({ id: "INV-9000", date: "2026-12-25", cust_id: ret.cust_id, cust_name: "x", total: 1, status: "Paid", created_by: OWNER.email }); ret.allocations = [{ ref: "INV-9000", amount: 1 }];
  assert.equal(withoutSamples(db, "retail", OWNER).invoices[0].status, "Unpaid");
});
test("clearing saves over the newest version and leaves the company, settings and taxes alone", async () => {
  const was = { v: 1, db: { ...buildSeed(PROFILES.exporter), _profile: "exporter", tax_settings: [{ taxes: [{ id: "a", name: "VAT", rate: 5 }] }], from_a_newer_version: [{ id: 1, product_id: "P-001" }, { id: 2, note: "theirs" }] }, company: { name: "Co", phone: "123" }, config: { currency: "USD", settings: { invoicePrefix: "RC" } }, saves: ["x.1"] };
  const ws = workspace("exporter", "sample"), backend = store(was); await clearSamples(backend, ws);
  const { id, snap, expected } = backend.saved;
  assert.deepEqual([id, expected, snap.company, snap.config, snap.saves, snap.db.tax_settings, snap.db._profile, snap.db.from_a_newer_version], ["t", 4, was.company, was.config, was.saves, was.db.tax_settings, "exporter", [{ id: 2, note: "theirs" }]]);
  for (const refused of [{ getWorkspace: async () => ({ role: "admin", tenant: { id: "t" } }) }, { saveSnapshot: async () => { throw Object.assign(new Error("A colleague saved"), { conflict: true }); } }]) { const b = store(was, refused); await assert.rejects(clearSamples(b, ws)); assert.equal(b.saved, null); }
});
test("a sample the client wrote their own figures in stays, also with an ordinary name", async () => {
  openWorkspace(workspace("manufacturing", "sample"), null); const db = exportDb(), inv = db.invoices.find(i => i.status === "Unpaid"), bom = db.boms[0], gone = db.invoices.find(i => i.status === "Paid");
  await sbPost("upsert", { table: "bank_accounts", row: { ...db.bank_accounts.find(a => a.id === "BA-3"), opening_balance: 4321 } });
  await sbPost("upsert_invoice", { invoice: { id: inv.id, cust_name: "Real Client", total: 231 } });
  await sbPost("upsert", { table: "boms", row: { ...bom, labour_cost: 99 } });
  await sbPost("upsert_invoice", { invoice: { id: gone.id, status: "VOIDED", total: 0 } });
  await sbPost("upsert_setting", { key: "email_notification_recipients", value: JSON.stringify(["admin@tradedesk.demo", "accounts@example.com"]) });
  const out = withoutSamples(exportDb(), "manufacturing", OWNER);
  assert.deepEqual([out.bank_accounts.map(a => a.opening_balance), out.invoices.map(i => i.id), out.boms.map(b => b.id)], [[4321], [inv.id], [bom.id]]);
  assert.ok(bom.components.every(c => out.products.some(p => p.id === c.product_id)), "with the materials it needs");
  assert.equal(out.app_settings.find(x => x.key === "email_notification_recipients").value, '["accounts@example.com"]');
});
test("a payment made from a sample cheque keeps that cheque, so its number is not used again", async () => {
  openWorkspace(workspace("retail", "sample"), null); const q = exportDb().cheques.find(c => c.type === "Received");
  await sbPost("upsert_payment", { payment: { id: `PAY-${q.id}`, date: "2026-12-25", type: "Received", party_id: q.party_id, amount: q.amount, method: "Cheque" } });
  assert.deepEqual(withoutSamples(exportDb(), "retail", OWNER).cheques.map(c => c.id), [q.id]);
});
test("a consignment of their own keeps the rate cards its cost is worked out from", () => {
  const db = copy(buildSeed(PROFILES.exporter)), c = { ...db.consignments[0], id: "CSG-900", doc_no: "AWB mine" }; db.consignments.push(c);
  const out = withoutSamples(db, "exporter", OWNER), used = c.lines.map(l => l.carrier_id), rates = db.freight_rates.filter(r => used.includes(r.carrier_id) && r.mode === c.mode && r.city === c.arrival_city);
  assert.ok(rates.length); assert.deepEqual(out.freight_rates, rates); assert.ok(out.local_rates.length && out.local_rates.every(r => r.from === c.arrival_city));
});
