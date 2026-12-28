// What is paid and what is still owed. Run with: npm run test:rules
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getDb, loadDb, sbPost } from "./mockApi.js";
import { buildBlank } from "./seed.js";
import { PROFILES } from "./profiles.js";
import { balances } from "./settleRules.js";
import { balanceSheet, buildJournal, trialBalance } from "./stockRules.js";

const invoice = (id, date, total, extra) => sbPost("upsert_invoice", { invoice: { id, date, cust_id: "C1", cust_name: "Buyer", total, status: "Unpaid", items: [{ product_id: "", product_name: "Work", qty: 1, rate: total, total }], ...extra } });
const pay = (id, amount, extra) => sbPost("upsert_payment", { payment: { id, date: "2026-12-20", type: "Received", party_id: "C1", amount, ...extra } });
const get = async id => (await sbPost("invoices")).find(i => i.id === id);
const owes = async () => {
  const [parties, invoices, payments] = [await sbPost("customers"), await sbPost("invoices"), await sbPost("payments")];
  return balances({ parties: parties.map(c => ({ ...c, openBal: c.open_bal })), documents: invoices.map(i => ({ ...i, custId: i.cust_id })), payments: payments.map(p => ({ ...p, partyId: p.party_id })), type: "Received", docParty: "custId" })[0]?.balance ?? 0;
};

beforeEach(async () => {
  loadDb(buildBlank(PROFILES.manufacturing, { name: "T", email: "t@example.com" }), "manufacturing");
  await sbPost("upsert_customer", { customer: { id: "C1", name: "Buyer", mobile: "0300", open_bal: 0 } });
});

test("a part payment makes the invoice Partial and leaves the rest due; the rest makes it Paid", async () => {
  await invoice("INV-1", "2026-12-01", 1000);
  await pay("P1", 400, { ref_id: "INV-1" });
  let i = await get("INV-1"); assert.deepEqual([i.status, i.paid, i.due], ["Partial", 400, 600]);
  await pay("P2", 600, { ref_id: "INV-1" });
  i = await get("INV-1"); assert.deepEqual([i.status, i.due, await owes()], ["Paid", 0, 0]);
});

test("deleting a payment opens the invoice again", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 1000, { ref_id: "INV-1" });
  await sbPost("delete_payment", { id: "P1" });
  const i = await get("INV-1"); assert.deepEqual([i.status, i.due, await owes()], ["Unpaid", 1000, 1000]);
});

test("a payment on account settles the opening balance first, then the oldest invoice", async () => {
  await sbPost("upsert_customer", { customer: { id: "C1", open_bal: 500 } });
  await invoice("INV-2", "2026-12-05", 1000); await invoice("INV-1", "2026-12-01", 300);
  await pay("P1", 900);
  assert.equal((await get("INV-1")).status, "Paid");
  const i = await get("INV-2"); assert.deepEqual([i.status, i.due, await owes()], ["Partial", 900, 900]);
  await pay("P2", 900);
  assert.deepEqual([(await get("INV-2")).status, await owes()], ["Paid", 0]);
});

test("a customer's opening balance is settled only by that customer's own payments", async () => {
  await sbPost("upsert_customer", { customer: { id: "C1", open_bal: 500 } });
  await sbPost("upsert_customer", { customer: { id: "C2", name: "Other", mobile: "0301", open_bal: 500 } });
  await invoice("INV-1", "2026-12-01", 300);
  await pay("P1", 500, { party_id: "C2" }); await pay("P2", 500);
  const i = await get("INV-1"); assert.deepEqual([i.status, i.due], ["Unpaid", 300]);
});

test("money on account pays only what is left of a supplier's bill, then the next bill", async () => {
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Supplier", open_bal: 0 } });
  for (const [id, date] of [["PO-1", "2026-12-01"], ["PO-2", "2026-12-02"]]) await sbPost("upsert_purchase", { purchase: { id, date, vendor_id: "V1", total: 300, items: [] } });
  for (const [id, amount] of [["P1", 200], ["P2", 250]]) await sbPost("upsert_payment", { payment: { id, date: "2026-12-03", type: "Made", party_id: "V1", amount } });
  assert.deepEqual((await sbPost("purchases")).map(p => [p.id, p.paid]).sort(), [["PO-1", 300], ["PO-2", 150]]);
});

