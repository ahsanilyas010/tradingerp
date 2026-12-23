// Shared TradeDesk modules available in every business edition:
// Bank & Cash, Cheques, Cash Flow, General Ledger, Sales Tax, Alerts, Users & Roles, Audit Log, Settings.
import { useState, useEffect, useMemo } from "react";
import { G, Badge, Inp, Sel, Btn, Kpi, Modal, TblWrap, todayStr, ageDaysOf, validNum, useIsMobile } from "../apt/AptCrm.jsx";
import { sbPost } from "../data/mockApi.js";
import { balanceSheet, buildJournal, trialBalance } from "../data/stockRules.js";
import { BANK_PURPOSES, bankBook, cashOf, openingRate } from "../data/bankRules.js";
import { CurrencySel, RatesCard, rememberRate, useFx, useRateField } from "./money.jsx";
import { AccountSel } from "../apt/AccountSel.jsx";
import { byCurrency } from "../lib/exportCalc.js";
import { CONFIG, fmt, fmtCur, dayStr, roundMoney } from "../lib/config.js";
import { CURRENCIES, currencyName } from "../lib/currency.js";
import { openPrintable } from "../lib/invoiceDoc.js";
import { CountUp } from "../ui/motion.jsx";
import { canOpen } from "../lib/access.js";
import { Landmark, AlertTriangle, Bell, Wallet } from "lucide-react";
import { listOf, options, startWith, ageBand, periods, within } from "../lib/settings.js";
import { taxesOn, taxReport } from "../lib/taxes.js";

