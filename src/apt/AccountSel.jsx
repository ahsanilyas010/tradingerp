// Picks the bank or cash account that money went into or came out of. Left untouched (`value` undefined), it shows the
// account the payment method normally uses, which is also what gets saved (src/data/bankRules.js).
import { useEffect, useState } from "react";
import { Sel } from "./AptCrm.jsx";
import { sbPost } from "../data/mockApi.js";
import { usualAccount } from "../data/bankRules.js";
import { CONFIG } from "../lib/config.js";

// `currency` is the money that moves: it can go into an account that holds it, or be changed into the books' own currency.
export function AccountSel({ label, value, method, currency = CONFIG.currency, onChange }) {
  const [accounts, setAccounts] = useState([]);
  useEffect(() => { let on = true; sbPost("list", { table: "bank_accounts" }).then(a => { if (on) setAccounts(a); }); return () => { on = false; }; }, []);
  const own = accounts.filter(a => a.currency === CONFIG.currency || a.currency === currency);
  if (!own.length) return null;
  const chosen = value ?? usualAccount(accounts, currency, method);
  return (
    <Sel label={label} value={own.some(a => a.id === chosen) ? chosen : ""} onChange={e => onChange(e.target.value)}>
      <option value="">— Not assigned —</option>
      {own.map(a => <option key={a.id} value={a.id}>{a.name}{a.currency !== CONFIG.currency ? ` (${a.currency})` : ""}</option>)}
    </Sel>
  );
}
