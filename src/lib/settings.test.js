import { test } from "node:test";
import assert from "node:assert/strict";
import { setConfig } from "./config.js";
import { cleanSettings, listOf, options, startWith, listsOf, ageBand, ageBands, nextInvoiceId, fiscalYear, periods, within, LISTS } from "./settings.js";
import { PROFILES } from "../data/profiles.js";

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
