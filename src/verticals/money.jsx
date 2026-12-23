// Exchange rates for every edition that trades abroad: today's rate of each currency, setting a rate, picking a currency
// for a document, and a converter. Rates are typed in by the client; every document keeps the rate it was saved with.
import { useMemo, useRef, useState } from "react";
import { G, Inp, Sel, Btn, TblWrap, todayStr } from "../apt/AptCrm.jsx";
import { Card, useTable, AllCurrencies } from "./shared.jsx";
import { getDb, sbPost } from "../data/mockApi.js";
import { CONFIG, fmtCur } from "../lib/config.js";
import { currencyName, rateUnit, rateNumber, rateText, inverseText } from "../lib/currency.js";
import { rateOn, historyOf, historyId, convert } from "../lib/exportCalc.js";
import { tradeCurrencies } from "../lib/settings.js";

/** Today's rates. `currency` and `rate` are the main foreign currency: the first on the client's list that has a rate. */
export function useFx(ctx) {
  const [rows, , loading] = useTable("fx_rates", [ctx.dataVersion]);
  const [history] = useTable("fx_history", [ctx.dataVersion]);
  const loaded = useRef(false); if (!loading) loaded.current = true;   // stays true while a change reloads, so an open form is not lost
  const base = CONFIG.currency, listed = tradeCurrencies();
  return useMemo(() => {
    const row = code => rows.find(r => r.code === code), rateOf = code => (code === base ? 1 : Number(row(code)?.rate) || 0);
    const codes = [...new Set([...listed, ...rows.map(r => r.code)])].filter(c => c && c !== base);
    const currency = codes.find(rateOf) || codes[0] || "USD";
    // A currency taken off the list keeps its history, because the books still need the rates of those days.
    const all = Object.fromEntries([...new Set([...codes, ...history.map(h => h.code)])].map(c => [c, historyOf(history, c)]));
    return {
      base, currency, codes, rate: rateOf(currency), prev: Number(row(currency)?.prev) || rateOf(currency), row, rateOf, ready: loaded.current,
      of: code => ({ currency: code, rate: rateOf(code) }), historyOf: code => all[code] || [], rateAt: (code, day) => (code === base ? 1 : rateOn(all[code], day, rateOf(code))),
      text: (code = currency, rate = rateOf(code)) => (rate ? rateText(rate, code, base) : `no ${code} rate yet`), inverse: (code = currency) => inverseText(rateOf(code), code, base),
    };
  }, [rows, history, base, listed.join(), loading]); // eslint-disable-line
}

export async function saveRate(fx, code, rate) {
  const old = fx.row(code);
  await sbPost("upsert", { table: "fx_rates", key: "code", label: "Exchange rate", row: { ...old, code, name: old?.name || currencyName(code), prev: old?.rate || rate, rate } });
  await sbPost("upsert", { table: "fx_history", label: "Exchange rate history", row: { id: historyId(code, todayStr()), code, date: todayStr(), rate } });
}
// The first document in a new currency also tells the workspace that currency's rate.
export const rememberRate = async (fx, code, rate) => { if (code !== fx.base && rate > 0 && !fx.rateOf(code)) await saveRate(fx, code, rate); };
// A slip of the decimal point would misprice everything booked afterwards.
const looksWrong = (old, rate) => old > 0 && (rate > old * 1.4 || rate < old / 1.4);

/** The currencies this client trades in, plus their own. With `all`, every other currency below them. */
export const CurrencySel = ({ fx, label = "Currency", value, onChange, all, ...rest }) => (
  <Sel label={label} aria-label={label || "Currency"} value={value} onChange={e => onChange(e.target.value)} {...rest}>{[...new Set([...fx.codes, fx.base, value].filter(Boolean))].map(c => <option key={c} value={c}>{c}</option>)}{all && <optgroup label="Other currencies"><AllCurrencies not={[...fx.codes, fx.base, value]} /></optgroup>}</Sel>
);

