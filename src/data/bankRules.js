// The rules for what is in each bank or cash account.
//
// A payment or expense names the account it went through (`account_id`), so an account's balance is its opening balance,
// plus and minus those, plus the deposits, withdrawals and transfers typed on the Bank & Cash page. Money without an
// account is listed as "not assigned", so the accounts together always agree with the ledger.
// A foreign-currency payment moves what it really cost that day, which can differ from what the invoice was booked at.
// An account in another currency holds that currency. Payments and expenses in it can go through the account, and every movement also has
// its value in the books that day (`base`). What the account holds is worth more or less as the rate moves; that
// difference is an exchange gain or loss as well (`rateGain`). Without any rate for the currency it stays out of the books.

import { roundMoney } from "../lib/config.js";

const num = x => Number(x) || 0;
const dayBefore = day => new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);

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

/**
 * The rate the opening balance of a foreign account is booked at. It is set with the opening balance and stays, whatever else
 * is edited later. An account that never had one uses the first rate known (`openingOf`). `today` is today's rate.
 */
export const openingRate = (old, next, today) => (old && old.currency === next.currency && num(old.opening_balance) ? old.opening_rate : today || undefined);

// `rateAt(currency, day)` is the rate in force that day, 0 if there is none; without a day, the first one known.
export function bankBook({ accounts, transactions, payments, expenses, currency, rateAt = () => 0 }) {
  const byId = new Map(accounts.map(a => [a.id, a])), own = new Set(accounts.filter(a => a.currency === currency).map(a => a.id)), known = id => (own.has(id) ? id : "");
  const foreign = accounts.filter(a => !own.has(a.id)), today = "9999-12-31";
  const holds = p => num(p.amount_fc) > 0 && byId.has(p.account_id) && byId.get(p.account_id).currency === p.currency && !own.has(p.account_id);
  const worth = t => (own.has(t.account_id) ? num(t.amount) : num(t.amount) * (num(t.fx_rate) || rateAt(byId.get(t.account_id)?.currency, t.date)));
  const rows = [
    ...transactions.map(t => ({ id: t.id, date: t.date, account_id: t.account_id, amount: t.type === "Deposit" ? num(t.amount) : -num(t.amount), base: t.type === "Deposit" ? worth(t) : -worth(t), text: t.ref || t.notes || "", source: "typed", transfer: isTransfer(t) })),
    ...payments.map(p => ({ id: p.id, date: p.date, account_id: holds(p) ? p.account_id : known(p.account_id), currency: p.amount_fc != null ? p.currency : undefined, amount: (p.type === "Received" ? 1 : -1) * (holds(p) ? num(p.amount_fc) : cashOf(p)), base: p.type === "Received" ? cashOf(p) : -cashOf(p), party_id: p.party_id || p.partyId, text: p.notes || "", source: "payment" })),
    ...expenses.map(e => ({ id: e.id, date: e.date, account_id: holds(e) ? e.account_id : known(e.account_id), currency: e.amount_fc != null ? e.currency : undefined, amount: -(holds(e) ? num(e.amount_fc) : num(e.amount)), base: -num(e.amount), text: [e.category, e.notes].filter(Boolean).join(" · "), source: "expense" })),
  ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const balance = Object.fromEntries(accounts.map(a => [a.id, num(a.opening_balance)]));
  let unassigned = 0;
  rows.forEach(r => { if (r.account_id in balance) balance[r.account_id] += r.amount; else if (!r.account_id) unassigned += r.amount; });
  const openingOf = a => num(a.opening_balance) * (own.has(a.id) ? 1 : num(a.opening_rate) || rateAt(a.currency, ""));
  // What the money in a foreign account is worth on a day, above (or below) what it was worth when it came in.
  const gainOf = (a, day) => { const rate = rateAt(a.currency, day); if (!rate) return 0; const mine = rows.filter(r => r.account_id === a.id && String(r.date) <= day); return (num(a.opening_balance) + mine.reduce((s, r) => s + r.amount, 0)) * rate - openingOf(a) - mine.reduce((s, r) => s + r.base, 0); };
  const rateGain = (from, to) => foreign.reduce((s, a) => s + gainOf(a, to && to < today ? to : today) - (from ? gainOf(a, dayBefore(from)) : 0), 0);
  const valued = accounts.map(a => ({ ...a, opening_balance: openingOf(a), gain: own.has(a.id) ? 0 : gainOf(a, today) }));
  const value = Object.fromEntries(valued.map(a => [a.id, own.has(a.id) ? balance[a.id] : a.opening_balance + a.gain + rows.filter(r => r.account_id === a.id).reduce((s, r) => s + r.base, 0)]));
  const total = Object.values(value).reduce((s, v) => s + v, 0) + unassigned;
  // For the ledger: accounts and typed movements at what they are worth in the books, without transfers.
  const typed = transactions.filter(t => !isTransfer(t) && byId.has(t.account_id)).map(t => ({ ...t, amount: worth(t) }));
  return { value, rateGain, valued, typed, rows, balance, unassigned, unassignedCount: rows.filter(r => !r.account_id).length, total };
}
