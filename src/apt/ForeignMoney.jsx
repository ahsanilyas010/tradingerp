// Customer invoices and receipts in a foreign currency, as they are shown and filled in.
import { useEffect, useMemo, useState } from "react";
import { G } from "./AptCrm.jsx";
import { useTable } from "../verticals/shared.jsx";
import { CurrencySel, rememberRate, useFx, useRateField } from "../verticals/money.jsx";
import { asIssued } from "../data/taxDocs.js";
import { bankBook } from "../data/bankRules.js";
import { onDbChange } from "../data/mockApi.js";
import { CONFIG, fmt, fmtCur } from "../lib/config.js";
import { rateText } from "../lib/currency.js";
import { moveLine, rateSince } from "../lib/exportCalc.js";

/** Exchange rates and what money in foreign accounts gained, kept up to date with every change. */
export function useMoneyAbroad({ payments, expenses, dataVersion }) {
  const [changes, setChanges] = useState(0);
  useEffect(() => onDbChange(() => setChanges(n => n + 1)), []);
  const fx = useFx({ dataVersion: `${dataVersion}-${changes}` });
  const [accounts] = useTable("bank_accounts", [dataVersion, changes]), [transactions] = useTable("bank_transactions", [dataVersion, changes]);
  const book = useMemo(() => bankBook({ accounts, transactions, payments, expenses, currency: CONFIG.currency, rateAt: fx.rateAt }), [accounts, transactions, payments, expenses, fx]);
  return { fx, book };
}

/** An amount of an invoice (`total`, `due`, `paid`) in its own currency, with its value in the books below. */
export const InvMoney = ({ inv, k = "total", dash }) => {
  const own = asIssued(inv)[k];
  if (dash && !(own > 0)) return "—";
  return inv.total_fc == null ? fmt(own) : <span style={{ whiteSpace: "nowrap" }}>{fmtCur(own, inv.currency)}<span style={{ display: "block", fontSize: 9, fontWeight: 500, color: G.muted }}>{fmt(inv[k])}</span></span>;
};
export const invText = (inv, k = "total") => fmtCur(asIssued(inv)[k], inv.total_fc != null ? inv.currency : CONFIG.currency);

/** What a customer owes in foreign currencies. It is part of the balance shown with it. */
export const OwedIn = ({ foreign }) => (foreign?.length ? <span style={{ display: "block", fontSize: 9, fontWeight: 600, color: G.muted, whiteSpace: "nowrap" }}>{foreign.map(x => (x.fc < 0 ? `${fmtCur(-x.fc, x.currency)} paid ahead` : `${fmtCur(x.fc, x.currency)} open`)).join(", ")}</span> : null);

/** Currency and rate on a form. `rate` is what useRateField gave for that currency. */
export const CurrencyFields = ({ fx, currency, onCurrency, rate, disabled, amount, what = "In your books" }) => (
  <>
    <CurrencySel fx={fx} all value={currency} onChange={onCurrency} disabled={disabled} />
    {rate.field}
    {currency !== fx.base && rate.rate > 0 && amount > 0 && <div style={{ gridColumn: "1/-1", fontSize: 11, color: G.muted }}>{what}: <b>{fmt(amount * rate.rate)}</b> at {rateText(rate.rate, currency, fx.base)}</div>}
  </>
);

/**
 * The currency of a new quotation or order: its rate, the prices in it, and the fields to show. A customer starts with the
 * currency they were last billed in.
 */
export function useDocCurrency(ctx, { date, setItems }) {
  const fx = useFx(ctx), [currency, setCurrency] = useState(CONFIG.currency), rate = useRateField({ ...fx, rateOf: c => fx.rateAt(c, date) }, currency);
  const move = (line, from, to) => moveLine(line, from, to, c => (c === currency ? rate.rate : fx.rateAt(c, date)));
  const pick = to => { setItems(list => list.map(i => move(i, currency, to))); setCurrency(to); };
  return {
    fx, currency, rate: rate.rate, pick,
    pickFor: custId => { const last = ctx.invoices.find(i => i.custId === custId), to = last?.total_fc != null ? last.currency : fx.base; if (last && to !== currency) pick(to); },
    priced: (line, product) => move({ ...line, rate: product.tradePrice, typed: null }, fx.base, currency),
    // The page then knows the new rate as well, or the next document would replace it.
    remember: async () => { await rememberRate(fx, currency, rate.rate); ctx.bump(); },
    rateToInvoice: doc => (doc.total_fc != null ? rateSince(fx.historyOf(doc.currency), doc) : 1),
    reset: () => { setCurrency(CONFIG.currency); rate.clear(); },
    fields: amount => <CurrencyFields fx={fx} currency={currency} onCurrency={pick} rate={rate} amount={amount} />,
  };
}
