// What is in each bank or cash account, and that all accounts together agree with the ledger. Run with "npm run test:rules".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initDb, getDb, sbPost } from "./mockApi.js";
import { SAMPLE_CURRENCY } from "./seed.js";
import { bankBook, isTransfer, usualAccount } from "./bankRules.js";
import { balanceSheet, buildJournal, profitFigures, trialBalance } from "./stockRules.js";

let db;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg || "value"}: ${a} should be ${b}`);
const BANK = { id: "B", name: "Bank", type: "Bank", opening_balance: 1000, currency: "PKR" }, CASH = { id: "C", name: "Till", type: "Cash", opening_balance: 50, currency: "PKR" }, RUPIAH = { id: "F", name: "Rupiah", type: "Bank", opening_balance: 9e6, currency: "IDR" };
beforeEach(() => {
  initDb("manufacturing"); db = getDb();
  ["customers", "vendors", "invoices", "invoice_items", "vendors_purchases", "purchase_items", "payments", "expenses", "production_orders", "products", "bank_transactions"].forEach(t => { db[t] = []; });
  db.bank_accounts = [BANK, CASH, RUPIAH].map(a => ({ ...a }));
});
// Reads the books the way the Bank & Cash and Ledger screens do, and checks that they agree.
const books = async (currency = "PKR") => {
  const [invoices, purchases, payments, expenses, stock] = await Promise.all(["invoices", "purchases", "payments", "expenses", "stock_summary"].map(a => sbPost(a)));
  const accounts = db.bank_accounts, transactions = db.bank_transactions, own = accounts.filter(a => a.currency === currency);
  const book = bankBook({ accounts, transactions, payments, expenses, currency }), profit = profitFigures({ invoices, purchases, expenses, payments });
  const bank = transactions.filter(t => !isTransfer(t) && own.some(a => a.id === t.account_id));
  const bs = balanceSheet({ tb: trialBalance(buildJournal({ invoices, purchases, payments, expenses, bank, accounts: own })), stock });
  near(book.total, bs.cash, "accounts against the ledger"); near(bs.assets, bs.liabilitiesAndEquity, "balance sheet"); near(bs.profit, profit.net, "ledger profit against the profit report");
  return { book, bs, profit };
};
const pay = p => sbPost("upsert_payment", { payment: { date: "2026-01-01", type: "Received", party_id: "X", ...p } });

test("payments and expenses move the account they name", async () => {
  await pay({ id: "P1", amount: 300, account_id: "B" }); await pay({ id: "P2", amount: 120, type: "Made", account_id: "B" });
  await sbPost("upsert_expense", { expense: { id: "E1", date: "2026-01-01", category: "Rent", amount: 20, account_id: "C" } });
  const { book } = await books(); near(book.balance.B, 1180); near(book.balance.C, 30); near(book.unassigned, 0);
  await sbPost("delete_payment", { id: "P1" }); near((await books()).book.balance.B, 880);
});
test("without an account, the usual one for the method is used, but only if there is just one", async () => {
  assert.equal(usualAccount([BANK, CASH], "PKR", "Cash"), "C"); assert.equal(usualAccount([BANK, CASH], "PKR", "Bank Transfer"), "B");
  assert.equal(usualAccount([BANK, CASH], "PKR", "JazzCash"), ""); assert.equal(usualAccount([BANK, { ...BANK, id: "B2" }], "PKR", "Cheque"), "");
  assert.equal(usualAccount([CASH], "PKR", "Cheque"), "C"); assert.equal(usualAccount([], "PKR", "Cash"), "");
  await pay({ id: "P1", amount: 10, method: "Cash" }); await pay({ id: "P2", amount: 7, method: "Cash", account_id: "" });
  const { book } = await books(); near(book.balance.C, 60); near(book.unassigned, 7);
});
test("editing keeps the account, and entries without one can be assigned together", async () => {
  await pay({ id: "P1", amount: 10, account_id: "B" }); await pay({ id: "P1", amount: 15 });
  await pay({ id: "P2", amount: 5, account_id: "" }); await pay({ id: "P3", amount: 4, account_id: "gone" });
  near((await books()).book.unassigned, 9);
  await sbPost("set_account", { account_id: "C" });
  const { book } = await books(); near(book.balance.B, 1015); near(book.balance.C, 59); near(book.unassigned, 0);
});
test("the owner's money and loans change cash but not profit; transfers change neither", async () => {
  const typed = row => sbPost("upsert", { table: "bank_transactions", prefix: "BT", row: { date: "2026-01-01", ...row } });
  await typed({ account_id: "B", type: "Deposit", amount: 500, purpose: "Owner's money" }); await typed({ account_id: "B", type: "Withdrawal", amount: 100, purpose: "Loan" });
  await typed({ account_id: "B", type: "Withdrawal", amount: 40, transfer: "T", ref: "Transfer to Till" }); await typed({ account_id: "C", type: "Deposit", amount: 40, transfer: "T", ref: "Transfer from Bank" });
  await typed({ account_id: "F", type: "Withdrawal", amount: 1e6 });
  const { book, bs, profit } = await books();
  near(book.balance.B, 1360); near(book.balance.C, 90); near(book.balance.F, 8e6); near(book.total, 1450); near(bs.funding, 400); near(profit.net, 0);
});
test("a foreign payment takes what it really cost, and the difference is an exchange loss or gain", async () => {
  db.vendors_purchases = [{ id: "PO", date: "2026-01-01", vendor_id: "X", total: 1700, total_fc: 100000, fx_rate: 0.017, status: "Received" }];
  await pay({ id: "P1", type: "Made", ref_id: "PO", amount: 1700, amount_fc: 100000, fx_rate: 0.018, currency: "IDR", kind: "Settlement", account_id: "B" });
  let r = await books(); near(r.book.balance.B, -800); near(r.profit.exchange, 100); near(r.bs.ap, 0);
  await pay({ id: "P1", type: "Made", fx_rate: 0.016 }); r = await books(); near(r.book.balance.B, -600); near(r.profit.exchange, -100); near(r.bs.ap, 0);
});
test("every edition's sample accounts agree with its ledger and are not overdrawn", async () => {
  for (const key of ["distribution", "importer", "retail", "wholesale", "services", "manufacturing", "automotive", "exporter"]) {
    initDb(key); db = getDb(); const { book } = await books(SAMPLE_CURRENCY);
    Object.entries(book.balance).forEach(([id, v]) => assert.ok(v >= 0, `${key} ${id}: ${v}`));
  }
});