export const Card = ({ title, color = G.dark, right, children, style }) => (
  <div className="td-card" style={{ background: G.card, borderRadius: 12, overflow: "hidden", boxShadow: "0 2px 12px rgba(15,23,42,0.07)", ...style }}>
    {title && <div style={{ background: color, padding: "11px 16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}><span style={{ color: G.white, fontWeight: 700, fontSize: 13 }}>{title}</span>{right}</div>}
    {children}
  </div>
);
export const Stat = ({ l, v, c = G.dark, sub }) => (
  <div className="td-card" style={{ background: G.card, borderRadius: 9, padding: "11px 14px", boxShadow: "0 1px 8px rgba(15,23,42,0.07)", borderBottom: `3px solid ${c}` }}>
    <div style={{ fontSize: 9, color: G.muted, fontWeight: 700, textTransform: "uppercase", marginBottom: 4 }}>{l}</div>
    <div style={{ fontSize: 16, fontWeight: 800, color: G.ink }}><CountUp value={v} /></div>
    {sub && <div style={{ fontSize: 9, color: G.muted, marginTop: 2 }}>{sub}</div>}
  </div>
);
export const Grid = ({ cols = 4, children, gap = 10, mb = 12 }) => { const m = useIsMobile(); return <div style={{ display: "grid", gridTemplateColumns: m ? "1fr 1fr" : `repeat(${cols},1fr)`, gap, marginBottom: mb }}>{children}</div>; };
export const Toolbar = ({ children }) => <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>{children}</div>;
export const Search = ({ value, onChange, placeholder }) => (
  <div style={{ position: "relative", flex: 1, minWidth: 180 }}>
    <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder || "Search…"} style={{ border: `1.5px solid ${G.border}`, borderRadius: 8, padding: "7px 11px 7px 33px", fontSize: 13, width: "100%", boxSizing: "border-box", background: G.bg, outline: "none", color: G.ink }} />
    <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: G.muted }}>🔍</span>
  </div>
);
export const Pill = ({ text, color, bg }) => <span style={{ background: bg || G.pale, color: color || G.dark, padding: "2px 9px", borderRadius: 20, fontSize: 10, fontWeight: 700, whiteSpace: "nowrap" }}>{text}</span>;
export const STATUS_COLORS = { Open: [G.blue, G.sky], Pending: [G.amber, "#FFF4E5"], Cleared: [G.mid, G.pale], Deposited: [G.blue, G.sky], Bounced: [G.red, G.pink], Active: [G.mid, G.pale], Paused: [G.amber, "#FFF4E5"], Completed: [G.mid, G.pale], "In Progress": [G.blue, G.sky], Planned: [G.muted, "#EEF2F3"], "On Hold": [G.amber, "#FFF4E5"], QC: [G.purple, "#F3E5F5"], Planning: [G.muted, "#EEF2F3"], Draft: [G.muted, "#EEF2F3"], Sent: [G.blue, G.sky], Accepted: [G.mid, G.pale], Rejected: [G.red, G.pink], Expired: [G.muted, "#EEF2F3"], Confirmed: [G.blue, G.sky], Picking: [G.purple, "#F3E5F5"], Dispatched: [G.amber, "#FFF4E5"], Delivered: [G.mid, G.pale], Invoiced: [G.mid, G.pale], Settled: [G.mid, G.pale], "Documents Received": [G.purple, "#F3E5F5"], Running: [G.mid, G.pale], Maintenance: [G.amber, "#FFF4E5"], Closed: [G.muted, "#EEF2F3"], Refunded: [G.red, G.pink] };
export const SPill = ({ s, text = s }) => { const [c, b] = STATUS_COLORS[s] || [G.dark, G.pale]; return <Pill text={text} color={c} bg={b} />; };
export const useTable = (table, deps = []) => {
  const [rows, setRows] = useState([]); const [loading, setLoading] = useState(true); const [tick, setTick] = useState(0);
  useEffect(() => { let on = true; setLoading(true); sbPost("list", { table }).then(d => { if (on) setRows(d || []); }).finally(() => on && setLoading(false)); return () => { on = false; }; }, [table, tick, ...deps]); // eslint-disable-line
  return [rows, () => setTick(t => t + 1), loading];
};
export const monthKey = d => String(d || "").slice(0, 7);
export const monthLabel = k => { const [y, m] = k.split("-"); return new Date(Number(y), Number(m) - 1, 1).toLocaleString("en", { month: "short", year: "2-digit" }); };
export const lastMonths = n => { const out = []; const d = new Date(); for (let i = n - 1; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`); } return out; };
export const Bars = ({ series, height = 120 }) => {
  // series: [{label, values:[{k,v}], color}] — simple grouped bar chart, no library.
  const keys = series[0]?.values.map(v => v.k) || [];
  const max = Math.max(1, ...series.flatMap(s => s.values.map(v => Math.abs(v.v))));
  return (
    <div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height, padding: "0 4px" }}>
        {keys.map((k, i) => (
          <div key={k} style={{ flex: 1, display: "flex", alignItems: "flex-end", gap: 3, height: "100%" }}>
            {series.map(s => { const v = s.values[i]?.v || 0; return <div key={s.label} title={`${s.label} ${monthLabel(k)}: ${fmt(v)}`} style={{ flex: 1, height: `${Math.max(2, Math.abs(v) / max * 100)}%`, background: v < 0 ? G.red : s.color, borderRadius: "4px 4px 0 0", opacity: 0.9 }} />; })}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 10, padding: "4px 4px 0" }}>{keys.map(k => <div key={k} style={{ flex: 1, textAlign: "center", fontSize: 9, color: G.muted, fontWeight: 600 }}>{monthLabel(k)}</div>)}</div>
      <div style={{ display: "flex", gap: 12, marginTop: 6, flexWrap: "wrap" }}>{series.map(s => <span key={s.label} style={{ fontSize: 10, color: G.muted, display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 10, height: 10, background: s.color, borderRadius: 2, display: "inline-block" }} />{s.label}</span>)}</div>
    </div>
  );
};

// Every currency, for a dropdown. `not` leaves some out.
export const AllCurrencies = ({ not = [] }) => CURRENCIES.filter(c => !not.includes(c)).map(c => <option key={c} value={c}>{c} · {currencyName(c)}</option>);

// ── Bank & Cash ──
const NEW_ACCOUNT = { name: "", type: "Bank", bank: "", account_no: "", opening_balance: "" };
const newTx = () => ({ account_id: "", date: todayStr(), type: "Deposit", amount: "", purpose: "Owner's money", ref: "", notes: "" });
const newTransfer = () => ({ from: "", to: "", amount: "", date: todayStr(), notes: "" });
export const BankPage = ({ ctx }) => {
  const [accounts, reloadA] = useTable("bank_accounts", [ctx.dataVersion]);
  const [txs, reloadT] = useTable("bank_transactions", [ctx.dataVersion]);
  const [modal, setModal] = useState(null); const [only, setOnly] = useState("all");
  const [f, setF] = useState(newTx); const [af, setAf] = useState(NEW_ACCOUNT); const [tf, setTf] = useState(newTransfer);
  const fx = useFx(ctx), own = accounts.filter(a => a.currency === CONFIG.currency), abroad = c => c && c !== CONFIG.currency, nameOf = id => accounts.find(a => a.id === id)?.name || "Not assigned";
  const book = useMemo(() => bankBook({ accounts, transactions: txs, payments: ctx.payments, expenses: ctx.expenses, currency: CONFIG.currency, rateAt: fx.rateAt }), [accounts, txs, ctx.payments, ctx.expenses, fx]);
  const curOf = id => accounts.find(a => a.id === id)?.currency, txCur = curOf(f.account_id) || CONFIG.currency, fromCur = curOf(tf.from), toCur = curOf(tf.to), swap = fromCur && toCur && fromCur !== toCur;
  const txRate = useRateField({ ...fx, rateOf: c => fx.rateAt(c, f.date) }, txCur, { label: "Rate" });
  const partyOf = r => (r.party_id ? ctx.custMap[r.party_id]?.name || ctx.vendMap[r.party_id]?.name || (r.party_id === "WALKIN" ? "Walk-in Customer" : r.party_id) : "");
  const textOf = r => [partyOf(r), r.text].filter(Boolean).join(" · ");
  const moved = sign => book.rows.filter(r => !r.transfer).reduce((s, r) => s + Math.max(0, sign * r.base), 0);
  const rows = book.rows.filter(r => only === "all" || r.account_id === (only === "none" ? "" : only));
  const money = (a, v) => fmtCur(v, a?.currency || CONFIG.currency);
  const close = () => { setModal(null); setAf(NEW_ACCOUNT); setF(newTx()); setTf(newTransfer()); txRate.clear(); };
  const saveAccount = async () => {
    if (!af.name.trim()) return ctx.notify("Enter the account name", "err"); if (af.opening_balance !== "" && !validNum(af.opening_balance)) return ctx.notify("Enter a valid opening balance", "err");
    await sbPost("upsert", { table: "bank_accounts", prefix: "BA", label: "Bank account", row: { ...af, name: af.name.trim(), bank: af.bank || "—", account_no: af.account_no || "—", opening_balance: +af.opening_balance || 0, currency: af.currency || CONFIG.currency, opening_rate: abroad(af.currency) ? openingRate(accounts.find(a => a.id === af.id), af, fx.rateOf(af.currency)) : undefined } });
    ctx.notify(af.id ? "✅ Account saved" : "✅ Account added"); close(); reloadA();
  };
  const deleteAccount = async a => {
    if (book.rows.some(r => r.account_id === a.id)) return ctx.notify(`${a.name} has entries. Move them to another account first`, "err");
    if (!confirm(`Delete ${a.name}?`)) return;
    await sbPost("remove", { table: "bank_accounts", id: a.id, label: "Bank account" }); ctx.notify(`✅ ${a.name} deleted`); setOnly("all"); reloadA();
  };
  const save = async () => {
    if (!f.account_id) return ctx.notify("Select an account", "err"); if (!validNum(f.amount) || +f.amount <= 0) return ctx.notify("Enter a valid amount", "err"); if (!(txRate.rate > 0)) return ctx.notify(`Enter the exchange rate for ${txCur}`, "err");
    if (abroad(txCur)) await rememberRate(fx, txCur, txRate.rate);
    await sbPost("upsert", { table: "bank_transactions", prefix: "BT", label: "Bank transaction", row: { ...f, amount: +f.amount, ...(abroad(txCur) ? { fx_rate: txRate.rate } : {}) } }); ctx.notify("✅ Transaction recorded"); close(); reloadT(); ctx.bump();   // the rate may be new
  };
  const transfer = async () => {
    const from = accounts.find(a => a.id === tf.from), to = accounts.find(a => a.id === tf.to);
    if (!from || !to || from === to) return ctx.notify("Pick two different accounts", "err"); if (!validNum(tf.amount) || +tf.amount <= 0) return ctx.notify("Enter a valid amount", "err");
    if (swap && (!validNum(tf.received) || +tf.received <= 0)) return ctx.notify(`Enter how many ${to.currency} arrived`, "err");
    // Both sides are worth the same in the books: what the side in the books' own currency says, or else today's rate.
    const got = swap ? +tf.received : +tf.amount, worth = !abroad(from.currency) ? +tf.amount : !abroad(to.currency) ? got : +tf.amount * fx.rateAt(from.currency, tf.date);
    if (!(worth > 0)) return ctx.notify(`Enter today's rate for ${from.currency} first, under Exchange Rates`, "err");
    const pair = `TR-${Date.now()}`, row = { date: tf.date, notes: tf.notes, transfer: pair }, side = (a, amount) => ({ account_id: a.id, amount, ...(abroad(a.currency) ? { fx_rate: worth / amount } : {}) });
    await sbPost("upsert", { table: "bank_transactions", prefix: "BT", label: "Transfer out", row: { ...row, ...side(from, +tf.amount), type: "Withdrawal", ref: `Transfer to ${to.name}` } });
    await sbPost("upsert", { table: "bank_transactions", prefix: "BT", label: "Transfer in", row: { ...row, ...side(to, got), type: "Deposit", ref: `Transfer from ${from.name}` } });
    ctx.notify("✅ Transfer posted"); close(); reloadT();
  };
  // Both sides of a transfer go together. Payments and expenses are deleted on their own screens.
  const removeTx = async r => {
    const t = txs.find(x => x.id === r.id), both = t.transfer ? txs.filter(x => x.transfer === t.transfer) : [t];
    if (!confirm(both.length > 1 ? `Delete this transfer of ${fmtCur(t.amount, curOf(t.account_id))} from both accounts?` : `Delete ${t.id}, ${fmtCur(t.amount, curOf(t.account_id))}?`)) return;
    for (const x of both) await sbPost("remove", { table: "bank_transactions", id: x.id, label: "Bank transaction" });
    ctx.notify("✅ Deleted"); reloadT();
  };
  const assign = async (account_id, id) => {
    if (!id && !confirm(`Put all ${book.unassignedCount} entries without an account into ${nameOf(account_id)}?`)) return;
    await sbPost("set_account", { account_id, id }); await ctx.loadData(true);
  };
  const AccountOptions = () => own.map(a => <option key={a.id} value={a.id}>{a.name}</option>);
  const small = { fontSize: 10, border: `1px solid ${G.border}`, borderRadius: 6, padding: "3px 5px", background: G.card, color: G.ink, maxWidth: 170 };
  return (
    <div>
      <Toolbar><div style={{ flex: 1 }} /><Btn sm onClick={() => setModal("tx")}>+ Deposit / Withdrawal</Btn><Btn sm v="secondary" onClick={() => setModal("transfer")}>⇄ Transfer</Btn><Btn sm v="secondary" onClick={() => setModal("account")}>+ Add Account</Btn><Btn sm v="secondary" onClick={() => setModal("rates")}>💱 Exchange Rates</Btn><Btn sm v="secondary" onClick={() => ctx.exportCsv("bank_transactions.csv", rows.map(r => ({ ...r, account: nameOf(r.account_id), details: textOf(r) })), [["id", "ID"], ["date", "Date"], ["account", "Account"], ["amount", "Amount (minus is money out)"], ["details", "Details"]])}>⬇ Export</Btn></Toolbar>
      <Grid cols={4}><Stat l="Total Cash & Bank" v={fmt(book.total)} c={G.mid} /><Stat l="Accounts" v={accounts.length} /><Stat l="Money in (all)" v={fmt(moved(1))} c={G.light} /><Stat l="Money out (all)" v={fmt(moved(-1))} c={G.red} /></Grid>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(230px,1fr))", gap: 12, marginBottom: 14 }}>
        {accounts.map(a => <div key={a.id} style={{ background: G.card, borderRadius: 11, padding: 14, boxShadow: "0 2px 10px rgba(15,59,76,0.07)", borderTop: `3px solid ${a.type === "Cash" ? G.amber : a.type === "Wallet" ? G.purple : G.mid}` }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><div style={{ fontWeight: 800, fontSize: 13 }}>{a.name}</div><Pill text={a.type} /></div>
          <div style={{ fontSize: 10, color: G.muted, margin: "3px 0 8px" }}>{a.bank} · {a.account_no}</div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><div style={{ fontSize: 17, fontWeight: 800, color: book.balance[a.id] < 0 ? G.red : G.dark }}>{money(a, book.balance[a.id])}{abroad(a.currency) && <div style={{ fontSize: 10, fontWeight: 600, color: G.muted }}>{fx.rateOf(a.currency) ? `${fmt(book.value[a.id])} at today's rate` : `Enter a ${a.currency} rate to count it in the total`}</div>}</div>
            <div><Btn sm v="ghost" title="Edit account" onClick={() => { setAf({ ...a, opening_balance: String(a.opening_balance ?? "") }); setModal("account"); }}>✏️</Btn><Btn sm v="ghost" title="Delete account" onClick={() => deleteAccount(a)}>🗑️</Btn></div></div>
        </div>)}
        {book.unassignedCount > 0 && <div style={{ background: G.card, borderRadius: 11, padding: 14, borderTop: `3px solid ${G.border}` }}>
          <div style={{ fontWeight: 800, fontSize: 13 }}>Not assigned</div>
          <div style={{ fontSize: 10, color: G.muted, margin: "3px 0 8px" }}>Payments and expenses without an account: {book.unassignedCount}</div>
          <div style={{ fontSize: 17, fontWeight: 800, color: G.dark, marginBottom: 6 }}>{money(null, book.unassigned)}</div>
          {own.length > 0 ? <select aria-label="Put all into an account" style={small} value="" onChange={e => assign(e.target.value)}><option value="">Put all into…</option>{AccountOptions()}</select> : <div style={{ fontSize: 10, color: G.muted }}>Add an account to assign them.</div>}
        </div>}
      </div>
      <Card title={`Transactions${rows.length > 200 ? " (latest 200)" : ""}`} right={<select aria-label="Show account" style={small} value={only} onChange={e => setOnly(e.target.value)}><option value="all">All accounts</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}<option value="none">Not assigned</option></select>}>
        <TblWrap compact heads={["ID", "Date", "Account", "Type", "Amount", "Details", ""]} rows={rows.slice(0, 200).map(r => [<b style={{ fontSize: 11, color: G.dark }}>{r.id}</b>, <span style={{ fontSize: 10, color: G.muted }}>{r.date}</span>,
          r.source === "typed" || !accounts.length ? <span style={{ fontSize: 11 }}>{nameOf(r.account_id)}</span> : <select aria-label={`Account of ${r.id}`} style={small} value={r.account_id} onChange={e => assign(e.target.value, r.id)}><option value="">Not assigned</option>{AccountOptions()}{accounts.filter(a => abroad(a.currency) && a.currency === r.currency).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>,
          <Pill text={r.source === "payment" ? "Payment" : r.source === "expense" ? "Expense" : r.amount > 0 ? "Deposit" : "Withdrawal"} color={r.amount > 0 ? G.mid : G.red} bg={r.amount > 0 ? G.pale : G.pink} />,
          <b style={{ fontSize: 11, color: r.amount > 0 ? G.mid : G.red }}>{r.amount < 0 ? "−" : "+"} {money(accounts.find(a => a.id === r.account_id), Math.abs(r.amount))}</b>, <span style={{ fontSize: 10, color: G.muted }}>{textOf(r)}</span>,
          r.source === "typed" ? <Btn sm v="ghost" title="Delete" onClick={() => removeTx(r)}>🗑️</Btn> : null])} />
      </Card>
      {modal === "account" && <Modal title={af.id ? `🏦 Edit ${af.name || "Account"}` : "🏦 Add Bank or Cash Account"} onClose={close}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Inp label="Account Name" value={af.name} onChange={e => setAf(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Main Current Account" />
          <Sel label="Type" value={af.type} onChange={e => setAf(p => ({ ...p, type: e.target.value }))}><option>Bank</option><option>Cash</option><option>Wallet</option></Sel>
          <Inp label="Bank" value={af.bank} onChange={e => setAf(p => ({ ...p, bank: e.target.value }))} /><Inp label="Account Number" value={af.account_no} onChange={e => setAf(p => ({ ...p, account_no: e.target.value }))} />
          <div><Sel label="Currency" aria-label="Account currency" value={af.currency || CONFIG.currency} disabled={!!af.id && book.rows.some(r => r.account_id === af.id)} onChange={e => setAf(p => ({ ...p, currency: e.target.value }))}><AllCurrencies /></Sel>{(af.currency || CONFIG.currency) !== CONFIG.currency && <div style={{ fontSize: 10, color: G.muted, marginTop: 4 }}>Payments in {af.currency} can go through it. The total counts it at the latest rate.</div>}</div>
          <Inp label={`Opening Balance (${af.currency || CONFIG.currency})`} type="number" value={af.opening_balance} onChange={e => setAf(p => ({ ...p, opening_balance: e.target.value }))} />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={close}>Cancel</Btn><Btn onClick={saveAccount}>💾 Save</Btn></div></div></Modal>}
      {modal === "rates" && <Modal title="💱 Exchange Rates" onClose={close} wide><RatesCard ctx={ctx} fx={fx} /></Modal>}
      {modal === "tx" && <Modal title="🏦 Record Bank / Cash Transaction" onClose={close}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 11, color: G.muted }}>Customer payments, vendor payments and expenses appear here by themselves. Use this for other money, such as what the owner puts in or takes out.</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Sel label="Account" value={f.account_id} onChange={e => setF(p => ({ ...p, account_id: e.target.value }))}><option value="">— Select —</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</Sel>
          <Sel label="Type" value={f.type} onChange={e => setF(p => ({ ...p, type: e.target.value }))}><option>Deposit</option><option>Withdrawal</option></Sel>
          <Sel label="What it is" value={f.purpose} onChange={e => setF(p => ({ ...p, purpose: e.target.value }))}>{Object.keys(BANK_PURPOSES).map(k => <option key={k}>{k}</option>)}</Sel>
          <Inp label="Date" type="date" value={f.date} onChange={e => setF(p => ({ ...p, date: e.target.value }))} /><Inp label={`Amount (${accounts.find(a => a.id === f.account_id)?.currency || CONFIG.currency})`} type="number" value={f.amount} onChange={e => setF(p => ({ ...p, amount: e.target.value }))} />{txRate.field}
        </div>
        <Inp label="Reference" value={f.ref} onChange={e => setF(p => ({ ...p, ref: e.target.value }))} placeholder="e.g. Owner put in cash" />
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={close}>Cancel</Btn><Btn onClick={save}>💾 Save</Btn></div></div></Modal>}
      {modal === "transfer" && <Modal title="⇄ Transfer Between Accounts" onClose={close}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Sel label="From" value={tf.from} onChange={e => setTf(p => ({ ...p, from: e.target.value }))}><option value="">— Select —</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</Sel>
          <Sel label="To" value={tf.to} onChange={e => setTf(p => ({ ...p, to: e.target.value }))}><option value="">— Select —</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</Sel>
          <Inp label="Date" type="date" value={tf.date} onChange={e => setTf(p => ({ ...p, date: e.target.value }))} /><Inp label={swap ? `Amount sent (${fromCur})` : "Amount"} type="number" value={tf.amount} onChange={e => setTf(p => ({ ...p, amount: e.target.value }))} />{swap && <Inp label={`Amount received (${toCur})`} type="number" value={tf.received || ""} onChange={e => setTf(p => ({ ...p, received: e.target.value }))} />}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={close}>Cancel</Btn><Btn onClick={transfer}>💾 Post Transfer</Btn></div></div></Modal>}
    </div>
  );
};