test("changing the total of a part-paid invoice changes what is due", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 400, { ref_id: "INV-1" });
  await sbPost("upsert_invoice", { invoice: { id: "INV-1", total: 400 } });
  assert.equal((await get("INV-1")).status, "Paid");
  await sbPost("upsert_invoice", { invoice: { id: "INV-1", total: 1500 } });
  const i = await get("INV-1"); assert.deepEqual([i.status, i.due], ["Partial", 1100]);
});

test("the payment of a deleted invoice goes to the customer's other invoices, not to a reused number", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await invoice("INV-2", "2026-12-02", 700); await pay("P1", 1000, { ref_id: "INV-2" });
  await sbPost("delete_invoice", { id: "INV-2" });
  assert.equal((await get("INV-1")).status, "Paid");
  await invoice("INV-2", "2026-12-03", 200);
  const i = await get("INV-2"); assert.deepEqual([i.status, i.due], ["Unpaid", 200]);
});

test("an edit keeps what the form does not send", async () => {
  await sbPost("upsert_customer", { customer: { id: "C1", open_bal: 500 } });
  await sbPost("upsert_customer", { customer: { id: "C1", name: "New name", open_bal: undefined, mobile: undefined } });
  const c = (await sbPost("customers"))[0]; assert.deepEqual([c.name, c.open_bal, c.mobile], ["New name", 500, "0300"]);
});

test("a number is not used again while a later one exists", async () => {
  const add = name => sbPost("upsert", { table: "work_centers", prefix: "WC", row: { name } });
  await add("A"); const b = await add("B"), c = await add("C");
  await sbPost("remove", { table: "work_centers", id: b.id });
  assert.notEqual((await add("D")).id, c.id);
  assert.deepEqual((await sbPost("list", { table: "work_centers" })).map(w => w.name).sort(), ["A", "C", "D"]);
});

test("the balance sheet balances with opening balances and part payments", async () => {
  await sbPost("upsert_customer", { customer: { id: "C1", open_bal: 500 } });
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Supplier", open_bal: 200 } });
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 700);
  const j = buildJournal({ invoices: await sbPost("invoices"), purchases: await sbPost("purchases"), payments: await sbPost("payments"), expenses: [], customers: (await sbPost("customers")).map(c => ({ ...c, openBal: c.open_bal })), vendors: (await sbPost("vendors")).map(v => ({ ...v, openBal: v.open_bal })) });
  const bs = balanceSheet({ tb: trialBalance(j), stock: await sbPost("stock_summary") });
  assert.deepEqual([bs.ar, bs.ap, bs.cash], [800, 200, 700]);
  assert.equal(bs.assets, bs.liabilitiesAndEquity);
});

test("the payment of a deleted purchase goes to the supplier's other purchases", async () => {
  await sbPost("upsert_vendor", { vendor: { id: "V1", name: "Supplier", open_bal: 0 } });
  for (const [id, total] of [["PO-1", 300], ["PO-2", 500]]) await sbPost("upsert_purchase", { purchase: { id, date: "2026-12-01", vendor_id: "V1", total, items: [] } });
  await sbPost("upsert_payment", { payment: { id: "P1", date: "2026-12-02", type: "Made", party_id: "V1", ref_id: "PO-2", amount: 300 } });
  await sbPost("delete_purchase", { id: "PO-2" });
  assert.deepEqual((await sbPost("purchases")).map(p => [p.id, p.paid]), [["PO-1", 300]]);
});

const cancel = id => sbPost("upsert_invoice", { invoice: { id, status: "VOIDED", total: 0 } });
const state = async id => { const i = await get(id); return [i.status, i.paid, i.due]; };

test("voiding a paid invoice gives its money to the customer's other invoice, and undoing it puts the money back", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 1000, { ref_id: "INV-1" }); await invoice("INV-2", "2026-12-05", 700);
  await cancel("INV-1");
  assert.deepEqual([await state("INV-2"), await owes()], [["Paid", 700, 0], -300]);
  await invoice("INV-3", "2026-12-06", 500);
  assert.deepEqual([await state("INV-3"), await owes()], [["Partial", 300, 200], 200]);
  await sbPost("upsert_invoice", { invoice: { id: "INV-1", status: "Paid", total: 1000 } });
  assert.deepEqual([await state("INV-1"), await state("INV-2"), await state("INV-3"), await owes()], [["Paid", 1000, 0], ["Unpaid", 0, 700], ["Unpaid", 0, 500], 1200]);
});

