// The rules for what is in each bank or cash account.
//
// A payment or expense names the account it went through (`account_id`), so an account's balance is its opening balance,
// plus and minus those, plus the deposits, withdrawals and transfers typed on the Bank & Cash page. Money without an
// account is listed as "not assigned", so the accounts together always agree with the ledger.
// A foreign-currency payment moves what it really cost that day, which can differ from what the invoice was booked at.
// Accounts in another currency keep only what is typed on the page: payments are booked in the workspace's own currency.

import { roundMoney } from "../lib/config.js";

const num = x => Number(x) || 0;

export const cashOf = p => (num(p.amount_fc) > 0 && num(p.fx_rate) > 0 ? roundMoney(num(p.amount_fc) * num(p.fx_rate)) : num(p.amount));
// What a payment cost above (or below) the amount it settled: a loss (or gain) on exchange.
export const exchangeLoss = p => (p.type === "Received" ? num(p.amount) - cashOf(p) : cashOf(p) - num(p.amount));

// What a typed deposit or withdrawal was for. Customer and vendor payments and expenses have their own screens.
export const SALES_TAX = "Sales Tax";
export const BANK_PURPOSES = { "Owner's money": "Owner's Capital", Loan: "Bank Loan", "Tax paid or refunded": SALES_TAX, Other: "Other Bank Movements" };
export const isTransfer = t => !!t.transfer || /^Transfer (to|from) /.test(t.ref || "");
export const accountForPurpose = t => BANK_PURPOSES[t.purpose] || BANK_PURPOSES.Other;

const KIND = { Cash: "Cash", EasyPaisa: "Wallet", JazzCash: "Wallet" };
// The account a payment method normally uses, if only one fits. With several to choose from, the person chooses.
export function usualAccount(accounts, currency, method) {
  const own = accounts.filter(a => a.currency === currency);
  if (own.length === 1) return own[0].id;
  if (!method) return "";
  const fit = own.filter(a => a.type === (KIND[method] || "Bank"));
  return fit.length === 1 ? fit[0].id : "";
}

export function bankBook({ accounts, transactions, payments, expenses, currency }) {
  const own = new Set(accounts.filter(a => a.currency === currency).map(a => a.id)), known = id => (own.has(id) ? id : "");
  const rows = [
    ...transactions.map(t => ({ id: t.id, date: t.date, account_id: t.account_id, amount: t.type === "Deposit" ? num(t.amount) : -num(t.amount), text: t.ref || t.notes || "", source: "typed", transfer: isTransfer(t) })),
    ...payments.map(p => ({ id: p.id, date: p.date, account_id: known(p.account_id), amount: p.type === "Received" ? cashOf(p) : -cashOf(p), party_id: p.party_id || p.partyId, text: p.notes || "", source: "payment" })),
    ...expenses.map(e => ({ id: e.id, date: e.date, account_id: known(e.account_id), amount: -num(e.amount), text: [e.category, e.notes].filter(Boolean).join(" · "), source: "expense" })),
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const balance = Object.fromEntries(accounts.map(a => [a.id, num(a.opening_balance)]));
  let unassigned = 0;
  rows.forEach(r => { if (r.account_id in balance) balance[r.account_id] += r.amount; else if (!r.account_id) unassigned += r.amount; });
  const total = accounts.filter(a => own.has(a.id)).reduce((s, a) => s + balance[a.id], 0) + unassigned;
  return { rows, balance, unassigned, unassignedCount: rows.filter(r => !r.account_id).length, total };
}
