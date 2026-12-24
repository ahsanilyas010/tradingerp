import { test } from "node:test";
import assert from "node:assert/strict";
import { setConfig } from "./config.js";
import { cleanSettings, listOf, options, startWith, listsOf, ageBand, ageBands, nextInvoiceId, fiscalYear, periods, within, LISTS } from "./settings.js";
import { PROFILES } from "../data/profiles.js";
import { buildBlank, buildSeed } from "../data/seed.js";
import { removeAllRecords, sampleRecords } from "./workspace.js";

const use = (settings, vertical = "manufacturing") => { setConfig({ vertical }); setConfig({ settings: cleanSettings(settings, vertical) }); };

test("a workspace that never changed its settings gets the edition's own lists", () => {
  for (const key of Object.keys(PROFILES)) { use(undefined, key); for (const name of listsOf(key)) assert.ok(listOf(name).length, `${key} ${name}`); assert.deepEqual(listOf("expenseCats"), PROFILES[key].expenseCats); }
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

// ── Starting for real after trying the sample data ──
const workspace = edition => ({ tenant: { id: "t1", name: "Real Co", edition }, user: { name: "Owner", email: "owner@example.com" }, role: "owner" });
const store = (snapshot, version = 4) => ({ saved: null, loadSnapshot: async () => ({ snapshot: structuredClone(snapshot), version }), async saveSnapshot(id, snap, expected) { this.saved = { id, snap, expected }; return expected + 1; } });

test("sample records are recognised in every edition, whatever day the workspace was opened", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-08-03T05:00:00Z") });
  const opened = Object.fromEntries(Object.keys(PROFILES).map(k => [k, buildSeed(PROFILES[k])]));
  t.mock.timers.setTime(new Date("2026-12-24T05:00:00Z").getTime());
  for (const [k, db] of Object.entries(opened)) assert.deepEqual(sampleRecords(db, k), { found: true, own: 0 }, k);
});
test("a client's own records are not taken for samples, even with the same numbers", () => {
  const own = { ...buildBlank(PROFILES.manufacturing), customers: [{ id: "C-001", name: "My first customer" }], products: [{ id: "P-001", name: "My product" }] };
  assert.equal(sampleRecords(own, "manufacturing").found, false);
  const mixed = buildSeed(PROFILES.manufacturing); mixed.customers.push({ id: "CUST-1", name: "My first customer" });
  assert.deepEqual(sampleRecords(mixed, "manufacturing"), { found: true, own: 1 });
});
test("removing the samples empties every list and keeps the company, settings and changed options", async () => {
  for (const edition of Object.keys(PROFILES)) {
    const db = { ...buildSeed(PROFILES[edition]), _profile: edition, tax_settings: [{ taxes: [{ id: "a", name: "VAT", rate: 5 }] }], from_a_newer_version: [{ id: 1 }] };
    db.app_settings = db.app_settings.map(x => (x.key === "incentive_per_order" ? { ...x, value: "77" } : x));
    const was = { v: 1, db, company: { name: "Real Co", phone: "123" }, config: { currency: "USD", taxRate: 5, settings: { invoicePrefix: "RC" } }, saves: ["x.1"] }, backend = store(was);
    await removeAllRecords(backend, workspace(edition));
    const { id, snap, expected } = backend.saved;
    assert.equal(id, "t1"); assert.equal(expected, 4);
    assert.deepEqual([snap.company, snap.config, snap.saves, snap.db.tax_settings, snap.db._profile], [was.company, was.config, was.saves, db.tax_settings, edition]);
    const left = Object.keys(snap.db).filter(k => Array.isArray(snap.db[k]) && snap.db[k].length && !["app_settings", "tax_settings", "users"].includes(k));
    assert.deepEqual(left, [], edition); assert.deepEqual(snap.db.users.map(u => u.email), ["owner@example.com"]);
    const option = k => snap.db.app_settings.filter(x => x.key === k).map(x => x.value);
    assert.deepEqual(option("incentive_per_order"), ["77"]); assert.deepEqual(option("email_notification_recipients"), ['["owner@example.com"]']);
    assert.equal(sampleRecords(snap.db, edition).found, false);
  }
});
test("when a colleague saved at the same moment, removing the samples is refused", async () => {
  const backend = store({ v: 1, db: buildSeed(PROFILES.retail) });
  backend.saveSnapshot = async () => { throw Object.assign(new Error("A colleague saved changes to this workspace."), { conflict: true }); };
  await assert.rejects(removeAllRecords(backend, workspace("retail")), e => e.conflict);
});
