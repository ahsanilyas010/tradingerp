// Customer invoices and receipts in a foreign currency, as they are shown and filled in.
import { useEffect, useMemo, useState } from "react";
import { G } from "./AptCrm.jsx";
import { useTable } from "../verticals/shared.jsx";
import { CurrencySel, useFx } from "../verticals/money.jsx";
import { asIssued } from "../data/taxDocs.js";
import { bankBook } from "../data/bankRules.js";
import { onDbChange } from "../data/mockApi.js";
import { CONFIG, fmt, fmtCur } from "../lib/config.js";
import { rateText } from "../lib/currency.js";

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