const UNITS = [1, 100, 1000, 1000000];
/** The rate on a form. Starts at today's rate and follows the chosen currency. Returns the rate and the field to show. */
export function useRateField(fx, code, { label = "Rate", initial } = {}) {
  const start = () => { const r = initial?.currency === code ? initial.rate : fx.rateOf(code), unit = rateUnit(r); return { code, unit, text: r ? rateNumber(r, unit) : "", exact: r, first: !r }; };
  const [typed, setTyped] = useState(null);
  const f = typed?.code === code ? typed : start();
  const clear = () => setTyped(null);   // for a form that opens again without leaving the page
  if (code === fx.base) return { rate: 1, field: null, clear };
  const set = patch => setTyped({ ...f, exact: null, ...patch });
  const text = `${label} (${fx.base} per ${code} ${f.unit.toLocaleString("en-PK")})`;
  return {
    rate: f.exact || Number(f.text) / f.unit || 0, clear,
    field: <div style={{ display: "flex", gap: 6, alignItems: "flex-end" }}>
      <Inp label={text} aria-label={label} type="number" step="any" min="0" value={f.text} placeholder="Enter the rate" onChange={e => set({ text: e.target.value })} style={{ flex: 1 }} />
      {f.first && <Sel aria-label="Rate is for" value={f.unit} onChange={e => set({ unit: Number(e.target.value) })} style={{ width: 92 }}>{UNITS.map(u => <option key={u} value={u}>per {u.toLocaleString("en-PK")}</option>)}</Sel>}
    </div>,
  };
}

const SetRate = ({ ctx, fx, code, onSaved }) => {
  const { rate, field } = useRateField({ ...fx, rateOf: () => 0 }, code, { label: `New ${code} rate` });
  const known = fx.rateOf(code), unit = rateUnit(known), [text, setText] = useState("");
  const save = async () => {
    const next = known ? Number(text) / unit : rate;
    if (!(next > 0)) return ctx.notify(`Enter how many ${fx.base} you pay for ${code} ${(known ? unit : 1).toLocaleString("en-PK")}`, "err");
    if (looksWrong(known, next) && !confirm(`${rateText(next, code, fx.base)} is very different from the last rate, ${fx.text(code)}. Save it?`)) return;
    await saveRate(fx, code, next); setText(""); ctx.notify(`✅ ${rateText(next, code, fx.base)}`); ctx.bump(); onSaved?.();
  };
  return <div style={{ display: "flex", gap: 6, alignItems: "flex-end" }}>
    {known ? <Inp aria-label={`New ${code} rate`} type="number" step="any" min="0" value={text} placeholder={rateNumber(known, unit)} onChange={e => setText(e.target.value)} style={{ width: 100 }} /> : field}
    <Btn sm onClick={save}>Set</Btn>
  </div>;
};

/** Shown where a page needs a rate that nobody has entered yet. */
export const NeedRate = ({ ctx, fx, code = fx.currency }) => (
  <div style={{ background: "#FFF4E5", border: `1px solid ${G.border}`, borderRadius: 9, padding: "10px 14px", marginBottom: 12, display: "flex", gap: 14, alignItems: "flex-end", flexWrap: "wrap" }}>
    <div style={{ flex: "1 1 260px", fontSize: 12, color: G.ink, lineHeight: 1.5 }}><b>Enter today's rate for {currencyName(code)} ({code}).</b><br />Your books are kept in {fx.base}. The currencies you trade in are under Company Settings.</div>
    <SetRate ctx={ctx} fx={fx} code={code} />
  </div>
);

