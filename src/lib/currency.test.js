import test from "node:test";
import assert from "node:assert/strict";
import { CURRENCIES, decimals, formatMoney, roundMoney, rateText, inverseText, currencyUse } from "./currency.js";
import { setConfig } from "./config.js";
import { cleanSettings, tradeCurrencies } from "./settings.js";
import { buildBlank } from "../data/seed.js";
import { PROFILES } from "../data/profiles.js";

test("every currency can be picked, with its own decimals", () => {
  for (const c of ["PKR", "IDR", "USD", "NGN", "BRL", "KWD", "JPY"]) assert.ok(CURRENCIES.includes(c), c);
  assert.equal(decimals("JPY"), 0); assert.equal(decimals("KWD"), 3);
  assert.equal(roundMoney(10.12345, "KWD"), 10.123); assert.equal(roundMoney(10.5, "JPY"), 11);
  assert.equal(formatMoney(-1234.5, "USD", "en-PK"), "USD -1,234.50");
});

test("a weak currency is quoted per 1,000 and a strong one per 1", () => {
  assert.equal(rateText(0.0168, "IDR", "PKR"), "IDR 1,000 = PKR 16.80");
  assert.equal(rateText(278.5, "USD", "PKR"), "USD 1 = PKR 278.50");
  assert.match(inverseText(278.5, "USD", "PKR"), /^PKR/);
});

test("the books' currency is fixed once anything is recorded, and prices only warn", () => {
  assert.deepEqual(currencyUse({}), { locked: false, documents: [], prices: [] });
  assert.equal(currencyUse({ invoices: [{ id: 1 }] }).locked, true);
  assert.equal(currencyUse({ bank_accounts: [{ opening_balance: 0 }] }).locked, false);
  assert.equal(currencyUse({ bank_accounts: [{ opening_balance: 500 }] }).locked, true);
  const prices = currencyUse({ products: [{ trade_price: 90 }] }); assert.equal(prices.locked, false); assert.equal(prices.prices[0].count, 1);
});

test("a new workspace in any edition can still choose its currency, and starts without made-up rates", () => {
  for (const key of Object.keys(PROFILES)) {
    const db = buildBlank(PROFILES[key], { name: "A", email: "a@example.com" });
    assert.equal(currencyUse(db).locked, false, key); assert.equal((db.fx_rates || []).length, 0, key); assert.equal((db.fx_history || []).length, 0, key);
  }
});

test("a client's own currencies and countries are kept, and nonsense is dropped", () => {
  const settings = cleanSettings({ lists: { buyingCurrencies: ["EUR", "TRY", "NOPE", "PKR"] }, sourceCountry: "Türkiye", homeCountry: "Pakistan" }, "exporter");
  assert.deepEqual(settings.lists.buyingCurrencies, ["EUR", "TRY", "PKR"]); assert.equal(settings.sourceCountry, "Türkiye"); assert.equal(settings.homeCountry, undefined);
  setConfig({ settings, vertical: "exporter", currency: "PKR" });
  assert.deepEqual(tradeCurrencies(), ["EUR", "TRY"]);
  setConfig({ settings: { lists: {} }, vertical: null });
});
