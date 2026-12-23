import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { setConfig } from "./config.js";
import { bookPayment, vendorLedger, byCurrency, sumBase, historyOf, rateOn, quoteFreight, costConsignment, convert } from "./exportCalc.js";

afterEach(() => setConfig({ currency: "PKR" }));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const VENDORS = [{ id: "V" }];

test("an invoice paid in parts nets to zero in the books, in any pair of currencies", () => {
  setConfig({ currency: "AED" });
  const inv = { currency: "EUR", total_fc: 1000.01, fx_rate: 4.0123, total: 4012.34 };
  const first = bookPayment(inv, 333.33), second = bookPayment(inv, 666.68, 333.33, first);
  near(first + second, 4012.34);
});

test("what is owed is kept per currency", () => {
  const purchases = [{ id: "1", vendor_id: "V", currency: "EUR", total_fc: 100, fx_rate: 300, total: 30000 }, { id: "2", vendor_id: "V", currency: "USD", total_fc: 50, fx_rate: 280, total: 14000 }, { id: "3", vendor_id: "V", total: 900 }];
  const payments = [{ id: "P", type: "Made", party_id: "V", ref_id: "1", currency: "EUR", amount_fc: 40, fx_rate: 310, amount: 12000 }];
  const [l] = vendorLedger({ vendors: VENDORS, purchases, payments });
  assert.deepEqual(Object.fromEntries(l.payable.map(x => [x.currency, x.fc])), { EUR: 60, USD: 50, PKR: 900 });
  near(l.fxDiff, -400);                                                      // 40 euro cost 10 more each than booked
  near(sumBase(l.payable, c => ({ EUR: 320, USD: 281, PKR: 1 })[c]), 60 * 320 + 50 * 281 + 900);
});

test("a payment in another currency takes off what it was booked at", () => {
  const purchases = [{ id: "1", vendor_id: "V", currency: "EUR", total_fc: 100, fx_rate: 300, total: 30000 }];
  const payments = [{ id: "P", type: "Made", party_id: "V", ref_id: "1", currency: "USD", amount_fc: 50, fx_rate: 280, amount: 15000 }];
  const [l] = vendorLedger({ vendors: VENDORS, purchases, payments });
  near(l.invoices[0].balanceFc, 50); near(l.fxDiff, 1000);
});

test("records from before currencies were a choice still count as rupiah", () => {
  const purchases = [{ id: "1", vendor_id: "V", total_fc: 1e6, fx_rate: 0.0168, total: 16800 }];
  assert.deepEqual(vendorLedger({ vendors: VENDORS, purchases, payments: [] })[0].payable, [{ currency: "IDR", fc: 1e6 }]);
  const history = [{ date: "2026-01-02", rate: 0.017 }, { date: "2026-01-01", rate: 0.016 }, { code: "USD", date: "2026-01-01", rate: 280 }];
  assert.deepEqual(historyOf(history, "IDR").map(h => h.rate), [0.016, 0.017]); assert.equal(rateOn(historyOf(history, "USD"), "2026-05-01"), 280);
});

const CARGO = [{ id: "A" }, { id: "B" }], row = (carrier_id, rate, currency) => ({ carrier_id, mode: "Air", city: "Lyon", goods: "General", min_kg: 0, max_kg: null, rate, currency });
test("freight quotes in different currencies are compared in the books' currency", () => {
  const rateOf = c => ({ EUR: 300, USD: 280, PKR: 1 })[c] || 0, load = { mode: "Air", city: "Lyon", goods: "Tea", kg: 10 };
  assert.deepEqual(quoteFreight([row("A", 5, "EUR"), row("B", 5.2, "USD")], CARGO, load, rateOf).map(x => x.carrier.id), ["B", "A"]);
  assert.deepEqual(quoteFreight([row("A", 5, "EUR"), row("B", 1, "GBP")], CARGO, load, rateOf).map(x => x.carrier.id), ["A"]);
});

test("a consignment keeps its booking rates when today's rates move", () => {
  const c = { mode: "Air", arrival_city: "Lyon", currency: "EUR", fx_rate: 300, fx_rates: { USD: 280 }, lines: [{ product_id: "T", goods: "Tea", qty: 10, unit_weight_kg: 1, per_carton: 1, unit_price_fc: 20, carrier_id: "A", deliver_to: "Lyon" }], charges: [{ label: "Papers", amount: 10, currency: "USD" }] };
  const today = c => ({ EUR: 400, USD: 350, PKR: 1 })[c] || 0, rates = { freightRates: [row("A", 3, "USD")], localRates: [], rateOf: today };
  near(costConsignment(c, rates).totals.landedBase, 200 * 300 + 30 * 280 + 10 * 280);
  near(costConsignment(c, { ...rates, atToday: true }).totals.landedBase, 200 * 400 + 30 * 350 + 10 * 350);
  assert.deepEqual(costConsignment({ ...c, charges: [{ label: "x", amount: 1, currency: "GBP" }] }, rates).missing, ["GBP"]);
  near(convert(100, "EUR", "USD", today), 40000 / 350);
});