test("a void undone after its payment was deleted leaves the invoice open, and one marked paid by hand stays paid", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 1000); await cancel("INV-1"); await sbPost("delete_payment", { id: "P1" });
  await sbPost("upsert_invoice", { invoice: { id: "INV-1", status: "Paid", total: 1000 } });
  assert.deepEqual([(await get("INV-1")).status, await owes()], ["Unpaid", 1000]);
  await invoice("INV-2", "2026-12-02", 50, { status: "Paid" }); await cancel("INV-2");
  await sbPost("upsert_invoice", { invoice: { id: "INV-2", status: "Paid", total: 50 } });
  assert.equal((await get("INV-2")).status, "Paid");
});

test("money left on an invoice voided before this rule settles the customer's next invoice", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 1000, { ref_id: "INV-1" });
  Object.assign(getDb().invoices.find(i => i.id === "INV-1"), { status: "VOIDED", total: 0 });
  await invoice("INV-2", "2026-12-05", 600);
  assert.deepEqual([await state("INV-2"), await owes()], [["Paid", 600, 0], -400]);
});

test("the unused credit of a return moves on when the invoice it settled is voided", async () => {
  await invoice("INV-1", "2026-12-01", 1000);
  await sbPost("insert_product", { product: { id: "W", name: "Work", type: "finished", trade_price: 200 } });
  await sbPost("admin_create_return", { cust_id: "C1", items: [{ product_id: "W", qty: 1, trade_price: 200 }] });
  assert.equal((await get("INV-1")).paid, 200);
  await invoice("INV-2", "2026-12-05", 600); await cancel("INV-1");
  assert.deepEqual(await state("INV-2"), ["Partial", 200, 400]);
});

const undo = (id, total, status = "Paid") => sbPost("upsert_invoice", { invoice: { id, status, total } });

test("two voids undone one after the other put the payment back where it began", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 1000, { ref_id: "INV-1" }); await invoice("INV-2", "2026-12-05", 1000);
  await cancel("INV-1"); await cancel("INV-2"); await undo("INV-2", 1000); await undo("INV-1", 1000);
  assert.deepEqual([await state("INV-1"), await state("INV-2")], [["Paid", 1000, 0], ["Unpaid", 0, 1000]]);
});

test("undoing a void gives a return's credit back, and lets waiting money settle the invoice that lost its payment", async () => {
  await sbPost("insert_product", { product: { id: "W", name: "Work", type: "finished", trade_price: 200 } });
  await invoice("INV-1", "2026-12-01", 1000);
  await sbPost("admin_create_return", { cust_id: "C1", items: [{ product_id: "W", qty: 1, trade_price: 200 }] });
  await invoice("INV-2", "2026-12-05", 600); await cancel("INV-1"); await undo("INV-1", 1000, "Partial");
  assert.deepEqual([await state("INV-1"), await state("INV-2")], [["Partial", 200, 800], ["Unpaid", 0, 600]]);
  await pay("P1", 800, { ref_id: "INV-1" }); await cancel("INV-1"); await pay("P2", 500);
  await undo("INV-1", 1000);
  assert.deepEqual([await state("INV-1"), await state("INV-2")], [["Paid", 1000, 0], ["Partial", 500, 100]]);
});

test("an invoice marked paid by hand with a smaller payment stays paid after an undone void", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await pay("P1", 400, { ref_id: "INV-1" }); getDb().invoices[0].status = "Paid";
  await cancel("INV-1"); await undo("INV-1", 1000); assert.equal((await get("INV-1")).status, "Paid");
});

test("a deleted invoice's number, used again, does not pull back its old payment", async () => {
  await invoice("INV-1", "2026-12-01", 1000); await invoice("INV-2", "2026-12-02", 1000); await pay("P1", 1000, { ref_id: "INV-2" });
  await cancel("INV-2"); await sbPost("delete_invoice", { id: "INV-2" });
  await invoice("INV-2", "2026-12-03", 1000); await pay("P2", 1000, { ref_id: "INV-2" }); await cancel("INV-2"); await undo("INV-2", 1000);
  assert.deepEqual([await state("INV-1"), await state("INV-2")], [["Paid", 1000, 0], ["Paid", 1000, 0]]);
});
