// Wholesale edition: quotations, sales orders, price lists, credit control.
import { useState } from "react";
import { G, Inp, Sel, Btn, Kpi, Modal, TblWrap, todayStr, validNum } from "../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill, SPill, useTable } from "./shared.jsx";
import { sbPost } from "../data/mockApi.js";
import { CONFIG, fmt, fmtCur, dayStr, roundMoney } from "../lib/config.js";
import { esc, openPrintable, printTotals } from "../lib/invoiceDoc.js";
import { TaxPick, TaxTotals, linesTaxed } from "../apt/TaxFields.jsx";
import { InvMoney, useDocCurrency } from "../apt/ForeignMoney.jsx";
import { carryTaxes, docAsIssued, invoiceSums } from "../data/taxDocs.js";
import { celebrate } from "../ui/motion.jsx";
import { Quote, PackageCheck, ShieldAlert, Tags } from "lucide-react";
import { isDone, isFinished, nextStep, stepFilters, stepName, stepsOf, taken } from "../lib/flows.js";
import { isWorld, nextInvoiceId, startWith } from "../lib/settings.js";

// Older workspaces keep the word they know.
const placeWord = () => (isWorld() ? "Warehouse" : "Godown");

const FLOW = "sales_order";

// eslint-disable-next-line no-unused-vars
const asTyped = ({ typed, ...i }) => ({ ...i, qty: +i.qty || 0, rate: +i.rate || 0 });   // `typed` is only for the form (exportCalc.js)
const NEW_LINES = [{ product_id: "", product_name: "", qty: 10, rate: 0 }];
// Reusable line-item editor used by quotes and sales orders
const LinesEditor = ({ ctx, items, setItems, money }) => {
  const set = (i, k, v) => setItems(p => { const n = [...p]; n[i] = { ...n[i], [k]: v }; if (k === "product_id") { const pr = ctx.prodMap[v]; delete n[i].tax_ids; if (pr) n[i] = { ...money.priced(n[i], pr), product_name: pr.name }; } return n; });
  return <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    {items.map((it, i) => <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 0.7fr 1fr 1fr auto", gap: 8, alignItems: "end" }}><Sel value={it.product_id} onChange={e => set(i, "product_id", e.target.value)}><option value="">— Product —</option>{ctx.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</Sel><Inp type="number" value={it.qty} onChange={e => set(i, "qty", e.target.value)} placeholder="Qty" /><Inp type="number" value={it.rate} onChange={e => set(i, "rate", e.target.value)} placeholder="Rate" /><div style={{ background: G.pale, borderRadius: 8, padding: "8px 10px", fontSize: 12, fontWeight: 700 }}>{fmtCur((+it.qty || 0) * (+it.rate || 0), money.currency)}</div><button onClick={() => setItems(p => p.filter((_, j) => j !== i))} style={{ background: G.pink, border: "none", borderRadius: 7, padding: "8px 9px", cursor: "pointer", color: G.red, fontWeight: 800 }}>✕</button>{linesTaxed() && <TaxPick side="sales" productId={it.product_id} value={it.tax_ids} onChange={v => set(i, "tax_ids", v)} />}</div>)}
    <div><Btn sm v="ghost" onClick={() => setItems(p => [...p, { product_id: "", product_name: "", qty: 10, rate: 0 }])}>+ Line</Btn></div>
  </div>;
};
const docHtml = (title, d, extra = "") => `<p><b>${esc(d.cust_name)}</b> · Date ${esc(d.date)}${d.valid_until ? ` · Valid until ${esc(d.valid_until)}` : ""}${d.delivery_date ? ` · Delivery ${esc(d.delivery_date)}` : ""}</p><table><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr>${d.items.map(i => `<tr><td>${esc(i.product_name)}</td><td class="r">${esc(i.qty)}</td><td class="r">${fmtCur(i.rate, d.shown_in)}</td><td class="r">${fmtCur(i.qty * i.rate, d.shown_in)}</td></tr>`).join("")}${printTotals(d, d.items, 3)}</table>${extra}`;

export const QuotesPage = ({ ctx }) => {
  const [rows, reload] = useTable("quotes", [ctx.dataVersion]); const [q, setQ] = useState(""); const [add, setAdd] = useState(false); const [view, setView] = useState(null);
  const [f, setF] = useState({ cust_id: "", date: todayStr(), valid_until: dayStr(Date.now() + 14 * 864e5), notes: "" }); const [items, setItems] = useState(NEW_LINES);
  const fil = rows.filter(r => !q || `${r.id} ${r.cust_name}`.toLowerCase().includes(q.toLowerCase()));
  const money = useDocCurrency(ctx, { date: f.date, setItems }), sums = invoiceSums(items.map(asTyped), { currency: money.currency, rate: money.rate || 1 }), doc = docAsIssued(sums), total = sums.total;
  const save = async () => { if (!f.cust_id || items.some(i => !i.product_id)) return ctx.notify("Select buyer and products", "err"); if (!(money.rate > 0)) return ctx.notify(`Enter the exchange rate for ${money.currency}`, "err"); const c = ctx.custMap[f.cust_id]; await sbPost("upsert", { table: "quotes", prefix: "QT", label: "Quotation", row: { ...f, cust_name: c?.name, ...sums, status: "Draft" } }); await money.remember(); money.reset(); ctx.notify("✅ Quotation saved"); setAdd(false); setF(p => ({ ...p, cust_id: "" })); setItems(NEW_LINES); reload(); };
  const setStatus = async (r, status) => { await sbPost("upsert", { table: "quotes", label: "Quotation", row: { ...r, status } }); reload(); if (view) setView({ ...r, status }); };
  // Only the wholesale edition has sales orders. Everywhere else an accepted quotation becomes an invoice.
  const orders = ctx.vertical.key === "wholesale";
  const convert = async r => {
    if (!orders) {
      if (!ctx.custMap[r.cust_id]) return ctx.notify(`${r.cust_name} is no longer in your customer list`, "err");
      const id = nextInvoiceId(ctx.invoices);
      await sbPost("upsert_invoice", { invoice: { id, date: todayStr(), cust_id: r.cust_id, cust_name: r.cust_name, status: "Unpaid", pay_terms: startWith("payTerms", "COD"), created_by: ctx.user.email, notes: `From ${r.id}`, ...carryTaxes(r, r.items.map(i => ({ product_id: ctx.prodMap[i.product_id] ? i.product_id : "", product_name: i.product_name, qty: i.qty, rate: i.rate, total: roundMoney(i.qty * i.rate), notes: "" })), money.rateToInvoice(r))  } });
      await setStatus(r, "Accepted"); await ctx.loadData(true); ctx.notify(`✅ ${r.id} is now invoice ${id}`); setView(null); ctx.setTab("invoices"); return;
    }
    await sbPost("upsert", { table: "sales_orders", prefix: "SO", label: "Sales order", row: { date: todayStr(), cust_id: r.cust_id, cust_name: r.cust_name, status: "Confirmed", ...carryTaxes(r, r.items, money.rateToInvoice(r)), delivery_date: dayStr(Date.now() + 3 * 864e5), godown: CONFIG.tenant ? "" : "Warehouse A", quote_id: r.id } }); await setStatus(r, "Accepted"); ctx.notify(`✅ ${r.id} converted to sales order`); setView(null); ctx.setTab("sales-orders"); };
  const byS = s => rows.filter(r => r.status === s);
  return (
    <div>
      <Toolbar><Search value={q} onChange={setQ} placeholder="Search quotations…" /><Btn sm onClick={() => setAdd(true)}>+ New Quotation</Btn><Btn sm v="secondary" onClick={() => ctx.exportCsv("quotes.csv", rows, [["id", "Quote"], ["date", "Date"], ["cust_name", "Buyer"], ["total", "Total"], ["currency", "Foreign currency"], ["total_fc", "Total in it"], ["status", "Status"], ["valid_until", "Valid Until"]])}>⬇ Export</Btn></Toolbar>
      <Grid cols={4}><Stat l="Open Quotes" v={byS("Sent").length + byS("Draft").length} c={G.blue} sub={fmt([...byS("Sent"), ...byS("Draft")].reduce((s, r) => s + r.total, 0))} /><Stat l="Accepted" v={byS("Accepted").length} c={G.mid} sub={fmt(byS("Accepted").reduce((s, r) => s + r.total, 0))} /><Stat l="Win Rate" v={`${Math.round(byS("Accepted").length / Math.max(1, byS("Accepted").length + byS("Rejected").length + byS("Expired").length) * 100)}%`} c={G.amber} /><Stat l="Expired / Rejected" v={byS("Expired").length + byS("Rejected").length} c={G.red} /></Grid>
      <Card title="Quotations"><TblWrap compact heads={["Quote", "Date", "Buyer", "Items", "Total", "Valid Until", "Status", "Actions"]} rows={fil.map(r => [<b style={{ fontSize: 11, color: G.dark }}>{r.id}</b>, <span style={{ fontSize: 10, color: G.muted }}>{r.date}</span>, <span style={{ fontSize: 11, fontWeight: 600 }}>{r.cust_name}</span>, <span style={{ fontSize: 11 }}>{r.items.length}</span>, <b style={{ fontSize: 11 }}><InvMoney inv={r} /></b>, <span style={{ fontSize: 10, color: r.valid_until < todayStr() && ["Sent", "Draft"].includes(r.status) ? G.red : G.muted }}>{r.valid_until}</span>, <SPill s={r.status} />, <div style={{ display: "flex", gap: 4 }}><Btn sm v="ghost" onClick={() => setView(r)}>View</Btn>{r.status === "Draft" && <Btn sm v="secondary" onClick={() => setStatus(r, "Sent")}>Send</Btn>}{r.status === "Sent" && <Btn sm v="success" onClick={() => convert(r)}>{orders ? "→ Order" : "→ Invoice"}</Btn>}</div>])} /></Card>
      {view && <Modal title={`📄 ${view.id} — ${view.cust_name}`} onClose={() => setView(null)} wide><TblWrap compact heads={["Item", "Qty", "Rate", "Amount"]} rows={docAsIssued(view).items.map(i => [<span style={{ fontSize: 11 }}>{i.product_name}</span>, <span style={{ fontSize: 11 }}>{i.qty}</span>, <span style={{ fontSize: 11 }}>{fmtCur(i.rate, docAsIssued(view).shown_in)}</span>, <b style={{ fontSize: 11 }}>{fmtCur(i.qty * i.rate, docAsIssued(view).shown_in)}</b>])} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12 }}><TaxTotals doc={docAsIssued(view)} /><div style={{ display: "flex", gap: 8 }}><Btn v="secondary" onClick={() => openPrintable(`Quotation ${view.id}`, docHtml("Quotation", docAsIssued(view), "<p class='muted'>Prices valid until the date shown. Subject to stock availability.</p>"))}>🖨 Print</Btn>{["Sent", "Draft"].includes(view.status) && <Btn v="danger" onClick={() => setStatus(view, "Rejected")}>Mark Lost</Btn>}{["Sent", "Draft"].includes(view.status) && <Btn v="success" onClick={() => convert(view)}>{orders ? "✓ Accept → Sales Order" : "✓ Accept → Invoice"}</Btn>}</div></div></Modal>}
      {add && <Modal title="📝 New Quotation" onClose={() => setAdd(false)} wide><div style={{ display: "flex", flexDirection: "column", gap: 12 }}><div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 10 }}><Sel label="Buyer" value={f.cust_id} onChange={e => { setF(p => ({ ...p, cust_id: e.target.value })); money.pickFor(e.target.value); }}><option value="">— Select —</option>{ctx.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel><Inp label="Date" type="date" value={f.date} onChange={e => setF(p => ({ ...p, date: e.target.value }))} /><Inp label="Valid Until" type="date" value={f.valid_until} onChange={e => setF(p => ({ ...p, valid_until: e.target.value }))} />{money.fields(doc.total)}</div><LinesEditor ctx={ctx} items={items} setItems={setItems} money={money} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><TaxTotals doc={doc} /><div style={{ display: "flex", gap: 8 }}><Btn v="secondary" onClick={() => setAdd(false)}>Cancel</Btn><Btn onClick={save}>💾 Save Quotation</Btn></div></div></div></Modal>}
    </div>
  );
};

