import { test } from "node:test";
import assert from "node:assert/strict";
import { setConfig } from "./config.js";
import { cleanSettings, settingsOf, settingsTable } from "./settings.js";
import { cleanRates, commissionOf, ratesNow, withRates } from "./commission.js";

const use = settings => { setConfig({ vertical: "distribution" }); setConfig({ settings: cleanSettings(settings, "distribution") }); };
const order = (created_at, total_value) => ({ created_at, total_value });

test("new commission amounts count for orders from then on, and earlier orders keep what they earned", () => {
  use({}); const old = [commissionOf(order("2026-01-05T10:00:00Z", 500), true), commissionOf(order("2026-01-05T10:00:00Z", 10000)), commissionOf(order("2026-01-05T10:00:00Z", 9999))];
  assert.deepEqual(old, [{ tier: "first", amount: 1000 }, { tier: "large", amount: 500 }, { tier: "small", amount: 250 }]);
  use({ riderRates: withRates({ first: 0, large: 80, small: 40, from: 2000 }, "2026-02-01T00:00:00Z") });
  assert.deepEqual(commissionOf(order("2026-01-05T10:00:00Z", 9999)), old[2]);
  assert.deepEqual([commissionOf(order("2026-02-01T00:00:00Z", 2000)), commissionOf(order("2026-03-01T00:00:00Z", 1), true)], [{ tier: "large", amount: 80 }, { tier: "first", amount: 0 }]);
  const before = withRates(ratesNow()); assert.equal(before.length, 1, "saving without a change adds nothing");
});
test("amounts that make no sense are refused, and the settings survive saving and loading", () => {
  for (const bad of ["", null, -1, "x"]) assert.equal(cleanRates({ first: 1, large: 1, small: bad, from: 1 }), null);
  assert.equal(cleanSettings({ riderRates: [{ first: 1 }, "x"] }, "distribution").riderRates, undefined);
  const s = cleanSettings({ riderRates: withRates({ first: 5, large: 4, small: 3, from: 2 }, "2026-02-01T00:00:00Z") }, "distribution");
  assert.deepEqual(settingsOf({ config: {}, db: { tax_settings: settingsTable(s) } }, "distribution").riderRates, s.riderRates);
  assert.equal(cleanSettings(s, "retail").riderRates, undefined);
});
