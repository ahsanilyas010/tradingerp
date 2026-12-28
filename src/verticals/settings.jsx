// Company Settings: the company profile, money settings, and the lists and limits each client can change (lib/settings.js).
import { useState } from "react";
import { G, Inp, Sel, Btn } from "../apt/AptCrm.jsx";
import { Card, AllCurrencies } from "./shared.jsx";
import { ClearSamples } from "../settings/ClearSamples.jsx";
import { CONFIG, fmt, setCompany, setConfig, todayStr } from "../lib/config.js";
import { sbPost, getDb } from "../data/mockApi.js";
import { currencyName, currencyUse } from "../lib/currency.js";
import { COUNTRY_NAMES } from "../lib/countries.js";
import { cleanTaxes, KINDS, newTax, pricesInclude, SIDES, splitLine } from "../lib/taxes.js";
import { TAX_NUMBERS, taxNumberLabel, importCharges, COUNTRIES, country, LISTS, listsOf, listOf, originalList, cleanSettings, cleanPrefix, validOverdue, overdueDays, invoicePrefix, fiscalMonth, fiscalYear, nextInvoiceId } from "../lib/settings.js";
import { costing } from "../data/stockRules.js";
import { cleanSteps, FLOWS, flowsOf, stepsOf } from "../lib/flows.js";
import { cleanRates, ratesNow, withRates } from "../lib/commission.js";
import { FlowEditor } from "./flowEditor.jsx";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const grid = min => ({ padding: 16, display: "grid", gridTemplateColumns: `repeat(auto-fit,minmax(${min}px,1fr))`, gap: 12 });
const note = { fontSize: 11, color: G.muted, lineHeight: 1.5 };
const allLists = edition => Object.fromEntries(listsOf(edition).map(name => [name, listOf(name).join("\n")]));

const countriesOf = edition => Object.keys(COUNTRIES).filter(k => COUNTRIES[k].editions[edition]);
// The places that belong to each country.
const PLACES = { sourceCountry: ["shippingPoints"], homeCountry: ["arrivalCities", "deliveryCities", "arrivalPorts"] };

// A new currency for the books, only while nothing has been recorded in the old one. Rates were quoted in the old
// currency, so they go. Accounts and vendors that were in it follow along.
async function moveToCurrency(from, to) {
  const db = getDb();
  for (const [table, key] of [["fx_rates", "code"], ["fx_history", "id"]]) for (const row of [...(db[table] || [])]) await sbPost("remove", { table, id: row[key], key, label: "Exchange rate" });
  for (const [table, label] of [["bank_accounts", "Bank account"], ["vendors", "Vendor"]]) for (const row of (db[table] || []).filter(x => x.currency === from)) await sbPost("upsert", { table, label, row: { ...row, currency: to } });
}
const counted = rows => rows.slice(0, 3).map(x => `${x.count.toLocaleString()} ${x.label}`).join(", ") + (rows.length > 3 ? " and more" : "");

// Currencies are picked, not typed. The first one is the main one.
const CurrencyList = ({ id, value, onChange, base }) => {
  const codes = value.split("\n").filter(Boolean), chip = { display: "inline-flex", alignItems: "center", gap: 6, border: `1.5px solid ${G.border}`, borderRadius: 14, padding: "4px 10px", fontSize: 12, fontWeight: 700, color: G.ink }, link = { border: "none", background: "none", cursor: "pointer", padding: 0, fontSize: 11, color: G.blue, fontWeight: 700 };
  return <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{codes.map((c, i) => <span key={c} title={currencyName(c)} style={{ ...chip, background: i ? G.bg : G.pale }}>{c}{i ? <button type="button" style={link} title={`Make ${c} the main one`} onClick={() => onChange([c, ...codes.filter(x => x !== c)].join("\n"))}>↑</button> : <span style={{ fontSize: 9, color: G.muted }}>main</span>}<button type="button" style={{ ...link, color: G.red }} aria-label={`Remove ${c}`} onClick={() => onChange(codes.filter(x => x !== c).join("\n"))}>✕</button></span>)}</div>
    <Sel id={id} aria-label="Add a currency you trade in" value="" onChange={e => e.target.value && onChange([...codes, e.target.value].join("\n"))}><option value="">+ Add a currency</option><AllCurrencies not={[base, ...codes]} /></Sel>
    <div style={{ ...note, fontSize: 10 }}>Every currency in the world is here. You enter the rates yourself.</div>
  </div>;
};

