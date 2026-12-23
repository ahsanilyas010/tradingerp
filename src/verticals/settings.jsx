// Company Settings: the company profile, money settings, and the lists and limits each client can change (lib/settings.js).
import { useState } from "react";
import { G, Inp, Sel, Btn } from "../apt/AptCrm.jsx";
import { Card } from "./shared.jsx";
import { CONFIG, setCompany, setConfig, todayStr } from "../lib/config.js";
import { LISTS, listsOf, listOf, cleanSettings, cleanPrefix, validOverdue, overdueDays, invoicePrefix, fiscalMonth, fiscalYear, nextInvoiceId } from "../lib/settings.js";

const COMMON = ["PKR", "USD", "AED", "SAR", "GBP", "EUR"];
const CURRENCIES = [...COMMON, ...(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : []).filter(c => !COMMON.includes(c))];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const grid = min => ({ padding: 16, display: "grid", gridTemplateColumns: `repeat(auto-fit,minmax(${min}px,1fr))`, gap: 12 });
const note = { fontSize: 11, color: G.muted, lineHeight: 1.5 };
const allLists = edition => Object.fromEntries(listsOf(edition).map(name => [name, listOf(name).join("\n")]));

export const SettingsPage = ({ ctx }) => {
  const edition = CONFIG.vertical;
  const [c, setC] = useState({ ...CONFIG.company });
  const [cur, setCur] = useState(CONFIG.currency), [tax, setTax] = useState(CONFIG.taxRate);
  const [prefix, setPrefix] = useState(invoicePrefix()), [month, setMonth] = useState(fiscalMonth()), [days, setDays] = useState(overdueDays().map(String));
  const [lists, setLists] = useState(() => allLists(edition));
  const save = () => {
    const rate = Number(tax), overdue = days.map(Number);
    if (String(tax).trim() === "" || !(rate >= 0 && rate <= 100)) return ctx.notify("Enter a sales tax rate from 0 to 100", "err");
    if (!validOverdue(overdue)) return ctx.notify("Overdue days must be whole numbers, each higher than the one before", "err");
    const empty = Object.keys(lists).find(name => !lists[name].trim());
    if (empty) return ctx.notify(`"${LISTS[empty].label}" needs at least one entry`, "err");
    const settings = cleanSettings({ lists: Object.fromEntries(Object.entries(lists).map(([name, text]) => [name, text.split("\n")])), overdue, fiscalMonth: Number(month), invoicePrefix: prefix }, edition);
    setCompany(c); setConfig({ currency: cur, taxRate: rate, settings });
    setLists(allLists(edition)); setPrefix(invoicePrefix());
    ctx.bump(); ctx.notify(CONFIG.tenant ? "✅ Company settings saved" : "✅ Settings saved for this session");
  };
  const F = (k, label, ph) => <Inp label={label} value={c[k] || ""} placeholder={ph} onChange={e => setC(p => ({ ...p, [k]: e.target.value }))} />;
  const number = nextInvoiceId(ctx.invoices).split("-").pop(), year = fiscalYear(todayStr(), 0, Number(month));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 900 }}>
      <Card title="Company Profile (shown on invoices, PDFs and reports)" right={<Btn sm v="secondary" onClick={save}>💾 Save Settings</Btn>}><div style={grid(220)}>{F("name", "Company Name")}{F("tagline", "Tagline")}{F("address", "Address")}{F("phone", "Phone")}{F("email", "Email")}{F("ntn", "NTN")}{F("strn", "Sales Tax Reg. No.")}</div></Card>
      <Card title="Money and invoices" color={G.blue}><div style={grid(220)}>
        <div><Sel label="Currency" value={cur} onChange={e => setCur(e.target.value)}>{[...new Set([...CURRENCIES, cur])].map(x => <option key={x}>{x}</option>)}</Sel>{cur !== CONFIG.currency && <div style={{ ...note, color: G.amber, marginTop: 5 }}>Amounts already saved are not converted. They will only be shown as {cur}.</div>}</div>
        <Inp label="Sales Tax Rate (%)" type="number" min="0" max="100" value={tax} onChange={e => setTax(e.target.value)} />
        <div><Inp label="Invoice Prefix" aria-label="Invoice Prefix" value={prefix} maxLength={12} onChange={e => setPrefix(e.target.value)} /><div style={{ ...note, marginTop: 5 }}>Next invoice: <b>{cleanPrefix(prefix)}-{number}</b>. Earlier invoices keep their number.</div></div>
        <div><Sel label="Financial Year Starts In" value={month} onChange={e => setMonth(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Sel><div style={{ ...note, marginTop: 5 }}>This year: {year.from} to {year.to}. Used in the P&L report.</div></div>
      </div></Card>
      <Card title="Unpaid invoices" color={G.amber}><div style={grid(180)}>
        {["Caution after (days)", "Overdue after (days)", "Critical after (days)"].map((l, i) => <Inp key={l} label={l} aria-label={l} type="number" min="1" value={days[i]} onChange={e => setDays(d => d.map((x, k) => (k === i ? e.target.value : x)))} />)}
        <div style={{ ...note, gridColumn: "1/-1" }}>Counted from the invoice date. Overdue and critical invoices appear under Alerts.</div>
      </div></Card>
      <Card title="Your lists" color={G.mid}><div style={{ ...note, padding: "14px 16px 0" }}>These are the choices people get when they fill in a form. Write one per line, in the order you want. Entries already saved keep their old wording.</div>
        <div style={grid(240)}>{Object.keys(lists).map(name => { const own = LISTS[name].items(edition).join("\n"); return (
          <div key={name} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}><label htmlFor={`list-${name}`} style={{ fontSize: 11, fontWeight: 700, color: G.ink }}>{LISTS[name].label}</label>{lists[name] !== own && <button onClick={() => setLists(l => ({ ...l, [name]: own }))} style={{ border: "none", background: "none", color: G.blue, fontSize: 10, fontWeight: 700, cursor: "pointer", padding: 0 }}>Use original</button>}</div>
            <textarea id={`list-${name}`} rows={6} value={lists[name]} onChange={e => setLists(l => ({ ...l, [name]: e.target.value }))} style={{ border: `1.5px solid ${G.border}`, borderRadius: 8, padding: "8px 11px", fontSize: 13, lineHeight: 1.5, color: G.ink, background: G.bg, width: "100%", boxSizing: "border-box", resize: "vertical", fontFamily: "inherit" }} />
            {LISTS[name].keep && <div style={{ ...note, fontSize: 10 }}>{LISTS[name].keep.join(", ")} always stays on this list.</div>}
          </div>); })}</div>
      </Card>
      <Card title={CONFIG.tenant ? "Your workspace" : "Demo Data"} color={G.amber}><div style={{ padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ fontSize: 12, color: G.muted }}>{CONFIG.tenant ? <>Plan: <b>{CONFIG.tenant.plan}</b> · Status: <b>{CONFIG.tenant.status}</b>. Your data is saved automatically to your private workspace.</> : "All data in this demo is fictional and lives in your browser session. Nothing is sent to a server."}</div>
        <div style={{ display: "flex", gap: 8 }}>{!CONFIG.tenant && <Btn v="secondary" onClick={ctx.resetDemo}>↺ Reset demo data</Btn>}<Btn onClick={save}>💾 Save Settings</Btn></div>
      </div></Card>
      {!CONFIG.tenant && <Card title="Integrations (available in production)" color={G.muted}><div style={grid(180)}>{["WhatsApp invoice & reminders", "Google Sheets export", "FBR e-invoicing", "Bank statement import (CSV)", "Barcode scanner / label printer", "Rider mobile app", "Shopify / Daraz orders", "Email notifications"].map(x => <div key={x} style={{ background: G.pale, borderRadius: 8, padding: "9px 11px", fontSize: 11, fontWeight: 600, color: G.dark }}>🔌 {x}</div>)}</div></Card>}
    </div>
  );
};