/** Every currency with its rate. `extra` adds a column, e.g. what is still open in that currency. */
export const RatesCard = ({ ctx, fx, extra }) => {
  const [adding, setAdding] = useState("");
  const codes = adding && !fx.codes.includes(adding) ? [...fx.codes, adding] : fx.codes, listed = tradeCurrencies();
  const remove = async code => { const held = getDb().bank_accounts.find(a => a.currency === code); if (held) return ctx.notify(`${held.name} holds ${code}, so its rate is needed`, "err"); if (!confirm(`Remove ${code}? Documents already saved keep their own rate.`)) return; await sbPost("remove", { table: "fx_rates", id: code, key: "code", label: "Exchange rate" }); ctx.notify(`✅ ${code} removed`); ctx.bump(); };
  return (
    <Card title={`Today's rates in ${fx.base}`} right={<Sel aria-label="Add a currency" value="" onChange={e => setAdding(e.target.value)} style={{ width: 180 }}><option value="">+ Add a currency</option><AllCurrencies not={[fx.base, ...codes]} /></Sel>}>
      <TblWrap compact heads={["Currency", "Rate", "Change", ...(extra ? [extra.head] : []), "New rate", ""]} rows={codes.map(code => { const rate = fx.rateOf(code), prev = Number(fx.row(code)?.prev) || rate, ch = prev ? (rate - prev) / prev * 100 : 0; return [
        <div><b style={{ fontSize: 12 }}>{code}</b><div style={{ fontSize: 9, color: G.muted }}>{currencyName(code)}</div></div>,
        rate ? <div style={{ whiteSpace: "nowrap" }}><b style={{ fontSize: 11, color: G.dark }}>{fx.text(code)}</b><div style={{ fontSize: 9, color: G.muted }}>{fx.inverse(code)}</div></div> : <span style={{ fontSize: 11, color: G.amber, fontWeight: 700 }}>No rate yet</span>,
        <span style={{ fontSize: 10, fontWeight: 700, color: Math.abs(ch) < 0.005 ? G.muted : ch > 0 ? G.red : G.mid }}>{rate ? `${ch > 0 ? "▲" : ch < 0 ? "▼" : ""} ${Math.abs(ch).toFixed(2)}%` : "—"}</span>,
        ...(extra ? [extra.cell(code)] : []),
        <SetRate key={`${code}-${rate > 0}`} ctx={ctx} fx={fx} code={code} onSaved={() => setAdding("")} />,
        rate && !listed.includes(code) ? <Btn sm v="ghost" title={`Remove ${code}`} onClick={() => remove(code)}>✕</Btn> : null,
      ]; })} />
      <div style={{ padding: "8px 14px", fontSize: 10, color: G.muted }}>You enter the rates yourself. New documents use today's rate; documents already saved keep the rate they were booked at.</div>
    </Card>
  );
};

export const Converter = ({ fx, from: first = fx.currency }) => {
  const [amt, setAmt] = useState("1000"), [from, setFrom] = useState(first), [to, setTo] = useState(fx.base);
  const known = fx.rateOf(from) && fx.rateOf(to), out = known ? convert(amt, from, to, fx.rateOf) : 0;
  return (
    <Card title="Converter" color={G.blue}><div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr auto 1fr", gap: 8, alignItems: "end" }}>
        <Inp label="Amount" aria-label="Amount to convert" type="number" value={amt} onChange={e => setAmt(e.target.value)} />
        <CurrencySel fx={fx} label="From" value={from} onChange={setFrom} />
        <Btn v="secondary" title="Swap" onClick={() => { setFrom(to); setTo(from); }}>⇄</Btn>
        <CurrencySel fx={fx} label="To" value={to} onChange={setTo} />
      </div>
      <div style={{ background: G.pale, borderRadius: 10, padding: 16, textAlign: "center" }}>
        <div style={{ fontSize: 11, color: G.muted, fontWeight: 700 }}>{fmtCur(amt, from)} =</div>
        <div data-testid="fx-result" style={{ fontSize: 26, fontWeight: 800, color: G.dark }}>{known ? fmtCur(out, to) : "Enter the rate first"}</div>
        {known && from !== to ? <div style={{ fontSize: 10, color: G.muted, marginTop: 2 }}>at {rateText(fx.rateOf(from) / fx.rateOf(to), from, to)}</div> : null}
      </div>
    </div></Card>
  );
};
