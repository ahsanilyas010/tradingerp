import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFIG, setConfig } from "./config.js";
import { cleanSettings, listOf, options, startWith, listsOf, ageBand, ageBands, nextInvoiceId, fiscalYear, periods, within, LISTS, START, importCharges, taxNumberLabel, country, fiscalMonth, smallMoney } from "./settings.js";
import { PROFILES, BEFORE } from "../data/profiles.js";
import { buildSeed } from "../data/seed.js";
import { openWorkspace } from "./workspace.js";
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