const SalesOrdersPage = ({ ctx }) => {
  const [rows, reload] = useTable("sales_orders", [ctx.dataVersion]); const [q, setQ] = useState(""); const [st, setSt] = useState("All"); const [add, setAdd] = useState(false); const [view, setView] = useState(null);
  const [f, setF] = useState({ cust_id: "", date: todayStr(), delivery_date: dayStr(Date.now() + 3 * 864e5), godown: CONFIG.tenant ? "" : "Warehouse A" }); const [items, setItems] = useState(NEW_LINES);
  const fil = rows.filter(r => (st === "All" || r.status === st) && (!q || `${r.id} ${r.cust_name}`.toLowerCase().includes(q.toLowerCase())));
  const money = useDocCurrency(ctx, { date: f.date, setItems }), sums = invoiceSums(items.map(asTyped), { currency: money.currency, rate: money.rate || 1 }), doc = docAsIssued(sums), total = sums.total;
  const creditOk = cid => { const c = ctx.custMap[cid]; const bal = ctx.ar.find(r => r.custId === cid)?.balance || 0; return !c?.credit_limit || bal + total <= c.credit_limit; };
  const save = async () => { if (!f.cust_id || items.some(i => !i.product_id)) return ctx.notify("Select buyer and products", "err"); if (!(money.rate > 0)) return ctx.notify(`Enter the exchange rate for ${money.currency}`, "err"); if (!creditOk(f.cust_id)) { if (!confirm("This order exceeds the buyer's credit limit. Create anyway (requires approval)?")) return; } const c = ctx.custMap[f.cust_id]; await sbPost("upsert", { table: "sales_orders", prefix: "SO", label: "Sales order", row: { ...f, cust_name: c?.name, ...sums, status: "Confirmed" } }); await money.remember(); money.reset(); ctx.notify("✅ Sales order created"); setAdd(false); setF(p => ({ ...p, cust_id: "" })); setItems(NEW_LINES); reload(); };
  const advance = async r => {
    const step = nextStep(FLOW, r); if (!step) return;
    let more = {};
    if (step.does === "stock_out") {
      const short = r.items.filter(i => (ctx.prodMap[i.product_id]?.currentStock || 0) < i.qty);
      if (short.length && !confirm(`Not enough stock of ${short.map(i => i.product_name).join(", ")}. Go on anyway?`)) return;
      const items = []; for (const i of r.items) items.push({ ...i, unit_cost: (await sbPost("adjust_stock", { pid: i.product_id, delta: -i.qty, invoice_id: r.invoice_id, sale: true })).unit_cost });
      more = { items };
    }
    if (step.does === "invoice") {
      const id = nextInvoiceId(ctx.invoices); more = { invoice_id: id };
      // The order itself takes the goods out of stock, so the invoice does not.
      await sbPost("upsert_invoice", { invoice: { id, date: todayStr(), cust_id: r.cust_id, cust_name: r.cust_name, status: "Unpaid", pay_terms: "NET 15", created_by: ctx.user.email, notes: `From ${r.id}`, moves_stock: false, ...carryTaxes(r, r.items.map(i => ({ product_id: i.product_id, product_name: i.product_name, qty: i.qty, rate: i.rate, unit_cost: i.unit_cost, total: roundMoney(i.qty * i.rate), notes: "" })), money.rateToInvoice(r)) } });
    }
    await sbPost("upsert", { table: "sales_orders", label: "Sales order", row: { ...r, ...more, ...taken(FLOW, r, step) } });
    if (step.does === "invoice") { ctx.notify(`🧾 ${more.invoice_id} created from ${r.id}`); celebrate(); } else ctx.notify(`✅ ${r.id} → ${step.name}`);
    if (step.does) await ctx.loadData(true);
    reload(); setView(null);
  };
  const open = rows.filter(r => !isFinished(FLOW, r));
  return (
    <div>
      <Toolbar><Search value={q} onChange={setQ} placeholder="Search orders…" />{[{ id: "All", name: "All" }, ...stepFilters(FLOW, rows)].map(({ id: s, name }) => <button key={s} onClick={() => setSt(s)} style={{ padding: "5px 11px", borderRadius: 20, border: `1.5px solid ${st === s ? G.dark : G.border}`, background: st === s ? G.dark : G.bg, color: st === s ? G.white : G.ink, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{name}</button>)}<Btn sm onClick={() => setAdd(true)}>+ New Order</Btn></Toolbar>
      <Grid cols={4}><Stat l="Open Orders" v={open.length} c={G.blue} sub={fmt(open.reduce((s, r) => s + r.total, 0))} /><Stat l="Not started" v={rows.filter(r => r.status === "Confirmed").length} c={G.amber} /><Stat l="Left stock, not finished" v={open.filter(r => isDone(FLOW, r, "stock_out")).length} c={G.purple} /><Stat l="Left stock, not invoiced" v={rows.filter(r => isDone(FLOW, r, "stock_out") && !isDone(FLOW, r, "invoice")).length} c={G.red} /></Grid>
      <Card title="Sales Orders"><TblWrap compact heads={["Order", "Date", "Buyer", placeWord(), "Total", "Delivery", "Status", "Actions"]} rows={fil.map(r => [<b style={{ fontSize: 11, color: G.dark }}>{r.id}</b>, <span style={{ fontSize: 10, color: G.muted }}>{r.date}</span>, <span style={{ fontSize: 11, fontWeight: 600 }}>{r.cust_name}</span>, <span style={{ fontSize: 10 }}>{r.godown}</span>, <b style={{ fontSize: 11 }}><InvMoney inv={r} /></b>, <span style={{ fontSize: 10, color: G.muted }}>{r.delivery_date}</span>, <SPill s={r.status} text={stepName(FLOW, r.status, r)} />, <div style={{ display: "flex", gap: 4 }}><Btn sm v="ghost" onClick={() => setView(r)}>View</Btn>{nextStep(FLOW, r) && <Btn sm v="success" onClick={() => advance(r)}>→ {nextStep(FLOW, r).name}</Btn>}{r.invoice_id && <Pill text={r.invoice_id} color={G.mid} bg={G.pale} />}</div>])} /></Card>
      {view && <Modal title={`📦 ${view.id} — ${view.cust_name}`} onClose={() => setView(null)} wide><TblWrap compact heads={["Item", "Qty", "Rate", "Amount", "In Stock"]} rows={docAsIssued(view).items.map(i => [<span style={{ fontSize: 11 }}>{i.product_name}</span>, <span style={{ fontSize: 11 }}>{i.qty}</span>, <span style={{ fontSize: 11 }}>{fmtCur(i.rate, docAsIssued(view).shown_in)}</span>, <b style={{ fontSize: 11 }}>{fmtCur(i.qty * i.rate, docAsIssued(view).shown_in)}</b>, <span style={{ fontSize: 11, color: (ctx.prodMap[i.product_id]?.currentStock || 0) < i.qty ? G.red : G.mid, fontWeight: 700 }}>{ctx.prodMap[i.product_id]?.currentStock ?? "—"}</span>])} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12 }}><TaxTotals doc={docAsIssued(view)} /><div style={{ display: "flex", gap: 8 }}><Btn v="secondary" onClick={() => openPrintable(`${!isDone(FLOW, view, "stock_out") ? "Pick List" : "Delivery Challan"} ${view.id}`, docHtml("Order", docAsIssued(view), `<p class='muted'>${placeWord()}: ${esc(view.godown)} · Received by: ____________________  Signature: ____________</p>`))}>🖨 {!isDone(FLOW, view, "stock_out") ? "Pick List" : "Delivery Challan"}</Btn>{nextStep(FLOW, view) && <Btn v="success" onClick={() => advance(view)}>→ {nextStep(FLOW, view).name}</Btn>}</div></div></Modal>}
      {add && <Modal title="📦 New Sales Order" onClose={() => setAdd(false)} wide><div style={{ display: "flex", flexDirection: "column", gap: 12 }}><div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 10 }}><Sel label="Buyer" value={f.cust_id} onChange={e => { setF(p => ({ ...p, cust_id: e.target.value })); money.pickFor(e.target.value); }}><option value="">— Select —</option>{ctx.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Sel><Inp label="Order Date" type="date" value={f.date} onChange={e => setF(p => ({ ...p, date: e.target.value }))} /><Inp label="Delivery" type="date" value={f.delivery_date} onChange={e => setF(p => ({ ...p, delivery_date: e.target.value }))} /><Inp label={placeWord()} value={f.godown} onChange={e => setF(p => ({ ...p, godown: e.target.value }))} />{money.fields(doc.total)}</div>{f.cust_id && <div style={{ background: creditOk(f.cust_id) ? G.pale : G.pink, borderRadius: 8, padding: "8px 12px", fontSize: 11, fontWeight: 700, color: creditOk(f.cust_id) ? G.mid : G.red }}>Credit limit {fmt(ctx.custMap[f.cust_id]?.credit_limit)} · outstanding {fmt(ctx.ar.find(r => r.custId === f.cust_id)?.balance || 0)} · this order {fmt(total)} {creditOk(f.cust_id) ? "✓ within limit" : "⚠ exceeds limit — approval needed"}</div>}<LinesEditor ctx={ctx} items={items} setItems={setItems} money={money} /><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><TaxTotals doc={doc} /><div style={{ display: "flex", gap: 8 }}><Btn v="secondary" onClick={() => setAdd(false)}>Cancel</Btn><Btn onClick={save}>💾 Confirm Order</Btn></div></div></div></Modal>}
    </div>
  );
};