// ── Cheques (post-dated cheque tracker) ──
const isAbroad = r => !!r.currency && r.currency !== CONFIG.currency;
const chequeMoney = r => fmtCur(r.amount, r.currency || CONFIG.currency);
const ClearCheque = ({ ctx, fx, cheque: r, onClose, onClear }) => {
  const { rate, field } = useRateField(fx, r.currency, { label: "Rate that day" }), [account_id, setAccount] = useState(undefined), [busy, setBusy] = useState(false);
  const save = async () => { if (!(rate > 0)) return ctx.notify(`Enter the exchange rate for ${r.currency}`, "err"); setBusy(true); try { await onClear({ rate, account_id }); } finally { setBusy(false); } };
  return (
    <Modal title={`🧾 Cheque ${r.number} cleared`} onClose={onClose}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ fontSize: 12 }}><b>{chequeMoney(r)}</b> {r.type === "Received" ? "from" : "to"} {r.party_name}{rate > 0 && <>, worth <b>{fmt(r.amount * rate)}</b> in your books</>}</div>
      {field}
      <AccountSel label={r.type === "Received" ? "Received into" : "Paid from"} currency={r.currency} method="Cheque" value={account_id} onChange={setAccount} />
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn v="success" disabled={busy} onClick={save}>💾 Record payment</Btn></div>
    </div></Modal>
  );
};
export const ChequesPage = ({ ctx }) => {
  const [rows, reload] = useTable("cheques", [ctx.dataVersion]);
  const [filter, setFilter] = useState("All"); const [modal, setModal] = useState(false);
  const [f, setF] = useState({ type: "Received", party_id: "", number: "", bank: startWith("banks", "HBL"), amount: "", date: todayStr(), due_date: todayStr(), currency: CONFIG.currency });
  const fx = useFx(ctx), [clearing, setClearing] = useState(null);
  const today = todayStr();
  const fil = rows.filter(r => filter === "All" || r.status === filter || (filter === "Due Soon" && r.status !== "Cleared" && r.status !== "Bounced" && r.due_date <= dayStr(Date.now() + 7 * 864e5)));
  // A cleared cheque is money in (or out), so it is recorded as a payment. Until then it changes no balance.
  // One in a foreign currency is worth what the rate is on the day it clears, so that is asked first (`got`).
  const setStatus = async (r, status, got) => {
    if (status === "Cleared" && isAbroad(r) && !got && !ctx.payments.some(p => p.id === `PAY-${r.id}`)) return setClearing(r);
    const fc = got ? { currency: r.currency, amount_fc: Number(r.amount), fx_rate: got.rate, account_id: got.account_id, ...(ctx.vertical?.key === "exporter" && r.type !== "Received" ? { kind: "Advance" } : {}) } : {};
    const type = r.type === "Received" ? "Received" : "Made", id = `PAY-${r.id}`;
    let pay = status === "Cleared" && !ctx.payments.some(p => p.id === id);
    if (pay && ctx.payments.some(p => p.partyId === r.party_id && p.type === type && p.method === "Cheque" && (isAbroad(r) ? p.currency === r.currency && Number(p.amount_fc) === Number(r.amount) : p.amount_fc == null && Number(p.amount) === Number(r.amount))))
      pay = confirm(`A cheque payment of ${chequeMoney(r)} for ${r.party_name} is already recorded. Record this one as another payment?`);
    await sbPost("upsert", { table: "cheques", label: "Cheque", row: { ...r, status } });
    if (pay) { await sbPost("upsert_payment", { payment: { id, date: todayStr(), type, party_id: r.party_id, amount: got ? roundMoney(r.amount * got.rate) : Number(r.amount), method: "Cheque", notes: `Cheque ${r.number} cleared`, ...fc } }); if (got) { await rememberRate(fx, r.currency, got.rate); ctx.bump(); } await ctx.loadData(true); }
    ctx.notify(pay ? `✅ ${r.id} cleared, ${chequeMoney(r)} recorded as a payment` : `✅ ${r.id} marked ${status}`); setClearing(null); reload();
  };
  const save = async () => {
    if (!f.party_id || !f.number || !validNum(f.amount) || +f.amount <= 0) return ctx.notify("Fill party, cheque number and amount", "err");
    const party = (f.type === "Received" ? ctx.customers : ctx.vendors).find(p => p.id === f.party_id);
    await sbPost("upsert", { table: "cheques", prefix: "CHQ", label: "Cheque", row: { ...f, amount: +f.amount, party_name: party?.name, status: "Pending" } }); ctx.notify("✅ Cheque added"); setModal(false); reload();
  };
  const sum = s => byCurrency(rows.filter(r => r.status === s).map(r => ({ currency: r.currency || CONFIG.currency, fc: Number(r.amount) || 0 }))).map(x => fmtCur(x.fc, x.currency)).join(" + ") || fmt(0);
  return (
    <div>
      <Toolbar>{["All", "Pending", "Deposited", "Cleared", "Bounced", "Due Soon"].map(s => <button key={s} onClick={() => setFilter(s)} style={{ padding: "5px 11px", borderRadius: 20, border: `1.5px solid ${filter === s ? G.dark : G.border}`, background: filter === s ? G.dark : G.bg, color: filter === s ? G.white : G.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{s}</button>)}<div style={{ flex: 1 }} /><Btn sm onClick={() => setModal(true)}>+ Add Cheque</Btn></Toolbar>
      <Grid cols={4}><Stat l="Pending (PDC)" v={sum("Pending")} c={G.amber} /><Stat l="Deposited" v={sum("Deposited")} c={G.blue} /><Stat l="Cleared" v={sum("Cleared")} c={G.mid} /><Stat l="Bounced" v={sum("Bounced")} c={G.red} sub={`${rows.filter(r => r.status === "Bounced").length} cheques`} /></Grid>
      <Card title="Cheque Register">
        <TblWrap compact heads={["ID", "Type", "Party", "Cheque #", "Bank", "Amount", "Due", "Status", "Actions"]} rows={fil.map(r => [<b style={{ fontSize: 11, color: G.dark }}>{r.id}</b>, <Pill text={r.type} color={r.type === "Received" ? G.mid : G.purple} bg={r.type === "Received" ? G.pale : "#F3E5F5"} />, <span style={{ fontSize: 11, fontWeight: 600 }}>{r.party_name}</span>, <span style={{ fontSize: 10 }}>{r.number}</span>, <span style={{ fontSize: 10, color: G.muted }}>{r.bank}</span>, <b style={{ fontSize: 11 }}>{chequeMoney(r)}</b>, <span style={{ fontSize: 10, fontWeight: 700, color: r.due_date < today && r.status === "Pending" ? G.red : G.muted }}>{r.due_date}</span>, <SPill s={r.status} />, <div style={{ display: "flex", gap: 4 }}>{r.status === "Pending" && <Btn sm v="secondary" onClick={() => setStatus(r, "Deposited")}>Deposit</Btn>}{r.status === "Deposited" && <><Btn sm v="success" onClick={() => setStatus(r, "Cleared")}>Cleared</Btn><Btn sm v="danger" onClick={() => setStatus(r, "Bounced")}>Bounced</Btn></>}{r.status === "Bounced" && <Btn sm v="ghost" onClick={() => setStatus(r, "Pending")}>Re-present</Btn>}</div>])} />
      </Card>
      {modal && <Modal title="🧾 Add Cheque" onClose={() => setModal(false)}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Sel label="Type" value={f.type} onChange={e => setF(p => ({ ...p, type: e.target.value, party_id: "" }))}><option>Received</option><option>Issued</option></Sel>
          <Sel label={f.type === "Received" ? "Customer" : "Vendor"} value={f.party_id} onChange={e => setF(p => ({ ...p, party_id: e.target.value }))}><option value="">— Select —</option>{(f.type === "Received" ? ctx.customers : ctx.vendors).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel>
          <Inp label="Cheque Number" value={f.number} onChange={e => setF(p => ({ ...p, number: e.target.value }))} /><Sel label="Bank" value={f.bank} onChange={e => setF(p => ({ ...p, bank: e.target.value }))}>{options("banks", f.bank).map(b => <option key={b}>{b}</option>)}</Sel>
          <Inp label={`Amount (${f.currency})`} type="number" value={f.amount} onChange={e => setF(p => ({ ...p, amount: e.target.value }))} /><CurrencySel fx={fx} all value={f.currency} onChange={c => setF(p => ({ ...p, currency: c }))} /><Inp label="Due Date" type="date" value={f.due_date} onChange={e => setF(p => ({ ...p, due_date: e.target.value }))} />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={() => setModal(false)}>Cancel</Btn><Btn onClick={save}>💾 Save</Btn></div></div></Modal>}
      {clearing && <ClearCheque ctx={ctx} fx={fx} cheque={clearing} onClose={() => setClearing(null)} onClear={got => setStatus(clearing, "Cleared", got)} />}
    </div>
  );
};

// ── Cash flow (monthly in/out + 8-week forecast from receivables/payables) ──
export const CashFlowPage = ({ ctx }) => {
  const months = lastMonths(6);
  const inflow = months.map(k => ({ k, v: ctx.payments.filter(p => p.type === "Received" && monthKey(p.date) === k).reduce((s, p) => s + cashOf(p), 0) }));
  const outflow = months.map(k => ({ k, v: ctx.payments.filter(p => p.type === "Made" && monthKey(p.date) === k).reduce((s, p) => s + cashOf(p), 0) + ctx.expenses.filter(e => monthKey(e.date) === k).reduce((s, e) => s + Number(e.amount), 0) }));
  const net = months.map((k, i) => ({ k, v: inflow[i].v - outflow[i].v }));
  const arDue = ctx.ar.reduce((s, r) => s + Math.max(0, r.balance), 0), apDue = ctx.ap.reduce((s, r) => s + Math.max(0, r.balance), 0);
  const avgExp = ctx.expenses.length ? ctx.expenses.reduce((s, e) => s + Number(e.amount), 0) / 6 : 0;
  const weeks = [1, 2, 3, 4, 5, 6, 7, 8].map(w => ({ w, in: Math.round(arDue * [0.3, 0.25, 0.15, 0.1, 0.08, 0.05, 0.04, 0.03][w - 1]), out: Math.round(apDue * [0.25, 0.2, 0.15, 0.12, 0.1, 0.08, 0.05, 0.05][w - 1] + avgExp / 4.3) }));
  let run = 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Grid cols={4} mb={0}><Stat l="Collections (6 mo)" v={fmt(inflow.reduce((s, x) => s + x.v, 0))} c={G.mid} /><Stat l="Payments + Expenses (6 mo)" v={fmt(outflow.reduce((s, x) => s + x.v, 0))} c={G.red} /><Stat l="Expected Inflow (AR)" v={fmt(arDue)} c={G.blue} /><Stat l="Committed Outflow (AP)" v={fmt(apDue)} c={G.amber} /></Grid>
      <Card title="Monthly Cash Flow"><div style={{ padding: 16 }}><Bars series={[{ label: "Inflow", values: inflow, color: G.mid }, { label: "Outflow", values: outflow, color: G.red }, { label: "Net", values: net, color: G.blue }]} /></div></Card>
      <Card title="8-Week Cash Forecast (from open receivables, payables and average expenses)" color={G.blue}>
        <TblWrap compact heads={["Week", "Expected In", "Expected Out", "Net", "Cumulative"]} rows={weeks.map(w => { run += w.in - w.out; return [<b style={{ fontSize: 11 }}>Week {w.w}</b>, <span style={{ color: G.mid, fontWeight: 600, fontSize: 11 }}>{fmt(w.in)}</span>, <span style={{ color: G.red, fontWeight: 600, fontSize: 11 }}>{fmt(w.out)}</span>, <b style={{ fontSize: 11, color: w.in - w.out >= 0 ? G.mid : G.red }}>{fmt(w.in - w.out)}</b>, <b style={{ fontSize: 11, color: run >= 0 ? G.dark : G.red }}>{fmt(run)}</b>]; })} />
      </Card>
    </div>
  );
};

// ── General ledger: journal derived from documents + trial balance + balance sheet ──
export const LedgerPage = ({ ctx }) => {
  const [view, setView] = useState("journal"); const [accounts] = useTable("bank_accounts", [ctx.dataVersion]), [txs] = useTable("bank_transactions", [ctx.dataVersion]);
  const fx = useFx(ctx), book = useMemo(() => bankBook({ accounts, transactions: txs, payments: ctx.payments, expenses: ctx.expenses, currency: CONFIG.currency, rateAt: fx.rateAt }), [accounts, txs, ctx.payments, ctx.expenses, fx]);
  const journal = useMemo(() => buildJournal({ invoices: ctx.invoices, purchases: ctx.purchases, payments: ctx.payments, expenses: ctx.expenses, returns: ctx.returns, variances: ctx.stock?.variances, customers: ctx.customers, vendors: ctx.vendors, accounts: book.valued, bank: book.typed, partyName: id => ctx.custMap[id]?.name || ctx.vendMap[id]?.name || id }), [ctx.invoices, ctx.payments, ctx.purchases, ctx.expenses, ctx.customers, ctx.vendors, ctx.returns, ctx.stock, book]); // eslint-disable-line
  const tb = useMemo(() => trialBalance(journal), [journal]);
  const bs = balanceSheet({ tb, stock: ctx.stock || {} });
  const printTb = () => openPrintable("Trial Balance", `<table><tr><th>Account</th><th class="r">Debit</th><th class="r">Credit</th><th class="r">Balance</th></tr>${tb.map(r => `<tr><td>${r.acc}</td><td class="r">${fmt(r.dr)}</td><td class="r">${fmt(r.cr)}</td><td class="r">${fmt(r.bal)}</td></tr>`).join("")}</table>`);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Toolbar>{[["journal", "Journal"], ["tb", "Trial Balance"], ["bs", "Balance Sheet"], ["coa", "Chart of Accounts"]].map(([k, l]) => <button key={k} onClick={() => setView(k)} style={{ padding: "6px 13px", borderRadius: 20, border: `1.5px solid ${view === k ? G.dark : G.border}`, background: view === k ? G.dark : G.bg, color: view === k ? G.white : G.ink, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>{l}</button>)}<div style={{ flex: 1 }} /><Btn sm v="secondary" onClick={printTb}>🖨 Print TB</Btn><Btn sm v="secondary" onClick={() => ctx.exportCsv("journal.csv", journal, [["date", "Date"], ["ref", "Ref"], ["desc", "Description"], ["dr", "Debit Account"], ["cr", "Credit Account"], ["amount", "Amount"]])}>⬇ Export Journal</Btn></Toolbar>
      {view === "journal" && <Card title={`Journal (auto-posted from ${journal.length} documents)`}><TblWrap compact heads={["Date", "Ref", "Description", "Debit", "Credit", "Amount"]} rows={journal.slice(0, 150).map(e => [<span style={{ fontSize: 10, color: G.muted }}>{e.date}</span>, <b style={{ fontSize: 11, color: G.dark }}>{e.ref}</b>, <span style={{ fontSize: 11 }}>{e.desc}</span>, <span style={{ fontSize: 10, fontWeight: 600, color: G.mid }}>{e.dr}</span>, <span style={{ fontSize: 10, fontWeight: 600, color: G.purple }}>{e.cr}</span>, <b style={{ fontSize: 11 }}>{fmt(e.amount)}</b>])} /></Card>}
      {view === "tb" && <Card title="Trial Balance"><TblWrap compact heads={["Account", "Debit", "Credit", "Balance"]} rows={[...tb.map(r => [<b style={{ fontSize: 11 }}>{r.acc}</b>, <span style={{ fontSize: 11 }}>{fmt(r.dr)}</span>, <span style={{ fontSize: 11 }}>{fmt(r.cr)}</span>, <b style={{ fontSize: 11, color: r.bal >= 0 ? G.dark : G.red }}>{r.bal < 0 ? `(${fmt(-r.bal)})` : fmt(r.bal)}</b>]), [<b>TOTAL</b>, <b>{fmt(tb.reduce((s, r) => s + r.dr, 0))}</b>, <b>{fmt(tb.reduce((s, r) => s + r.cr, 0))}</b>, <b style={{ color: G.mid }}>Balanced ✓</b>]]} /></Card>}
      {view === "bs" && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <Card title="Assets" color={G.mid}><div style={{ padding: 14, fontSize: 12 }}>{[["Cash & Bank", bs.cash], ["Accounts Receivable", bs.ar], ["Inventory (stock, on order and in production, at cost)", bs.inventory]].map(([l, v]) => <div key={l} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${G.pale}` }}><span>{l}</span><b>{fmt(v)}</b></div>)}<div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", fontWeight: 800 }}><span>Total Assets</span><span>{fmt(bs.assets)}</span></div></div></Card>
        <Card title="Liabilities & Equity" color={G.purple}><div style={{ padding: 14, fontSize: 12 }}>{[["Accounts Payable", bs.ap], ...(bs.tax ? [["Sales tax owed to the government (less what you can claim)", bs.tax]] : []), ["Opening Capital", bs.opening], ["Opening balances (owed to you, less owed by you)", bs.brought], ["Owner's money, loans and other bank entries", bs.funding], ["Opening stock and stock adjustments", bs.adjustments], ["Retained Earnings (period profit)", bs.profit]].map(([l, v]) => <div key={l} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: `1px solid ${G.pale}` }}><span>{l}</span><b style={{ color: v < 0 ? G.red : G.ink }}>{v < 0 ? `(${fmt(-v)})` : fmt(v)}</b></div>)}<div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", fontWeight: 800 }}><span>Total L + E</span><span>{fmt(bs.liabilitiesAndEquity)}</span></div><div style={{ fontSize: 10, color: G.muted, marginTop: 6 }}>Simplified statement: inventory is at average purchase cost, without labour, freight or duty (those are expenses). No depreciation or income tax.</div></div></Card>
      </div>}
      {view === "coa" && <Card title="Chart of Accounts"><TblWrap compact heads={["Code", "Account", "Type", "Normal Balance"]} rows={[["1000", "Cash & Bank", "Asset", "Debit"], ["1100", "Accounts Receivable", "Asset", "Debit"], ["1200", "Inventory", "Asset", "Debit"], ["1300", "Advances & Prepayments", "Asset", "Debit"], ["1500", "Fixed Assets", "Asset", "Debit"], ["2000", "Accounts Payable", "Liability", "Credit"], ["2100", "Sales Tax", "Liability", "Credit"], ["2200", "Accrued Salaries", "Liability", "Credit"], ["2500", "Bank Loan", "Liability", "Credit"], ["3000", "Owner's Capital", "Equity", "Credit"], ["3100", "Retained Earnings", "Equity", "Credit"], ["4000", "Sales Revenue", "Income", "Credit"], ["4100", "Other Income", "Income", "Credit"], ["5000", "Cost of Goods Sold", "Expense", "Debit"], ["5100", "Direct Costs", "Expense", "Debit"], ...listOf("expenseCats").map((c, i) => [`6${String(i).padStart(3, "0")}`, `Expense — ${c}`, "Expense", "Debit"])].map(r => [<b style={{ fontSize: 11, color: G.dark }}>{r[0]}</b>, <span style={{ fontSize: 11 }}>{r[1]}</span>, <Pill text={r[2]} />, <span style={{ fontSize: 10, color: G.muted }}>{r[3]}</span>])} /></Card>}
    </div>
  );
};

// ── Taxes charged and paid, from what each document recorded (lib/taxes.js) ──
export const TaxPage = ({ ctx }) => {
  const choices = periods(todayStr()), [key, setKey] = useState("month"), period = choices.find(p => p.key === key), on = taxesOn();
  const report = keep => taxReport({ invoices: ctx.invoices.filter(keep), purchases: ctx.purchases.filter(keep), returns: ctx.returns.filter(keep), estimate: CONFIG.taxRate });
  const r = report(within(period)), months = lastMonths(6).map(k => ({ k, ...report(d => monthKey(d.date) === k) }));
  const cell = v => <span style={{ fontSize: 11 }}>{fmt(v)}</span>, name = v => <b style={{ fontSize: 11 }}>{v}</b>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Toolbar><Sel aria-label="Period" value={key} onChange={e => setKey(e.target.value)} style={{ width: 210 }}>{choices.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</Sel><div style={{ flex: 1 }} /><Btn sm v="secondary" onClick={() => ctx.setTab("settings")}>⚙ Set up taxes</Btn></Toolbar>
      {(!on || r.estimated) && <div style={{ background: G.sky, borderRadius: 9, padding: "10px 14px", fontSize: 12, color: G.blue, fontWeight: 600 }}>{on ? "Some documents here are from before you set up your taxes. Their tax is estimated" : "You have not set up your taxes yet, so the tax below is estimated"} at {CONFIG.taxRate}%, as if prices already included it.</div>}
      <Grid cols={4} mb={0}><Stat l="Sales before tax" v={fmt(r.sales)} sub={r.exemptSales ? `${fmt(r.exemptSales)} without any tax` : undefined} /><Stat l="Tax charged to customers" v={fmt(r.charged)} c={G.red} /><Stat l="Tax to claim back" v={fmt(r.claimed)} c={G.mid} /><Stat l={r.due < 0 ? "Owed to you" : "Tax to pay"} v={fmt(Math.abs(r.due))} c={G.amber} /></Grid>
      <Card title={`Each tax · ${period.label}`} right={<Btn sm v="secondary" onClick={() => ctx.exportCsv("taxes.csv", r.rows, [["label", "Tax"], ["salesBase", "Sales"], ["charged", "Tax charged"], ["purchaseBase", "Purchases"], ["claimed", "To claim back"], ["notClaimed", "Cannot be claimed"], ["due", "To pay"]])}>⬇ Export</Btn>}>
        {r.rows.length ? <TblWrap compact heads={["Tax", "Sales", "Tax charged", "Purchases", "To claim back", "Cannot be claimed", "To pay"]} rows={r.rows.map(x => [name(x.label), cell(x.salesBase), cell(x.charged), cell(x.purchaseBase), cell(x.claimed), cell(x.notClaimed), name(fmt(x.due))])} /> : <div style={{ padding: 20, fontSize: 12, color: G.muted }}>No tax was recorded in this period.</div>}
      </Card>
      <Card title="Month by month">
        <TblWrap compact heads={["Month", "Sales before tax", "Tax charged", "Purchases before tax", "To claim back", "To pay"]} rows={months.map(m => [name(monthLabel(m.k)), cell(m.sales), cell(m.charged), cell(m.bought), cell(m.claimed), name(fmt(m.due))])} />
      </Card>
      <Card title="Good to know" color={G.muted}><div style={{ padding: 14, fontSize: 11, color: G.muted, lineHeight: 1.7 }}>When you pay this tax or get a refund, record it under Bank & Cash as "Tax paid or refunded". Tax withheld from payments and tax paid at customs are not part of this report. Ask your accountant what to file.</div></Card>
    </div>
  );
};

// ── Alerts / notification centre ──
export const AlertsPage = ({ ctx }) => {
  const [cheques] = useTable("cheques", [ctx.dataVersion]);
  const today = todayStr();
  const alerts = [];
  ctx.unpaidInv.filter(i => ageBand(ageDaysOf(i)) === 3).forEach(i => alerts.push({ sev: "high", t: `Invoice ${i.id} is ${ageDaysOf(i)} days overdue`, d: `${i.custName} · ${fmt(i.due)}`, tab: "invoices" }));
  ctx.unpaidInv.filter(i => ageBand(ageDaysOf(i)) === 2).forEach(i => alerts.push({ sev: "med", t: `Invoice ${i.id} overdue (${ageDaysOf(i)}d)`, d: `${i.custName} · ${fmt(i.due)}`, tab: "invoices" }));
  ctx.lowStock.forEach(p => alerts.push({ sev: p.stock === 0 ? "high" : "med", t: p.stock === 0 ? `Out of stock: ${p.pname}` : `Low stock: ${p.pname} (${p.stock} left, min ${p.minStock})`, d: "Reorder from vendor", tab: "inventory" }));
  cheques.filter(c => c.status === "Bounced").forEach(c => alerts.push({ sev: "high", t: `Cheque ${c.number} bounced`, d: `${c.party_name} · ${chequeMoney(c)}`, tab: "cheques" }));
  cheques.filter(c => c.status === "Pending" && c.due_date <= today).forEach(c => alerts.push({ sev: "med", t: `Cheque ${c.number} due for deposit`, d: `${c.party_name} · ${chequeMoney(c)} · due ${c.due_date}`, tab: "cheques" }));
  ctx.ap.filter(r => r.balance > 200000).forEach(r => alerts.push({ sev: "low", t: `Large payable to ${r.vendorName}`, d: fmt(r.balance), tab: "arap" }));
  ctx.customers.filter(c => c.credit_limit && (ctx.ar.find(r => r.custId === c.id)?.balance || 0) > c.credit_limit).forEach(c => alerts.push({ sev: "med", t: `${c.name} over credit limit`, d: `Limit ${fmt(c.credit_limit)} · owes ${fmt(ctx.ar.find(r => r.custId === c.id)?.balance)}`, tab: "customers" }));
  const sevC = { high: [G.red, G.pink], med: [G.amber, "#FFF4E5"], low: [G.blue, G.sky] };
  const order = { high: 0, med: 1, low: 2 };
  alerts.sort((a, b) => order[a.sev] - order[b.sev]);
  for (let i = alerts.length - 1; i >= 0; i--) if (!canOpen(CONFIG.tenant?.role || null, alerts[i].tab)) alerts.splice(i, 1);   // only alerts for screens this role can open
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Grid cols={3} mb={0}><Stat l="Critical" v={alerts.filter(a => a.sev === "high").length} c={G.red} /><Stat l="Warnings" v={alerts.filter(a => a.sev === "med").length} c={G.amber} /><Stat l="Info" v={alerts.filter(a => a.sev === "low").length} c={G.blue} /></Grid>
      <Card title={<span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Bell size={14} /> Notification Centre</span>}>
        {alerts.length === 0 && <div style={{ padding: 24, color: G.mid, fontWeight: 700, textAlign: "center" }}>🎉 No alerts — everything looks healthy</div>}
        {alerts.map((a, i) => <div key={i} onClick={() => ctx.setTab(a.tab)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 16px", borderBottom: `1px solid ${G.pale}`, cursor: "pointer" }}><div style={{ width: 30, height: 30, borderRadius: 8, background: sevC[a.sev][1], color: sevC[a.sev][0], display: "flex", alignItems: "center", justifyContent: "center" }}><AlertTriangle size={15} /></div><div style={{ flex: 1 }}><div style={{ fontSize: 12, fontWeight: 700, color: G.ink }}>{a.t}</div><div style={{ fontSize: 10, color: G.muted }}>{a.d}</div></div><span style={{ fontSize: 10, color: G.muted }}>Open →</span></div>)}
      </Card>
    </div>
  );
};

// ── Users & roles ──
export const UsersPage = ({ ctx }) => {
  const [users, reload] = useTable("users", [ctx.dataVersion]);
  const [modal, setModal] = useState(false); const [f, setF] = useState({ name: "", email: "", role: "Sales Executive" });
  const ROLES = [["Owner / Admin", "Full access · settings · users · all modules"], ["Accounts Manager", "Invoices, payments, bank, ledger, reports"], ["Sales Executive", "Customers, invoices, quotes · no purchase prices"], ["Store Keeper", "Inventory, purchases, returns"], ["Viewer (Auditor)", "Read-only across reports"]];
  const PERMS = ["Dashboard", "Customers", "Invoices", "Payments", "Purchases", "Inventory", "Bank", "Ledger", "Reports", "Settings"];
  const allowed = (role, p) => role.startsWith("Owner") ? true : role.startsWith("Accounts") ? !["Settings"].includes(p) : role.startsWith("Sales") ? ["Dashboard", "Customers", "Invoices", "Payments", "Reports"].includes(p) : role.startsWith("Store") ? ["Dashboard", "Inventory", "Purchases"].includes(p) : ["Dashboard", "Reports"].includes(p);
  const save = async () => { if (!f.name || !f.email.includes("@")) return ctx.notify("Enter name and a valid email", "err"); await sbPost("upsert", { table: "users", prefix: "U", label: "User", row: { ...f, status: "Invited", last_login: "", modules: "per role" } }); ctx.notify("✅ Invitation sent (demo)"); setModal(false); reload(); };
  const toggle = async u => { await sbPost("upsert", { table: "users", label: "User", row: { ...u, status: u.status === "Active" ? "Disabled" : "Active" } }); reload(); };
  if (CONFIG.tenant) return <Card title="Users & Roles"><div style={{ padding: 20, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}><div style={{ fontSize: 12, color: G.muted, maxWidth: 520, lineHeight: 1.6 }}>Real logins, invitations and roles (Staff, Accounts, Sales, Store keeper, Viewer, Admin) are managed under <b>Team</b>, together with a table of what each role can open.</div><Btn onClick={() => ctx.setTab("team")}>Open Team →</Btn></div></Card>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Toolbar><div style={{ flex: 1 }} />{CONFIG.tenant ? <Btn sm onClick={() => ctx.setTab("team")}>Invite real logins in Team →</Btn> : <Btn sm onClick={() => setModal(true)}>+ Invite User</Btn>}</Toolbar>
      <Card title="Team Members"><TblWrap compact heads={["Name", "Email", "Role", "Status", "Last Login", "Action"]} rows={users.map(u => [<b style={{ fontSize: 11 }}>{u.name}</b>, <span style={{ fontSize: 10, color: G.muted }}>{u.email}</span>, <Pill text={u.role} />, <Pill text={u.status} color={u.status === "Active" ? G.mid : G.amber} bg={u.status === "Active" ? G.pale : "#FFF4E5"} />, <span style={{ fontSize: 10, color: G.muted }}>{u.last_login ? new Date(u.last_login).toLocaleString() : "—"}</span>, <Btn sm v={u.status === "Active" ? "danger" : "success"} onClick={() => toggle(u)}>{u.status === "Active" ? "Disable" : "Enable"}</Btn>])} /></Card>
      <Card title="Role Permission Matrix" color={G.blue}><TblWrap compact heads={["Role", ...PERMS]} rows={ROLES.map(([r, d]) => [<div><b style={{ fontSize: 11 }}>{r}</b><div style={{ fontSize: 9, color: G.muted }}>{d}</div></div>, ...PERMS.map(p => <span style={{ fontSize: 13, color: allowed(r, p) ? G.mid : "#ccc" }}>{allowed(r, p) ? "✓" : "—"}</span>)])} /></Card>
      {modal && <Modal title="👤 Invite User" onClose={() => setModal(false)}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}><Inp label="Full Name" value={f.name} onChange={e => setF(p => ({ ...p, name: e.target.value }))} /><Inp label="Email" value={f.email} onChange={e => setF(p => ({ ...p, email: e.target.value }))} /><Sel label="Role" value={f.role} onChange={e => setF(p => ({ ...p, role: e.target.value }))}>{ROLES.map(([r]) => <option key={r}>{r}</option>)}</Sel><div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={() => setModal(false)}>Cancel</Btn><Btn onClick={save}>Send Invite</Btn></div></div></Modal>}
    </div>
  );
};

// ── Audit log ──
export const AuditPage = ({ ctx }) => {
  const [rows, setRows] = useState([]);
  useEffect(() => { sbPost("audit_log").then(setRows); }, [ctx.dataVersion]);
  const [q, setQ] = useState("");
  const fil = rows.filter(r => !q || `${r.user} ${r.action} ${r.detail}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <Toolbar><Search value={q} onChange={setQ} placeholder="Search activity…" /><Btn sm v="secondary" onClick={() => sbPost("audit_log").then(setRows)}>↻ Refresh</Btn><Btn sm v="secondary" onClick={() => ctx.exportCsv("audit_log.csv", fil, [["at", "Time"], ["user", "User"], ["action", "Action"], ["detail", "Detail"]])}>⬇ Export</Btn></Toolbar>
      <Card title={`Activity Log (${rows.length} events this session)`}>
        <TblWrap compact heads={["Time", "User", "Action", "Detail"]} rows={fil.map(r => [<span style={{ fontSize: 10, color: G.muted }}>{new Date(r.at).toLocaleString()}</span>, <span style={{ fontSize: 10, fontWeight: 600 }}>{r.user}</span>, <Pill text={r.action} />, <span style={{ fontSize: 11 }}>{r.detail}</span>])} />
      </Card>
    </div>
  );
};

export const SHARED_PAGES = { bank: BankPage, cheques: ChequesPage, cashflow: CashFlowPage, ledger: LedgerPage, tax: TaxPage, alerts: AlertsPage, users: UsersPage, audit: AuditPage };
