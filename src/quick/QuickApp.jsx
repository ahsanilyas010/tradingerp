// Quick entry: the screen the phone app opens on. A few large buttons, one short form each. Saving is instant: the
// entry is stored on the phone and sent in the background (sync.js), so a weak connection never holds anyone up.
import { useState, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { FileSignature, FileText, HandCoins, Package, Receipt, ChevronLeft, Plus, X, Check, Clock, TriangleAlert, Share2, LayoutDashboard, LogOut, Download, WifiOff } from "lucide-react";
import { CONFIG, fmtCur, setConfig } from "../lib/config.js";
import { rateNumber, rateText, rateUnit } from "../lib/currency.js";
import { suggestPrice } from "../lib/exportCalc.js";
import { applyTheme } from "../lib/theme.js";
import { readPrefs } from "../lib/prefs.js";
import { canDo, isReadOnly } from "../lib/access.js";
import { getVertical } from "../verticals/index.js";
import { AllCurrencies } from "../verticals/shared.jsx";
import { linkTo } from "../lib/router.js";
import { G } from "../apt/AptCrm.jsx";
import { KINDS, abroad, amountOf, blankEntry, bookedAmount, currencyOf, problemWith, shareText, totalsOf, withSeenTaxes } from "./entries.js";
import { addEntry, removeEntry, startSync } from "./sync.js";
import { readBook, readDraft, readOutbox, writeDraft } from "./store.js";
import { install, installWay, onInstallChange } from "./install.js";
import "./quick.css";

const ICONS = { quote: FileSignature, invoice: FileText, payment: HandCoins, stock: Package, expense: Receipt };
const HINTS = { quote: "Offer a price", invoice: "Bill a customer", payment: "Money in or out", stock: "Goods in or out", expense: "Money you spent" };
const EMPTY = { customers: [], vendors: [], products: [], categories: [] };

export default function QuickApp({ backend, ws, onSignOut }) {
  const prefs = readPrefs(ws.settings, ws.tenant.edition);
  useMemo(() => applyTheme(prefs.theme), [prefs.theme]);
  const vertical = useMemo(() => getVertical(ws.tenant.edition), [ws.tenant.edition]);
  const [book, setBook] = useState(() => { const b = readBook(ws); if (b) setConfig({ currency: b.currency }); return b; });
  const [rows, setRows] = useState(() => readOutbox(ws));
  const [net, setNet] = useState({ phase: "sending" });
  const [open, setOpen] = useState(null);          // { kind, data, replaces, currency }
  const [note, setNote] = useState("");
  const sync = useRef(null), who = useRef(ws); who.current = ws;
  const way = useSyncExternalStore(onInstallChange, installWay);

  useEffect(() => {
    document.title = "Quick entry · TradeDesk ERP";
    navigator.storage?.persist?.().catch(() => {});    // ask the phone not to clear unsent entries when space is low
    sync.current = startSync(backend, who.current, s => { if (s.book) setBook(s.book); setNet(s); setRows(readOutbox(who.current)); });
    return () => sync.current.stop();
  }, [backend, ws.tenant.id, ws.user.id, ws.role]);

  // The phone's Back button closes the form instead of leaving the app.
  useEffect(() => { const back = () => setOpen(null); window.addEventListener("popstate", back); return () => window.removeEventListener("popstate", back); }, []);
  const openForm = (kind, data, replaces, was) => {
    // The rate was for the currency the books had then.
    if (data?.currency && was && was !== book?.currency) data = { ...data, fx_rate: book?.rates?.[data.currency] || "" };
    window.history.pushState({ quick: kind }, ""); setNote(""); window.scrollTo(0, 0); setOpen({ kind, replaces, currency: book?.currency, data: data || readDraft(ws, kind) || blankEntry(kind) });
  };
  const closeForm = () => window.history.back();

  const kinds = isReadOnly(ws.role) ? [] : Object.keys(KINDS).filter(k => canDo(ws.role, KINDS[k].needs));
  const waiting = rows.filter(r => r.state === "waiting").length, problems = rows.filter(r => r.state === "problem");
  const save = data => {
    try { addEntry(ws, open.kind, data, open.replaces, open.currency); }
    catch { return "This phone has no space left to store the entry. Free some space, then save again."; }
    if (!open.replaces) writeDraft(ws, open.kind, null);
    setRows(readOutbox(ws)); setNote(`${KINDS[open.kind].label} saved`); closeForm(); sync.current.send();
  };
  const share = async e => {
    const text = shareText(e, e.ref, book?.company || CONFIG.company.name, n => fmtCur(n, currencyOf(e)));
    try { if (navigator.share) await navigator.share({ text }); else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener"); } catch { /* closed without sharing */ }
  };
  const leave = () => { if (!waiting || confirm(`${waiting} ${waiting === 1 ? "entry is" : "entries are"} not sent yet. They stay on this phone and are sent when you sign in here again. Sign out?`)) onSignOut(); };

  if (open) return <Form key={open.kind} {...open} book={book || EMPTY} ws={ws} word={vertical.customerWord} onSave={save} onClose={closeForm} />;
  return (
    <div className="qk">
      <header className="qk-top">
        <div><b>{book?.company || ws.tenant.name}</b><span>{ws.user.name}</span></div>
        <Status net={net} waiting={waiting} onRetry={() => sync.current.send()} />
      </header>
      <main>
        <h1>What do you want to record?</h1>
        {note && <p className="qk-note" role="status"><Check size={18} />{note}{waiting ? ". It will be sent as soon as there is a connection." : "."}</p>}
        {net.phase === "blocked" && <p className="qk-warn" role="alert"><TriangleAlert size={18} />Entries cannot be sent: {net.message}. They are kept on this phone.</p>}
        {!book && net.phase === "offline" && <p className="qk-warn"><WifiOff size={18} />Your customer and product lists load the first time you are online.</p>}
        {kinds.length ? <div className="qk-tiles">{kinds.map(k => { const Icon = ICONS[k]; return <button key={k} onClick={() => openForm(k)}><Icon size={26} /><b>{KINDS[k].label}</b><span>{readDraft(ws, k) ? "Continue your draft" : HINTS[k]}</span></button>; })}</div>
          : <p className="qk-warn">Your role can only view this workspace, so there is nothing to record here.</p>}
        {problems.length > 0 && <section><h2>Needs your attention</h2>{problems.map(e => <Entry key={e.id} e={e} onFix={() => openForm(e.kind, e.data, e.id, e.currency)} onDelete={() => { if (confirm("Delete this entry? It was never saved to your workspace.")) setRows(removeEntry(ws, e.id)); }} />)}</section>}
        {rows.length > problems.length && <section><h2>Recorded on this phone</h2>{rows.filter(e => e.state !== "problem").map(e => <Entry key={e.id} e={e} onShare={["quote", "invoice"].includes(e.kind) && e.ref ? () => share(e) : null} />)}</section>}
        {way === "button" && <button className="qk-install" onClick={install}><Download size={18} />Install TradeDesk on this device</button>}
        {way === "iphone" && <p className="qk-tip"><Share2 size={18} /><span>To install TradeDesk on this iPhone, open this page in Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>.</span></p>}
        <nav className="qk-links"><a {...linkTo("/app/dashboard")}><LayoutDashboard size={18} />Open full workspace</a><button onClick={leave}><LogOut size={18} />Sign out</button></nav>
      </main>
    </div>
  );
}

function Status({ net, waiting, onRetry }) {
  const [cls, text] = net.phase === "sending" ? ["busy", waiting ? "Sending…" : "Updating…"] : net.phase === "ready" && !waiting ? ["ok", "All saved"] : net.phase === "blocked" ? ["bad", "Not sent"] : [waiting ? "bad" : "busy", waiting ? `${waiting} waiting to send` : "Offline"];
  return <button className={`qk-status ${cls}`} onClick={onRetry} title="Try again now">{text}</button>;
}

function Entry({ e, onShare, onFix, onDelete }) {
  const d = e.data, Icon = ICONS[e.kind] || FileText, amount = amountOf(e), booked = bookedAmount(e);
  const what = e.kind === "stock" ? `${d.name}, ${d.qty} ${d.direction === "in" ? "in" : "out"}` : e.kind === "expense" ? d.category : d.party.name;
  const doc = e.ref && ["quote", "invoice"].includes(e.kind) ? e.ref : e.kind === "payment" ? (d.type === "Made" ? "Payment made" : "Payment received") : KINDS[e.kind]?.label;
  return <div className={`qk-entry ${e.state}`}>
    <Icon size={20} />
    <div><b>{what}</b><span>{doc}{booked != null && `, ${fmtCur(booked, e.currency)} at ${rateText(d.fx_rate, d.currency, e.currency)}`}</span>{e.state === "problem" && <em>{e.error}</em>}
      {onFix && <p><button onClick={onFix}>Correct it</button><button onClick={onDelete}>Delete</button></p>}</div>
    <div className="qk-right">{amount != null && <b>{fmtCur(amount, currencyOf(e))}</b>}<span>{e.state === "saved" ? <><Check size={13} />Saved</> : e.state === "waiting" ? <><Clock size={13} />Waiting</> : <><TriangleAlert size={13} />Not saved</>}</span></div>
    {onShare && <button className="qk-share" onClick={onShare} aria-label={`Share ${e.ref}`}><Share2 size={18} /></button>}
  </div>;
}

function Form({ kind, data, replaces, currency, book, ws, word, onSave, onClose }) {
  const [d, setD] = useState(data), [err, setErr] = useState("");
  const set = patch => { setErr(""); setD(p => ({ ...p, ...patch })); };
  // Kept on the phone while typing, so a call or a closed app does not lose it.
  const touched = useRef(false);
  useEffect(() => { if (touched.current && !replaces) writeDraft(ws, kind, d); touched.current = true; }, [d]); // eslint-disable-line
  const Icon = ICONS[kind], lines = kind === "quote" || kind === "invoice", full = lines ? withSeenTaxes(d, book) : d, w = word.toLowerCase();
  const submit = ev => { ev.preventDefault(); const p = problemWith(kind, d) || onSave(full); if (p) setErr(p); };
  // Money paid to suppliers abroad is settled in their currency on the vendor screens, not here.
  const canPay = kind === "payment" && canDo(ws.role, "finance") && ws.tenant.edition !== "exporter";
  const product = book.products.find(p => p.id === d.product_id);
  const base = currency || CONFIG.currency, fx = abroad(d, base), shown = fx.currency || base, sold = lines || (kind === "payment" && d.type !== "Made");
  const listPrice = (p, code, rate) => (!p?.price ? 0 : code === base ? p.price : rate > 0 ? suggestPrice(p.price / rate, code) : 0);
  // Prices follow the currency. Without a rate they start empty, because 2,800 rupees are not 2,800 dollars.
  const inCurrency = to => {
    if (to === shown) return {};
    const rate = to === base ? 1 : book.rates?.[to] || 0, from = fx.currency ? fx.rate : 1;
    const price = i => { const p = book.products.find(x => x.id === i.product_id), now = Number(i.rate); return !now ? i.rate : p && now === listPrice(p, shown, from) ? listPrice(p, to, rate) || "" : (from > 0 && rate > 0 && suggestPrice(now * from / rate, to)) || ""; };
    return { currency: to === base ? undefined : to, fx_rate: to === base ? undefined : rate || "", ...(lines ? { items: d.items.map(i => ({ ...i, rate: String(price(i)) })) } : {}) };
  };
  return (
    <form className="qk qk-form" onSubmit={submit} noValidate>
      <header className="qk-top"><button type="button" onClick={onClose} aria-label="Back"><ChevronLeft size={24} /></button><h1><Icon size={20} />{KINDS[kind].label}</h1></header>
      <main>
        {canPay && <Choice value={d.type} options={[["Received", "Money received"], ["Made", "Money paid"]]} onChange={type => set({ type, party: null, currency: undefined, fx_rate: undefined })} />}
        {(lines || kind === "payment") && (d.type === "Made"
          ? <Picker label="Vendor" value={d.party?.name} list={book.vendors} onPick={v => set({ party: { id: v.id, name: v.name } })} onClear={() => set({ party: null })} />
          : <Picker label={word} value={d.party?.name} list={book.customers} onPick={c => set({ party: { id: c.id, name: c.name }, ...(c.currency ? inCurrency(c.currency) : {}) })} onClear={() => set({ party: null })} addLabel={n => `Add “${n}” as a new ${w}`} onAdd={name => set({ party: { name, mobile: "" } })} />)}
        {d.party && !d.party.id && <label>Mobile number of the new {w} (optional)<input type="tel" value={d.party.mobile || ""} onChange={e => set({ party: { ...d.party, mobile: e.target.value } })} /></label>}
        {sold && <div className={!fx.currency || book.rates?.[fx.currency] ? "qk-two" : "qk-stack"}>
          <label>Currency<select aria-label="Currency" value={shown} onChange={e => set(inCurrency(e.target.value))}>{[...new Set([base, ...(book.currencies || []), shown])].map(c => <option key={c}>{c}</option>)}<optgroup label="Other currencies"><AllCurrencies not={[base, ...(book.currencies || []), shown]} /></optgroup></select></label>
          {fx.currency && <Rate key={fx.currency} code={fx.currency} base={base} rate={fx.rate} last={book.rates?.[fx.currency]} onChange={fx_rate => set({ fx_rate })} />}
        </div>}
        {lines && <Lines items={d.items} products={book.products} price={p => listPrice(p, shown, fx.rate)} money={n => fmtCur(n, shown)} free={!(kind === "quote" && ws.tenant.edition === "wholesale")} onChange={items => set({ items })} />}
        {kind === "stock" && <>
          <Choice value={d.direction} options={[["in", "Goods in"], ["out", "Goods out"]]} onChange={direction => set({ direction })} />
          <Picker label="Product" value={d.name} list={book.products.filter(p => p.stock != null)} detail={p => `${p.stock.toLocaleString()} ${p.unit}`} onPick={p => set({ product_id: p.id, name: p.name })} onClear={() => set({ product_id: "", name: "" })} />
          <label>Quantity{product?.unit ? ` (${product.unit})` : ""}<input inputMode="decimal" type="number" step="any" min="0" value={d.qty} onChange={e => set({ qty: e.target.value })} /></label>
          {product && Number(d.qty) > 0 && <p className="qk-after">Stock after this: <b>{(product.stock + (d.direction === "in" ? 1 : -1) * Number(d.qty)).toLocaleString()} {product.unit}</b></p>}
          <label>Reason (optional)<input value={d.reason} onChange={e => set({ reason: e.target.value })} placeholder={d.direction === "in" ? "Stock count, returned goods…" : "Damaged, sample, own use…"} /></label>
          <p className="qk-tip">Invoices and purchases already move stock. Use this only for other changes.</p>
        </>}
        {kind === "expense" && <label>What was it for?<select value={d.category} onChange={e => set({ category: e.target.value })}><option value="">Choose…</option>{(book.categories.length ? book.categories : ["Misc"]).map(c => <option key={c}>{c}</option>)}</select></label>}
        {(kind === "payment" || kind === "expense") && <label>Amount ({shown})<input className="qk-big" inputMode="decimal" type="number" step="any" min="0" value={d.amount} onChange={e => set({ amount: e.target.value })} placeholder="0" /></label>}
        {kind === "payment" && <Choice label="How was it paid?" value={d.method} options={(book.methods || ["Cash"]).map(m => [m, m])} onChange={method => set({ method })} />}
        {kind !== "stock" && <div className="qk-two"><label>Date<input type="date" value={d.date} onChange={e => set({ date: e.target.value })} /></label>
          {kind === "quote" && <label>Valid until<input type="date" value={d.valid_until} onChange={e => set({ valid_until: e.target.value })} /></label>}</div>}
        {kind !== "stock" && <label>Note (optional)<input value={d.notes} onChange={e => set({ notes: e.target.value })} /></label>}
      </main>
      <footer>{err && <p role="alert">{err}</p>}{lines && totalsOf(full, base).map(l => <div key={l.label} className={l.strong ? "" : "qk-sub"}><span>{l.label}</span><b>{fmtCur(l.value, shown)}</b></div>)}{fx.rate > 0 && <div className="qk-sub"><span>In your books, at {rateText(fx.rate, shown, base)}</span><b>{fmtCur(amountOf({ kind, data: full, currency: base }) * fx.rate, base)}</b></div>}<button type="submit">Save {KINDS[kind].label.toLowerCase()}</button></footer>
    </form>
  );
}

const Choice = ({ label, value, options, onChange }) => <fieldset className="qk-choice">{label && <legend>{label}</legend>}{options.map(([v, l]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</fieldset>;

// The rate of the day it is recorded, written the way people quote it: a weak currency per 1,000.
function Rate({ code, base, rate, last, onChange }) {
  const [unit, setUnit] = useState(rateUnit(rate)), [text, setText] = useState(rate ? rateNumber(rate, rateUnit(rate)) : "");
  const type = (t, u) => { setText(t); setUnit(u); onChange(Number(t) / u || ""); };
  return <label>{base} for {code} {last ? unit.toLocaleString() : ""}
    <span className="qk-rate">{!last && <select aria-label="Rate is for" value={unit} onChange={e => type(text, Number(e.target.value))}>{[1, 100, 1000, 1000000].map(u => <option key={u} value={u}>{u.toLocaleString()}</option>)}</select>}
      <input aria-label="Exchange rate" inputMode="decimal" type="number" step="any" min="0" value={text} onChange={e => type(e.target.value, unit)} placeholder="Rate" /></span>
    {last > 0 && rate > 0 && (rate > last * 1.4 || rate < last / 1.4) && <em>Very different from the last rate, {rateText(last, code, base)}</em>}
  </label>;
}

function Lines({ items, products, price, money, free, onChange }) {
  const set = (i, patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return <>
    {items.map((it, i) => <div className="qk-line" key={i}>
      <Picker label={items.length > 1 ? `Item ${i + 1}` : "Item"} value={it.name} list={products} detail={p => (price(p) || !p.price ? money(price(p)) : "")} onPick={p => set(i, { product_id: p.id, name: p.name, rate: it.rate || (price(p) ? String(price(p)) : "") })} onClear={() => set(i, { product_id: "", name: "", rate: "" })} addLabel={free ? n => `Use “${n}” (not a stock product)` : null} onAdd={name => set(i, { product_id: "", name })} />
      <div className="qk-two"><label>Quantity<input inputMode="decimal" type="number" step="any" min="0" value={it.qty} onChange={e => set(i, { qty: e.target.value })} /></label><label>Price of one<input inputMode="decimal" type="number" step="any" min="0" value={it.rate} onChange={e => set(i, { rate: e.target.value })} placeholder="0" /></label></div>
      {items.length > 1 && <button type="button" className="qk-remove" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}><X size={18} /></button>}
    </div>)}
    <button type="button" className="qk-add" onClick={() => onChange([...items, { product_id: "", name: "", qty: "1", rate: "" }])}><Plus size={18} />Add another item</button>
  </>;
}

// Type a few letters, tap the name.
function Picker({ label, value, list, detail, onPick, onClear, addLabel, onAdd }) {
  const [q, setQ] = useState(""), [on, setOn] = useState(false);
  if (value) return <div className="qk-pick"><span>{label}</span><button type="button" className="qk-picked" onClick={() => { onClear(); setQ(""); setOn(true); }} aria-label={`${label}: ${value}. Change`}><b>{value}</b><em>Change</em></button></div>;
  const text = q.trim(), words = text.toLowerCase().split(/\s+/), found = list.filter(x => words.every(w => `${x.name} ${x.mobile || ""}`.toLowerCase().includes(w)));
  const exact = found.some(x => x.name.toLowerCase() === text.toLowerCase());
  return <div className="qk-pick"><label>{label}<input value={q} onChange={e => { setQ(e.target.value); setOn(true); }} onFocus={() => setOn(true)} placeholder="Type to search" autoComplete="off" /></label>
    {on && <div className="qk-list">
      {found.slice(0, 8).map(x => <button type="button" key={x.id} onClick={() => { onPick(x); setOn(false); }}><b>{x.name}</b>{detail && <span>{detail(x)}</span>}</button>)}
      {found.length > 8 && <p>{found.length - 8} more. Keep typing to narrow the list.</p>}
      {addLabel && text && !exact && <button type="button" className="qk-new" onClick={() => { onAdd(text); setOn(false); }}><Plus size={16} />{addLabel(text)}</button>}
      {!found.length && !(addLabel && text) && <p>{list.length ? "Nothing matches." : addLabel ? "Type a name to add it." : "Nothing in this list yet."}</p>}
    </div>}
  </div>;
}