const PriceListsPage = ({ ctx }) => {
  const [lists, reload] = useTable("price_lists", [ctx.dataVersion]); const [edit, setEdit] = useState({});
  const save = async l => { const v = Number(edit[l.id]); if (isNaN(v)) return; await sbPost("upsert", { table: "price_lists", label: "Price list", row: { ...l, markup: v } }); ctx.notify(`✅ ${l.name} markup set to ${v}%`); setEdit(p => ({ ...p, [l.id]: "" })); reload(); };
  const add = async () => { const name = prompt("Name of the price list, for example Dealers")?.trim(); if (!name) return; if (lists.some(l => l.name.toLowerCase() === name.toLowerCase())) return ctx.notify(`${name} already exists`, "err"); await sbPost("upsert", { table: "price_lists", prefix: "PL", label: "Price list", row: { name, markup: 0 } }); ctx.notify("✅ Price list added, now set its percentage"); reload(); };
  const print = () => openPrintable("Price List", `<table><tr><th>Product</th><th class="r">Base</th>${lists.map(l => `<th class="r">${l.name}</th>`).join("")}</tr>${ctx.products.map(p => `<tr><td>${p.name}</td><td class="r">${fmt(p.tradePrice)}</td>${lists.map(l => `<td class="r">${fmt(p.tradePrice * (1 + l.markup / 100))}</td>`).join("")}</tr>`).join("")}</table>`);
  return (
    <div>
      <Toolbar><div style={{ flex: 1 }} /><Btn sm v="secondary" onClick={add}>+ Add Price List</Btn><Btn sm onClick={print}>🖨 Print Price List</Btn></Toolbar>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12, marginBottom: 14 }}>{lists.map(l => <div key={l.id} style={{ background: G.card, borderRadius: 11, padding: 14, boxShadow: "0 2px 10px rgba(15,59,76,0.07)", borderTop: `3px solid ${G.purple}` }}><div style={{ fontWeight: 800, fontSize: 13 }}>{l.name}</div><div style={{ fontSize: 22, fontWeight: 800, color: G.dark, margin: "4px 0" }}>+{l.markup}%</div><div style={{ display: "flex", gap: 6 }}><input value={edit[l.id] || ""} onChange={e => setEdit(p => ({ ...p, [l.id]: e.target.value }))} placeholder="new %" style={{ width: 70, border: `1px solid ${G.border}`, borderRadius: 6, padding: "4px 6px", fontSize: 11 }} /><Btn sm onClick={() => save(l)}>Set</Btn></div></div>)}</div>
      <Card title="Price Matrix (base = trade price)"><TblWrap compact heads={["Product", "Category", "Cost", "Base", ...lists.map(l => l.name), "Stock"]} rows={ctx.products.map(p => [<span style={{ fontSize: 11, fontWeight: 600 }}>{p.name}</span>, <Pill text={p.category} />, <span style={{ fontSize: 10, color: G.muted }}>{p.cost ? fmt(p.cost) : "—"}</span>, <b style={{ fontSize: 11 }}>{fmt(p.tradePrice)}</b>, ...lists.map(l => <span key={l.id} style={{ fontSize: 11, color: G.dark }}>{fmt(p.tradePrice * (1 + l.markup / 100))}</span>), <span style={{ fontSize: 11, color: p.currentStock <= 0 ? G.red : G.ink }}>{p.currentStock}</span>])} /></Card>
    </div>
  );
};