const check = { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: G.ink, cursor: "pointer" };
// One tax (or customs charge) per row. `customs` leaves out what only matters on invoices and purchases.
const TaxRows = ({ rows, onChange, customs }) => {
  const set = (i, patch) => onChange(rows.map((t, k) => (k === i ? { ...t, ...patch } : t))), what = customs ? "charge" : "tax";
  return <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
    {rows.map((t, i) => <div key={t.id} style={{ border: `1.5px solid ${G.border}`, borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10, alignItems: "end" }}>
        <Inp label="Name" aria-label={`Name of ${what} ${i + 1}`} value={t.name} maxLength={40} placeholder={customs ? "Customs duty" : "VAT, GST, Sales tax…"} onChange={e => set(i, { name: e.target.value })} />
        <Inp label={t.kind === "unit" ? "Amount per unit" : "Rate (%)"} aria-label={`Rate of ${what} ${i + 1}`} type="number" min="0" step="any" value={t.rate} onChange={e => set(i, { rate: e.target.value })} />
        <Sel label="Worked out as" value={t.kind} onChange={e => set(i, { kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{customs && k === "percent" ? "% of the value on arrival" : l}</option>)}</Sel>
        {!customs && <Sel label="Used on" value={t.on} onChange={e => set(i, { on: e.target.value })}>{Object.entries(SIDES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Sel>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center" }}>
        {!customs && <label style={check}><input type="checkbox" checked={t.auto} onChange={e => set(i, { auto: e.target.checked })} /> Put it on new documents by itself</label>}
        {i > 0 && t.kind === "percent" && <label style={check}><input type="checkbox" checked={t.compound} onChange={e => set(i, { compound: e.target.checked })} /> Also charged on the {customs ? "charges" : "taxes"} above it</label>}
        {!customs && t.on !== "sales" && <label style={check}><input type="checkbox" checked={t.claim} onChange={e => set(i, { claim: e.target.checked })} /> You can claim it back on purchases</label>}
        <button type="button" onClick={() => onChange(rows.filter((_, k) => k !== i))} style={{ marginLeft: "auto", border: "none", background: "none", color: G.red, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>Remove</button>
      </div>
    </div>)}
    <div><Btn sm v="ghost" onClick={() => onChange([...rows, newTax(`tax-${Date.now().toString(36)}`)])}>+ Add a {what}</Btn></div>
  </div>;
};
const TAX_STEPS = [["sales", "salesPrices", "Your selling prices"], ["purchases", "purchasePrices", "The prices you type on purchases"]];
// What 1,000 becomes, so the choice is clear before it is saved.
const example = (rows, side, included) => {
  const taxes = (cleanTaxes(rows) || []).filter(t => t.auto && (t.on === "both" || t.on === side)), x = splitLine(1000, 1, taxes, included);
  return `Example: 1 item at ${fmt(1000)} comes to ${fmt(x.gross)}, of which ${fmt(x.gross - x.net)} is tax.`;
};

export const SettingsPage = ({ ctx }) => {
  const edition = CONFIG.vertical;
  const [c, setC] = useState({ ...CONFIG.company });
  const [cur, setCur] = useState(CONFIG.currency), [tax, setTax] = useState(CONFIG.taxRate);
  const [prefix, setPrefix] = useState(invoicePrefix()), [month, setMonth] = useState(fiscalMonth()), [days, setDays] = useState(overdueDays().map(String));
  const [lists, setLists] = useState(() => allLists(edition));
  const [how, setHow] = useState(costing()), [flows, setFlows] = useState(() => Object.fromEntries(flowsOf(edition).map(f => [f, stepsOf(f).map(({ id, name }) => ({ id, name }))])));
  const [earn, setEarn] = useState(ratesNow);
  const [places, setPlaces] = useState(() => Object.fromEntries(countriesOf(edition).map(k => [k, country(k)])));
  // Null until the client sets taxes up. Then every new document records its taxes.
  const [taxes, setTaxes] = useState(CONFIG.settings.taxes || null), [included, setIncluded] = useState({ sales: pricesInclude("sales"), purchases: pricesInclude("purchases") });
  const [charges, setCharges] = useState(importCharges), [numbers, setNumbers] = useState(() => Object.fromEntries(Object.keys(TAX_NUMBERS).map(k => [k, taxNumberLabel(k)])));
  const use = currencyUse(getDb());
  const setCountry = (k, name) => {
    setPlaces(p => ({ ...p, [k]: name }));
    // The cities and ports that came with the software are in the old country.
    setLists(l => ({ ...l, ...Object.fromEntries(PLACES[k].filter(n => l[n] != null && l[n] === originalList(n, edition).join("\n")).map(n => [n, ""])) }));
  };
  const save = async () => {
    const rate = Number(tax), overdue = days.map(Number);
    if (String(tax).trim() === "" || !(rate >= 0 && rate <= 100)) return ctx.notify("Enter a sales tax rate from 0 to 100", "err");
    for (const [rows, what] of [[taxes || [], "tax"], [edition === "importer" ? charges : [], "customs charge"]]) {
      if (rows.length !== cleanTaxes(rows).length) return ctx.notify(`Every ${what} needs a name and a rate of 0 or more`, "err");
      if (new Set(rows.map(t => t.name.trim().toLowerCase())).size !== rows.length) return ctx.notify(`Two rows for a ${what} have the same name`, "err");
    }
    if (!validOverdue(overdue)) return ctx.notify("Overdue days must be whole numbers, each higher than the one before", "err");
    const empty = Object.keys(lists).find(name => !lists[name].trim());
    if (empty) return ctx.notify(`"${LISTS[empty].label}" needs at least one entry`, "err");
    const wrong = Object.keys(flows).find(f => cleanSteps(f, flows[f]) === null);
    if (wrong) return ctx.notify(`Check the steps of your ${FLOWS[wrong].label.toLowerCase()}`, "err");
    const rates = edition === "distribution" ? cleanRates(earn) : null;
    if (edition === "distribution" && !rates) return ctx.notify("Every rider commission amount must be 0 or more", "err");
    const old = CONFIG.currency;
    if (cur !== old && currencyUse(getDb()).locked) return ctx.notify(`The books already have entries in ${old}, so the currency can no longer change`, "err");
    if (cur !== old && use.prices.length && !confirm(`Keep your books in ${cur}?\n\nThe amounts in ${counted(use.prices)} are not converted. They will count as ${cur}, so check them afterwards.`)) return;
    const settings = cleanSettings({ ...CONFIG.settings, costing: how, flows, ...(rates ? { riderRates: withRates(rates) } : {}), lists: Object.fromEntries(Object.entries(lists).map(([name, text]) => [name, text.split("\n")])), overdue, fiscalMonth: Number(month), invoicePrefix: prefix, ...places, ...numbers, ...(taxes ? { taxes, salesPricesIncludeTax: included.sales, purchasePricesIncludeTax: included.purchases } : {}), importCharges: charges }, edition);
    setCompany(c); setConfig({ currency: cur, taxRate: rate, settings });
    if (cur !== old) await moveToCurrency(old, cur);
    setLists(allLists(edition)); setPrefix(invoicePrefix()); setEarn(ratesNow());
    ctx.bump(); ctx.notify(CONFIG.tenant ? "✅ Company settings saved" : "✅ Settings saved for this session");
  };
  const F = (k, label, ph) => <Inp label={label} value={c[k] || ""} placeholder={ph} onChange={e => setC(p => ({ ...p, [k]: e.target.value }))} />;
  const number = nextInvoiceId(ctx.invoices).split("-").pop(), year = fiscalYear(todayStr(), 0, Number(month));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 900 }}>
      <ClearSamples ctx={ctx} />
      <Card title="Company Profile (shown on invoices, PDFs and reports)" right={<Btn sm v="secondary" onClick={save}>💾 Save Settings</Btn>}><div style={grid(220)}>{F("name", "Company Name")}{F("tagline", "Tagline")}{F("address", "Address")}{F("phone", "Phone")}{F("email", "Email")}{F("ntn", numbers.taxNumberLabel || "Tax number")}{F("strn", numbers.salesTaxNumberLabel || "Sales tax number")}{[["taxNumberLabel", "Your tax number is called"], ["salesTaxNumberLabel", "Your sales tax number is called"]].map(([k, l]) => <Inp key={k} label={l} value={numbers[k]} maxLength={40} onChange={e => setNumbers(n => ({ ...n, [k]: e.target.value }))} />)}</div></Card>
      <Card title="Money and invoices" color={G.blue}><div style={grid(220)}>
        <div><Sel label="Your currency (for your books and reports)" aria-label="Currency" value={cur} disabled={use.locked} onChange={e => setCur(e.target.value)}><AllCurrencies /></Sel><div style={{ ...note, marginTop: 5 }}>{use.locked ? <>Fixed, because entries are already recorded in {CONFIG.currency}: {counted(use.documents)}. Changing it would misstate them.</> : <>You can change this until the first entry is recorded in it.</>}</div></div>
        <div><Inp label="Invoice Prefix" aria-label="Invoice Prefix" value={prefix} maxLength={12} onChange={e => setPrefix(e.target.value)} /><div style={{ ...note, marginTop: 5 }}>Next invoice: <b>{cleanPrefix(prefix)}-{number}</b>. Earlier invoices keep their number.</div></div>
        <div><Sel label="Financial Year Starts In" value={month} onChange={e => setMonth(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Sel><div style={{ ...note, marginTop: 5 }}>This year: {year.from} to {year.to}. Used in the P&L report.</div></div>
      </div></Card>
      <Card title="Taxes" color={G.purple}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        {taxes ? <>
          <div style={note}>Add every tax you charge or pay, under your own names. A rate of 0 is for zero-rated goods. For exempt goods, choose "Exempt" on the product. Documents you already saved keep the tax they were issued with.</div>
          <TaxRows rows={taxes} onChange={setTaxes} />
          {taxes.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(260px,1fr))", gap: 12 }}>{TAX_STEPS.map(([side, id, label]) => <div key={id}><Sel label={label} aria-label={label} value={included[side] ? "in" : "out"} onChange={e => setIncluded(p => ({ ...p, [side]: e.target.value === "in" }))}><option value="out">Without tax: it is added on top</option><option value="in">Tax is already included</option></Sel><div style={{ ...note, marginTop: 5 }}>{example(taxes, side, included[side])}</div></div>)}</div>}
          {!CONFIG.settings.taxes && <div style={note}>Not switched on until you save. <button type="button" onClick={() => setTaxes(null)} style={{ border: "none", background: "none", padding: 0, color: G.blue, fontWeight: 700, fontSize: 11, cursor: "pointer" }}>Cancel</button></div>}
        </> : <>
          <div style={note}>Your documents do not record any tax yet. The Taxes page only estimates it, as if your prices included {tax || 0}%. Set up your own taxes to put them on invoices, purchases and quotations.</div>
          <div style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap" }}><Btn onClick={() => setTaxes([{ ...newTax("tax-1"), name: "Sales Tax", rate: tax }])}>Set up my taxes</Btn><div style={{ width: 200 }}><Inp label="Rate for the estimate (%)" type="number" min="0" max="100" value={tax} onChange={e => setTax(e.target.value)} /></div></div>
        </>}
      </div></Card>
      {edition === "importer" && <Card title="Customs charges" color={G.purple}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}><div style={note}>What customs charges when a shipment arrives. New shipments start with these; shipments already saved keep their amounts.</div><TaxRows customs rows={charges} onChange={setCharges} /></div></Card>}
      {edition !== "services" && <Card title="Cost of your stock" color={G.dark}><div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        {[["average", "Average cost", "Every unit costs the average of what you paid. The usual choice."], ["fifo", "First in, first out (FIFO)", "The goods you bought first are sold first, each at the price you paid for it."], ["standard", "Standard cost", "Every unit costs the cost price you enter for the product. Paying more or less than that is shown under cost of sales."]].map(([id, name, text]) =>
          <label key={id} style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}><input type="radio" name="costing" checked={how === id} onChange={() => setHow(id)} style={{ marginTop: 3 }} /><span><b style={{ fontSize: 13, color: G.ink }}>{name}</b><div style={note}>{text}</div></span></label>)}
        {how !== costing() && <div style={{ ...note, color: G.amber, fontWeight: 700 }}>This applies from the moment you save. Sales, profit and stock value up to now stay as they are. Ask your accountant first, because tax rules may limit changes.</div>}
      </div></Card>}
      {Object.keys(flows).map(f => <FlowEditor key={f} flow={f} steps={flows[f]} onChange={s => setFlows(x => ({ ...x, [f]: s }))} />)}
      {edition === "distribution" && <Card title="Rider commission" color={G.dark}><div style={grid(180)}>
        {[["first", "A store's first order"], ["large", "A large repeat order"], ["small", "Any other repeat order"], ["from", "A repeat order is large from"]].map(([k, l]) => <Inp key={k} label={`${l} (${cur})`} aria-label={l} type="number" min="0" value={earn[k]} onChange={e => setEarn(x => ({ ...x, [k]: e.target.value }))} />)}
        <div style={{ ...note, gridColumn: "1/-1" }}>Counts for orders placed after you save. Earlier orders keep what they earned.</div>
      </div></Card>}
      <Card title="Unpaid invoices" color={G.amber}><div style={grid(180)}>
        {["Caution after (days)", "Overdue after (days)", "Critical after (days)"].map((l, i) => <Inp key={l} label={l} aria-label={l} type="number" min="1" value={days[i]} onChange={e => setDays(d => d.map((x, k) => (k === i ? e.target.value : x)))} />)}
        <div style={{ ...note, gridColumn: "1/-1" }}>Counted from the invoice date. Overdue and critical invoices appear under Alerts.</div>
      </div></Card>
      {Object.keys(places).length > 0 && <Card title="Your trade route" color={G.purple}><div style={grid(220)}>
        {Object.keys(places).map(k => <Sel key={k} label={COUNTRIES[k].label} aria-label={COUNTRIES[k].label} value={places[k]} onChange={e => setCountry(k, e.target.value)}>{[...new Set([places[k], ...COUNTRY_NAMES])].map(x => <option key={x}>{x}</option>)}</Sel>)}
        <div style={{ ...note, gridColumn: "1/-1" }}>After a change of country, enter your own cities and ports in the lists below.</div>
      </div></Card>}
      <Card title="Your lists" color={G.mid}><div style={{ ...note, padding: "14px 16px 0" }}>These are the choices people get when they fill in a form. Write one per line, in the order you want. Entries already saved keep their old wording.</div>
        <div style={grid(240)}>{Object.keys(lists).map(name => { const own = originalList(name, edition).join("\n"); return (
          <div key={name} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}><label htmlFor={`list-${name}`} style={{ fontSize: 11, fontWeight: 700, color: G.ink }}>{LISTS[name].label}</label>{lists[name] !== own && <button onClick={() => setLists(l => ({ ...l, [name]: own }))} style={{ border: "none", background: "none", color: G.blue, fontSize: 10, fontWeight: 700, cursor: "pointer", padding: 0 }}>Use original</button>}</div>
            {LISTS[name].currency ? <CurrencyList id={`list-${name}`} base={cur} value={lists[name]} onChange={v => setLists(l => ({ ...l, [name]: v }))} /> : <textarea id={`list-${name}`} rows={6} value={lists[name]} onChange={e => setLists(l => ({ ...l, [name]: e.target.value }))} style={{ border: `1.5px solid ${G.border}`, borderRadius: 8, padding: "8px 11px", fontSize: 13, lineHeight: 1.5, color: G.ink, background: G.bg, width: "100%", boxSizing: "border-box", resize: "vertical", fontFamily: "inherit" }}/>}
            {LISTS[name].keep && <div style={{ ...note, fontSize: 10 }}>{LISTS[name].keep.join(", ")} always stays on this list.</div>}
          </div>); })}</div>
      </Card>
      <Card title={CONFIG.tenant ? "Your workspace" : "Demo Data"} color={G.amber}><div style={{ padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ fontSize: 12, color: G.muted }}>{CONFIG.tenant ? <>Plan: <b>{CONFIG.tenant.plan}</b> · Status: <b>{CONFIG.tenant.status}</b>. Your data is saved automatically to your private workspace.</> : "All data in this demo is fictional and lives in your browser session. Nothing is sent to a server."}</div>
        <div style={{ display: "flex", gap: 8 }}>{!CONFIG.tenant && <Btn v="secondary" onClick={ctx.resetDemo}>↺ Reset demo data</Btn>}<Btn onClick={save}>💾 Save Settings</Btn></div>
      </div></Card>
      {!CONFIG.tenant && <Card title="Integrations (available in production)" color={G.muted}><div style={grid(180)}>{["WhatsApp invoice & reminders", "Google Sheets export", "Tax authority e-invoicing", "Bank statement import (CSV)", "Barcode scanner / label printer", "Rider mobile app", "Shopify orders", "Email notifications"].map(x => <div key={x} style={{ background: G.pale, borderRadius: 8, padding: "9px 11px", fontSize: 11, fontWeight: 600, color: G.dark }}>🔌 {x}</div>)}</div></Card>}
    </div>
  );
};