const CreditPage = ({ ctx }) => {
  const [edit, setEdit] = useState({});
  const rows = ctx.customers.map(c => { const bal = ctx.ar.find(r => r.custId === c.id)?.balance || 0; const lim = c.credit_limit || 0; const oldest = ctx.invoices.filter(i => i.custId === c.id && (i.status === "Unpaid" || i.status === "Partial")).map(i => Math.floor((Date.now() - new Date(i.date)) / 864e5)); return { ...c, bal, lim, util: lim ? bal / lim : 0, oldest: oldest.length ? Math.max(...oldest) : 0 }; }).sort((a, b) => b.util - a.util);
  const over = rows.filter(r => r.util > 1), near = rows.filter(r => r.util > 0.8 && r.util <= 1);
  const setLimit = async c => { const v = Number(edit[c.id]); if (edit[c.id] === undefined || edit[c.id] === "") return; if (!(v >= 0)) return ctx.notify("Enter a limit of 0 or more", "err"); await sbPost("upsert_customer", { customer: { id: c.id, credit_limit: v } }); ctx.notify(`✅ ${c.name} limit → ${fmt(v)}`); setEdit(p => ({ ...p, [c.id]: "" })); ctx.loadData(true); };
  const toggleHold = async c => { await sbPost("upsert_customer", { customer: { id: c.id, on_hold: !c.on_hold } }); ctx.notify(c.on_hold ? `✅ ${c.name} released` : `⛔ ${c.name} put on credit hold`); ctx.loadData(true); };
  return (
    <div>
      <Grid cols={4}><Stat l="Total Credit Extended" v={fmt(rows.reduce((s, r) => s + r.lim, 0))} /><Stat l="Credit Used" v={fmt(rows.reduce((s, r) => s + Math.max(0, r.bal), 0))} c={G.amber} /><Stat l="Over Limit" v={over.length} c={G.red} sub={fmt(over.reduce((s, r) => s + r.bal - r.lim, 0)) + " excess"} /><Stat l="Near Limit (>80%)" v={near.length} c={G.purple} /></Grid>
      <Card title="Credit Control"><TblWrap compact heads={["Buyer", "Category", "Limit", "Outstanding", "Utilisation", "Oldest Due", "Status", "Set Limit", "Action"]} rows={rows.map(r => [<div><b style={{ fontSize: 11 }}>{r.name}</b><div style={{ fontSize: 9, color: G.muted }}>{r.area} · {r.city}</div></div>, <Pill text={`Class ${r.category || "B"}`} />, <span style={{ fontSize: 11 }}>{fmt(r.lim)}</span>, <b style={{ fontSize: 11, color: r.bal > 0 ? G.red : G.mid }}>{fmt(r.bal)}</b>, <div style={{ minWidth: 90 }}><div style={{ height: 7, background: G.pale, borderRadius: 4 }}><div style={{ height: "100%", width: `${Math.min(100, r.util * 100)}%`, background: r.util > 1 ? G.red : r.util > 0.8 ? G.amber : G.mid, borderRadius: 4 }} /></div><div style={{ fontSize: 9, color: G.muted }}>{Math.round(r.util * 100)}%</div></div>, <span style={{ fontSize: 10, fontWeight: 700, color: r.oldest > 45 ? G.red : G.muted }}>{r.oldest ? `${r.oldest}d` : "—"}</span>, r.on_hold ? <Pill text="ON HOLD" color={G.red} bg={G.pink} /> : r.util > 1 ? <Pill text="Over limit" color={G.red} bg={G.pink} /> : <Pill text="OK" color={G.mid} bg={G.pale} />, <div style={{ display: "flex", gap: 4 }}><input value={edit[r.id] || ""} onChange={e => setEdit(p => ({ ...p, [r.id]: e.target.value }))} placeholder={String(r.lim)} style={{ width: 80, border: `1px solid ${G.border}`, borderRadius: 6, padding: "4px 6px", fontSize: 11 }} /><Btn sm onClick={() => setLimit(r)}>Set</Btn></div>, <div style={{ display: "flex", gap: 4 }}><Btn sm v={r.on_hold ? "success" : "danger"} onClick={() => toggleHold(r)}>{r.on_hold ? "Release" : "Hold"}</Btn>{r.bal > 0 && <Btn sm v="secondary" onClick={() => ctx.setModal({ t: "recordPayment", d: { custId: r.id } })}>Collect</Btn>}</div>])} /></Card>
    </div>
  );
};

const DashboardExtra = ({ ctx }) => {
  const [so] = useTable("sales_orders", [ctx.dataVersion]); const [qt] = useTable("quotes", [ctx.dataVersion]);
  const open = so.filter(r => !isFinished(FLOW, r)); const over = ctx.customers.filter(c => c.credit_limit && (ctx.ar.find(r => r.custId === c.id)?.balance || 0) > c.credit_limit).length;
  return <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 12 }}><Kpi label="Open Sales Orders" value={open.length} sub={fmt(open.reduce((s, r) => s + r.total, 0))} color={G.blue} icon={PackageCheck} /><Kpi label="Quotes Awaiting Reply" value={qt.filter(q => q.status === "Sent").length} sub={fmt(qt.filter(q => q.status === "Sent").reduce((s, r) => s + r.total, 0))} color={G.purple} icon={Quote} /><Kpi label="Buyers Over Credit Limit" value={over} color={over ? G.red : G.mid} icon={ShieldAlert} /><Kpi label="Avg Order Value" value={fmt(so.length ? so.reduce((s, r) => s + r.total, 0) / so.length : 0)} color={G.amber} icon={Tags} /></div>;
};

export const WHOLESALE = {
  navGroups: [{ group: "Trading", items: [{ id: "quotes", label: "Quotations" }, { id: "sales-orders", label: "Sales Orders" }, { id: "price-lists", label: "Price Lists" }, { id: "credit", label: "Credit Control" }] }],
  pages: { quotes: QuotesPage, "sales-orders": SalesOrdersPage, "price-lists": PriceListsPage, credit: CreditPage },
  DashboardExtra,
};
