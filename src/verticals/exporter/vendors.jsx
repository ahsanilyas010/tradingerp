// Exporter edition: vendor invoices (with line particulars) and advances paid to vendors.
// Invoices are the core purchases and payments are the core payments, carrying the foreign currency, amount and rate,
// so the shared Purchases / AR-AP / ledger screens stay in step.
import { useState, useMemo, useEffect } from "react";
import { G, Inp, Sel, Btn, Modal, TblWrap, todayStr, validNum } from "../../apt/AptCrm.jsx";
import { Card, Stat, Grid, Toolbar, Search, Pill, useTable } from "../shared.jsx";
import { AccountSel } from "../../apt/AccountSel.jsx";
import { sbPost } from "../../data/mockApi.js";
import { fmt, fmtCur, roundMoney } from "../../lib/config.js";
import { halfUnit, isZero } from "../../lib/currency.js";
import { openPrintable } from "../../lib/invoiceDoc.js";
import { vendorLedger, bookPayment, byCurrency, sumBase, toBase, convert, suggestPrice, latestPrices } from "../../lib/exportCalc.js";
import { usePrimary, dual, Money, RateCmp, FxStrip, Chips, BigModal, InfoGrid, Row, Empty, Loading, esc, nextId } from "./common.jsx";
import { useFx, CurrencySel, useRateField, rememberRate } from "../money.jsx";
import { options, startWith } from "../../lib/settings.js";

const ST = { Paid: [G.mid, G.pale], "Part paid": [G.amber, "#FFF4E5"], Unpaid: [G.red, G.pink], Open: [G.amber, "#FFF4E5"], Applied: [G.mid, G.pale] };
const StPill = ({ s }) => { const [c, b] = ST[s] || [G.dark, G.pale]; return <Pill text={s} color={c} bg={b} />; };
const invStatus = i => (i.balanceFc === 0 ? "Paid" : i.paidFc > 0 ? "Part paid" : "Unpaid");
const invDoc = i => ({ currency: i.currency, total_fc: i.fc, fx_rate: i.rate, total: i.total });
const money = x => fmtCur(x.fc, x.currency);
const mix = parts => (parts.length ? parts.map(money).join(" + ") : "nothing");
const plusDays = (d, n) => !d ? "" : new Date(new Date(d).getTime() + n * 864e5).toISOString().slice(0, 10);
const refresh = async ctx => { await ctx.loadData(true); ctx.bump(); };

export const useLedger = ctx => useMemo(() => vendorLedger({ vendors: ctx.vendors, purchases: ctx.purchases, payments: ctx.payments }), [ctx.vendors, ctx.purchases, ctx.payments, ctx.dataVersion]);

// What an open advance is worth against an invoice, in the invoice's currency. Between two currencies it is worth what it
// cost in the base currency.
const worthOf = (adv, inv) => (adv.currency === inv.currency ? adv.fc : adv.fc * adv.rate / inv.rate);

// Link (part of) an open advance to an invoice. `amountFc` is in the invoice's currency. A partial use splits the advance
// so one payment row always belongs to at most one invoice. Returns the base amount booked against the invoice.
export async function applyAdvance(adv, inv, amountFc) {
  const worth = worthOf(adv, inv), useFc = Math.min(Number(amountFc), worth, inv.balanceFc);
  if (!(useFc > 0)) return 0;
  const booked = bookPayment(invDoc(inv), useFc, inv.paidFc, inv.paidBase);
  const rest = useFc < worth - halfUnit(inv.currency) ? roundMoney(adv.fc * (1 - useFc / worth), adv.currency) : 0;
  if (rest > 0) await sbPost("upsert_payment", { payment: { id: `${adv.id}-B${Date.now() % 100000}`, date: adv.date, type: "Made", party_id: adv.partyId || adv.party_id, ref_id: null, amount: roundMoney(rest * adv.rate), notes: adv.notes || "Advance", method: adv.method, currency: adv.currency, amount_fc: rest, fx_rate: adv.rate, kind: "Advance", bank_ref: adv.bank_ref || "", account_id: adv.account_id || "" } });
  await sbPost("upsert_payment", { payment: { id: adv.id, ref_id: inv.id, amount: booked, currency: adv.currency, amount_fc: adv.fc - rest, fx_rate: adv.rate, kind: "Advance", applied_on: todayStr() } });
  return booked;
}

// Money actions run one at a time per invoice (or per form): a second click while the first is still saving is ignored, so
// a payment or an advance is never recorded twice, and the person is told why nothing happened. Different invoices are
// independent.
const inflight = new Set();
const guard = async (key, ctx, fn) => {
  if (inflight.has(key)) return ctx.notify("⏳ Still saving the previous action. One moment.");
  inflight.add(key);
  try { return await fn(); } finally { inflight.delete(key); }
};

// ── Vendor invoices ──
export const VendorInvoicesPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary(); const ledger = useLedger(ctx);
  const [q, setQ] = useState(""); const [vendor, setVendor] = useState("All"); const [st, setSt] = useState("All");
  const [viewId, setViewId] = useState(null); const [add, setAdd] = useState(false);
  if (!fx.ready) return <Loading />;
  const today = todayStr();
  const all = ledger.flatMap(l => l.invoices.map(i => ({ ...i, vendorName: l.vendor.name, status: invStatus(i) }))).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const fil = all.filter(i => (vendor === "All" || i.vendorId === vendor) && (st === "All" || i.status === st) && (!q || `${i.id} ${i.vendor_inv_no || ""} ${i.vendorName} ${i.notes || ""}`.toLowerCase().includes(q.toLowerCase())));
  const sum = f => fil.reduce((s, i) => s + f(i), 0);
  const fxDiff = sum(i => i.fxDiff);
  const view = viewId ? all.find(i => i.id === viewId) : null;
  const withInvoices = ledger.filter(l => l.invoices.length);
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note="Each invoice keeps the rate it was booked at." />
      <Toolbar>
        <Search value={q} onChange={setQ} placeholder="Search invoice no, vendor…" />
        <Sel value={vendor} onChange={e => setVendor(e.target.value)} style={{ width: 210 }}><option value="All">All vendors</option>{withInvoices.map(l => <option key={l.vendor.id} value={l.vendor.id}>{l.vendor.name}</option>)}</Sel>
        <Chips options={["All", "Unpaid", "Part paid", "Paid"]} value={st} onChange={setSt} />
        <Btn sm onClick={() => setAdd(true)}>+ New Vendor Invoice</Btn>
        <Btn sm v="secondary" onClick={() => ctx.exportCsv("vendor_invoices.csv", fil.map(i => ({ ...i, amount: roundMoney(i.fc, i.currency), paid_amount: roundMoney(i.paidFc, i.currency), balance: roundMoney(i.balanceFc, i.currency), balance_today: roundMoney(toBase(i.balanceFc, fx.rateOf(i.currency))) })), [["id", "Invoice"], ["vendor_inv_no", "Vendor Inv No"], ["vendorName", "Vendor"], ["date", "Date"], ["due_date", "Due"], ["currency", "Currency"], ["amount", "Amount"], ["rate", `Rate (${fx.base} per 1)`], ["total", `Amount ${fx.base}`], ["paid_amount", "Paid"], ["balance", "Balance"], ["balance_today", `Balance ${fx.base} (today)`], ["status", "Status"]])}>⬇ Export</Btn>
      </Toolbar>
      <Grid cols={4}>
        {(() => { const [a, b] = dual(p, { parts: byCurrency(fil), base: sum(i => Number(i.total)) }); return <Stat l={`Invoiced (${fil.length} invoices)`} v={a} sub={b} />; })()}
        {(() => { const [a, b] = dual(p, { parts: byCurrency(fil, i => i.paidFc), base: sum(i => i.paidBase) }); return <Stat l="Paid incl. advances" v={a} sub={[b, `advances ${mix(byCurrency(fil, i => i.advanceFc))}`].filter(Boolean).join(" · ")} c={G.mid} />; })()}
        {(() => { const parts = byCurrency(fil, i => i.balanceFc), [a, b] = dual(p, { parts, base: sumBase(parts, fx.rateOf) }); return <Stat l="Still to pay (at today's rate)" v={a} sub={b} c={G.red} />; })()}
        <Stat l="FX result on payments made" v={`${fxDiff >= 0 ? "Gain" : "Loss"} ${fmt(Math.abs(fxDiff))}`} sub="Rate paid vs rate the invoice was booked at" c={fxDiff >= 0 ? G.mid : G.red} />
      </Grid>
      <Card title="Vendor Invoices">
        <TblWrap compact heads={["Invoice", "Vendor", "Date / Due", "Amount", "Rate", "Paid", "Balance (today)", "Status", ""]} rows={fil.map(i => [
          <div><b style={{ fontSize: 11, color: G.dark }}>{i.id}</b><div style={{ fontSize: 9, color: G.muted }}>{i.vendor_inv_no || i.notes}</div></div>,
          <span style={{ fontSize: 11, fontWeight: 600 }}>{i.vendorName}</span>,
          <div style={{ fontSize: 10, color: G.muted, whiteSpace: "nowrap" }}>{i.date}{i.due_date && <div style={{ fontWeight: 700, color: i.balanceFc > 0 && i.due_date < today ? G.red : G.muted }}>due {i.due_date}</div>}</div>,
          <Money fc={i.fc} base={i.total} doc={i} />,
          <RateCmp doc={i} fx={fx} neutral={i.balanceFc === 0} />,
          i.paidFc > 0 ? <div><Money fc={i.paidFc} base={i.paidBase} doc={i} color={G.mid} />{i.advanceFc > 0 && <div style={{ fontSize: 9, color: G.purple, fontWeight: 700 }}>advance {fmtCur(i.advanceFc, i.currency)}</div>}</div> : <span style={{ color: G.muted }}>—</span>,
          i.balanceFc > 0 ? <Money fc={i.balanceFc} doc={fx.of(i.currency)} color={G.red} /> : <span style={{ color: G.mid, fontWeight: 700, fontSize: 11 }}>Settled</span>,
          <StPill s={i.status} />,
          <Btn sm v="ghost" onClick={() => setViewId(i.id)}>View</Btn>,
        ])} />
        {!fil.length && <Empty>No vendor invoices match.</Empty>}
      </Card>
      {view && <InvoiceView ctx={ctx} fx={fx} inv={view} row={ledger.find(l => l.vendor.id === view.vendorId)} onClose={() => setViewId(null)} />}
      {add && <InvoiceForm ctx={ctx} fx={fx} ledger={ledger} onClose={() => setAdd(false)} onSaved={id => { setAdd(false); setViewId(id); }} />}
    </div>
  );
};

const InvoiceView = ({ ctx, fx, inv, row, onClose }) => {
  const [items, setItems] = useState(null);
  const cur = inv.currency, foreign = cur !== fx.base, show = v => fmtCur(v, cur), now = fx.of(cur);
  const { rate: payRate, field: rateField } = useRateField(fx, cur, { label: "Rate paid" });
  const [pay, setPay] = useState({ fc: "", date: todayStr(), method: startWith("vendorMethods"), bank_ref: "" });
  const [advId, setAdvId] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { let on = true; sbPost("purchase_items", { purchase_id: inv.id }).then(d => on && setItems(d || [])); return () => { on = false; }; }, [inv.id, ctx.dataVersion]);
  const open = row?.openAdvances || [];
  const adv = open.find(a => a.id === advId) || open[0];
  const payFc = pay.fc === "" ? inv.balanceFc : Number(pay.fc);
  const settle = () => guard(`inv:${inv.id}`, ctx, async () => {
    if (!(payFc > 0) || payFc > inv.balanceFc + halfUnit(cur)) return ctx.notify("Enter an amount up to the balance", "err");
    if (!(payRate > 0)) return ctx.notify("Enter the rate paid", "err");
    setBusy(true);
    await sbPost("upsert_payment", { payment: { id: `PAY-${Date.now()}`, date: pay.date, type: "Made", party_id: inv.vendorId, ref_id: inv.id, amount: bookPayment(invDoc(inv), payFc, inv.paidFc, inv.paidBase), notes: payFc >= inv.balanceFc - halfUnit(cur) ? "Balance settled" : "Part payment", method: pay.method, currency: cur, amount_fc: payFc, fx_rate: payRate, kind: "Settlement", bank_ref: pay.bank_ref, account_id: pay.account_id || "" } });
    await rememberRate(fx, cur, payRate); await refresh(ctx); ctx.notify(`✅ ${show(payFc)} paid against ${inv.id}`); setPay(s => ({ ...s, fc: "" })); setBusy(false);
  });
  const useAdvance = () => guard(`inv:${inv.id}`, ctx, async () => {
    if (!adv) return; setBusy(true);
    const used = Math.min(worthOf(adv, inv), inv.balanceFc);
    await applyAdvance(adv, inv, used); await refresh(ctx); ctx.notify(`✅ Advance ${show(used)} applied to ${inv.id}`); setBusy(false);
  });
  const print = () => openPrintable(`Vendor Invoice ${inv.vendor_inv_no || inv.id}`, `<p><b>Vendor:</b> ${esc(inv.vendorName)} · <b>Our ref:</b> ${esc(inv.id)} · <b>Date:</b> ${esc(inv.date)} · <b>Due:</b> ${esc(inv.due_date || "—")}</p>${foreign ? `<p class="muted">Booked at ${fx.text(cur, inv.rate)} · today ${fx.text(cur)}</p>` : ""}<table><tr><th>#</th><th>Particulars</th><th class="r">Qty</th><th>Unit</th><th class="r">Unit price (${cur})</th><th class="r">Amount (${cur})</th>${foreign ? `<th class="r">Amount (${fx.base})</th>` : ""}</tr>${(items || []).map((it, n) => `<tr><td>${n + 1}</td><td>${esc(it.product_name)}</td><td class="r">${it.qty}</td><td>${esc(it.unit || "pcs")}</td><td class="r">${show(it.rate_fc ?? it.rate / inv.rate)}</td><td class="r">${show(it.total_fc ?? it.total / inv.rate)}</td>${foreign ? `<td class="r">${fmt(it.total)}</td>` : ""}</tr>`).join("")}<tr><td colspan="5"><b>Total</b></td><td class="r"><b>${show(inv.fc)}</b></td>${foreign ? `<td class="r"><b>${fmt(inv.total)}</b></td>` : ""}</tr></table><h2>Payments</h2><table><tr><th>Date</th><th>Type</th><th class="r">Amount</th><th class="r">Rate paid</th><th class="r">${fx.base} paid</th></tr>${inv.payments.map(x => `<tr><td>${esc(x.date)}</td><td>${esc(x.kind || "Payment")}</td><td class="r">${money(x)}</td><td class="r">${x.currency === fx.base ? "—" : fx.text(x.currency, x.rate)}</td><td class="r">${fmt(x.fc * x.rate)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">No payments yet</td></tr>`}<tr><td colspan="2"><b>Balance</b></td><td class="r"><b>${show(inv.balanceFc)}</b></td><td></td><td class="r"><b>${now.rate ? `${fmt(toBase(inv.balanceFc, now.rate))}${foreign ? " at today's rate" : ""}` : "—"}</b></td></tr></table>`);
  return (
    <BigModal title={`🧾 ${inv.vendor_inv_no || inv.id} — ${inv.vendorName}`} onClose={onClose} width={900}>
      <InfoGrid items={[["Our ref", inv.id], ["Invoice date", inv.date], ["Due date", inv.due_date || "—"], ["Status", <StPill s={inv.status} />], ...(foreign ? [["Booked rate", fx.text(cur, inv.rate)], ["Today's rate", fx.text(cur)]] : []), ["Amount", <Money fc={inv.fc} base={inv.total} doc={inv} size={12} />], [foreign ? "Balance (today's rate)" : "Balance", inv.balanceFc > 0 ? <Money fc={inv.balanceFc} doc={now} size={12} color={G.red} /> : "Settled"]]} />
      <Card title="Particulars" color={G.mid} style={{ marginBottom: 12 }}>
        {items === null ? <Loading /> : items.length ? <TblWrap compact heads={["#", "Particulars", "Qty", "Unit", "Unit price", "Amount"]} rows={[...items.map((it, n) => [<span style={{ fontSize: 10, color: G.muted }}>{n + 1}</span>, <span style={{ fontSize: 11, fontWeight: 600 }}>{it.product_name}</span>, <b style={{ fontSize: 11 }}>{Number(it.qty).toLocaleString()}</b>, <span style={{ fontSize: 10, color: G.muted }}>{it.unit || "pcs"}</span>, <Money fc={it.rate_fc ?? it.rate / inv.rate} doc={inv} />, <Money fc={it.total_fc ?? it.total / inv.rate} base={it.total} doc={inv} />]), ["", <b>Total</b>, <b>{items.reduce((s, it) => s + Number(it.qty), 0).toLocaleString()}</b>, "", "", <Money fc={inv.fc} base={inv.total} doc={inv} size={12} />]]} /> : <Empty>This purchase was entered as a single amount from the Purchases screen, without line particulars.</Empty>}
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 12 }}>
        <Card title="Payments & advances" color={G.purple}>
          {inv.payments.length ? <TblWrap compact heads={["Date", "Type", "Amount", "Rate paid", "FX effect"]} rows={inv.payments.map(x => { const d = x.fxDiff; return [<span style={{ fontSize: 10, color: G.muted }}>{x.date}</span>, <Pill text={x.kind || "Payment"} color={x.kind === "Advance" ? G.purple : G.mid} bg={x.kind === "Advance" ? "#F3E5F5" : G.pale} />, <Money fc={x.fc} doc={x} />, <span style={{ fontSize: 10, fontWeight: 700 }}>{x.currency === fx.base ? "—" : fx.text(x.currency, x.rate)}</span>, <span style={{ fontSize: 10, fontWeight: 700, color: isZero(d, fx.base) ? G.muted : d > 0 ? G.mid : G.red }}>{isZero(d, fx.base) ? "—" : `${d > 0 ? "saved" : "cost"} ${fmt(Math.abs(d))}`}</span>]; })} /> : <Empty>Nothing paid yet.</Empty>}
        </Card>
        <Card title={inv.balanceFc > 0 ? "Settle this invoice" : "Settled"} color={G.amber}>
          {inv.balanceFc > 0 ? <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 9 }}>
            {open.length > 0 && <div style={{ background: "#F3E5F5", borderRadius: 8, padding: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: G.purple, marginBottom: 6 }}>This vendor holds {mix(row.openAdvance)} of your advances</div>
              <div style={{ display: "flex", gap: 6, alignItems: "flex-end" }}>
                <Sel value={adv?.id || ""} onChange={e => setAdvId(e.target.value)} style={{ flex: 1 }}>{open.map(a => <option key={a.id} value={a.id}>{a.date} · {money(a)}{a.currency === fx.base ? "" : ` at ${fx.text(a.currency, a.rate)}`}</option>)}</Sel>
                <Btn sm v="success" disabled={busy} onClick={useAdvance}>Apply {show(Math.min(adv ? worthOf(adv, inv) : 0, inv.balanceFc))}</Btn>
              </div>
            </div>}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <Inp label={`Pay (${cur})`} aria-label="Pay" type="number" value={pay.fc} placeholder={String(roundMoney(inv.balanceFc, cur))} onChange={e => setPay(s => ({ ...s, fc: e.target.value }))} />
              {rateField}
              <Inp label="Date" type="date" value={pay.date} onChange={e => setPay(s => ({ ...s, date: e.target.value }))} />
              <Sel label="Method" value={pay.method} onChange={e => setPay(s => ({ ...s, method: e.target.value }))}>{options("vendorMethods", pay.method).map(m => <option key={m}>{m}</option>)}</Sel>
              <AccountSel label="Paid from" currency={cur} value={pay.account_id || ""} onChange={v => setPay(s => ({ ...s, account_id: v }))} />
            </div>
            <Inp label="Bank / transfer reference" value={pay.bank_ref} onChange={e => setPay(s => ({ ...s, bank_ref: e.target.value }))} placeholder="TT number" />
            {foreign && payRate > 0 && <div style={{ fontSize: 11, color: G.muted }}>{show(payFc)} costs <b style={{ color: G.ink }}>{fmt(payFc * payRate)}</b> at this rate, against <b style={{ color: G.ink }}>{fmt(payFc * inv.rate)}</b> booked: <b style={{ color: payRate <= inv.rate ? G.mid : G.red }}>{payRate <= inv.rate ? "saves" : "costs"} {fmt(Math.abs(payFc * (payRate - inv.rate)))}</b>.</div>}
            <Btn v="success" disabled={busy} onClick={settle}>💾 Record payment</Btn>
          </div> : <div style={{ padding: 14, fontSize: 12, color: G.mid, fontWeight: 700 }}>Paid in full.{!isZero(inv.fxDiff, fx.base) && ` Exchange rates ${inv.fxDiff > 0 ? "saved" : "cost"} you ${fmt(Math.abs(inv.fxDiff))} on this invoice.`}</div>}
        </Card>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 12 }}><Btn v="secondary" onClick={print}>🖨 Print invoice sheet</Btn><Btn v="secondary" onClick={onClose}>Close</Btn></div>
    </BigModal>
  );
};

const InvoiceForm = ({ ctx, fx, ledger, onClose, onSaved }) => {
  const [products] = useTable("products", [ctx.dataVersion]); const [pItems] = useTable("purchase_items", [ctx.dataVersion]);
  const [f, setF] = useState({ vendor_id: "", inv_no: "", date: todayStr(), due: plusDays(todayStr(), 30), currency: fx.currency, useAdv: true });
  const [lines, setLines] = useState([{ product_id: "", name: "", qty: "", unit: "pcs", price: "" }]);
  const [busy, setBusy] = useState(false);
  const cur = f.currency, { rate, field: rateField } = useRateField(fx, cur);
  const lastPrice = useMemo(() => latestPrices(pItems, ctx.purchases), [pItems, ctx.purchases]);
  const cats = [...new Set(products.map(x => x.category))];
  const setLine = (i, patch) => setLines(ls => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const rateOf = code => (code === cur ? rate : fx.rateOf(code));
  const priceIn = pr => { const last = lastPrice[pr.id], v = last && (last.currency === cur || rateOf(last.currency)) ? convert(last.price, last.currency, cur, rateOf) : convert(pr.cost_price, fx.base, cur, rateOf); return v > 0 ? String(last?.currency === cur ? last.price : suggestPrice(v, cur)) : ""; };
  const pickProduct = (i, id) => { const pr = products.find(x => x.id === id); setLine(i, pr ? { product_id: id, name: pr.name, price: priceIn(pr) } : { product_id: "", name: "" }); };
  // Prices already on the form are carried over to the new currency, or cleared when there is no rate to do it with.
  const setCurrency = next => {
    if (next === cur) return;
    setLines(ls => ls.map(l => { const v = Number(l.price) && rate && fx.rateOf(next) ? suggestPrice(convert(l.price, cur, next, c => (c === cur ? rate : fx.rateOf(c))), next) : 0; return { ...l, price: v ? String(v) : "" }; }));
    setF(s => ({ ...s, currency: next }));
  };
  // A vendor usually invoices in the same currency as last time.
  const pickVendor = id => {
    const v = ctx.vendors.find(x => x.id === id), last = ledger.find(l => l.vendor.id === id)?.invoices.filter(i => i.total_fc != null).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.currency;
    setF(s => ({ ...s, vendor_id: id })); setCurrency(last || (v?.currency && v.currency !== fx.base ? v.currency : cur));
  };
  const good = lines.filter(l => l.name && Number(l.qty) > 0 && Number(l.price) > 0);
  const totalFc = good.reduce((s, l) => s + Number(l.qty) * Number(l.price), 0);
  const row = ledger.find(l => l.vendor.id === f.vendor_id);
  const openAdvances = row?.openAdvances || [], openFc = rate ? openAdvances.reduce((s, a) => s + worthOf(a, { currency: cur, rate }), 0) : 0;
  const save = () => guard("invoice-form", ctx, async () => {
    if (!f.vendor_id) return ctx.notify("Select the vendor", "err");
    if (!good.length) return ctx.notify("Add at least one line with quantity and unit price", "err");
    if (!(rate > 0)) return ctx.notify("Enter the exchange rate", "err");
    setBusy(true);
    const id = nextId(ctx.purchases, "PO");
    const total = roundMoney(totalFc * rate);
    const invNo = f.inv_no || `INV/${new Date().getFullYear()}/${id.slice(3)}`;
    await sbPost("upsert_purchase", { purchase: { id, date: f.date, vendor_id: f.vendor_id, total, notes: `Vendor Inv #${invNo}`, status: "Ordered", moves_stock: false /* goods arrive by consignment */, currency: cur, total_fc: totalFc, fx_rate: rate, vendor_inv_no: invNo, due_date: f.due, items: good.map(l => { const pr = products.find(x => x.id === l.product_id); const fc = Number(l.qty) * Number(l.price); return { product_id: l.product_id, product_name: l.name, qty: Number(l.qty), unit: l.unit || "pcs", rate_fc: Number(l.price), total_fc: fc, rate: Number((Number(l.price) * rate).toFixed(4)), total: roundMoney(fc * rate), weight_kg: pr?.weight_kg ?? null, notes: "" }; }) } });
    let applied = 0;
    if (f.useAdv && row) {
      let paidFc = 0, paidBase = 0;
      for (const a of [...row.openAdvances].sort((x, y) => String(x.date).localeCompare(String(y.date)))) {
        const left = totalFc - paidFc; if (left < halfUnit(cur)) break;
        const useFc = Math.min(worthOf(a, { currency: cur, rate }), left);
        paidBase += await applyAdvance(a, { id, currency: cur, fc: totalFc, rate, total, balanceFc: left, paidFc, paidBase }, useFc); paidFc += useFc;
      }
      applied = paidFc;
    }
    await rememberRate(fx, cur, rate); await refresh(ctx); ctx.notify(`✅ ${id} saved${applied ? ` · advance ${fmtCur(applied, cur)} applied` : ""}`); onSaved(id);
  });
  return (
    <BigModal title="🧾 New Vendor Invoice" onClose={onClose} width={920}>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 10, marginBottom: 10 }}>
        <Sel label="Vendor (company)" value={f.vendor_id} onChange={e => pickVendor(e.target.value)}><option value="">— Select —</option>{ctx.vendors.map(v => <option key={v.id} value={v.id}>{v.name} · {v.category}</option>)}</Sel>
        <Inp label="Vendor invoice no." value={f.inv_no} onChange={e => setF(s => ({ ...s, inv_no: e.target.value }))} placeholder="As printed on their invoice" />
        <CurrencySel fx={fx} value={cur} onChange={setCurrency} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 10, marginBottom: 12 }}>
        {rateField || <div style={{ fontSize: 11, color: G.muted, alignSelf: "center" }}>In your own currency, so no rate is needed.</div>}
        <Inp label="Invoice date" type="date" value={f.date} onChange={e => setF(s => ({ ...s, date: e.target.value, due: plusDays(e.target.value, 30) }))} />
        <Inp label="Due date" type="date" value={f.due} onChange={e => setF(s => ({ ...s, due: e.target.value }))} />
      </div>
      <Card title="Particulars" color={G.mid} style={{ marginBottom: 12 }}>
        <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          {lines.map((l, i) => <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 0.6fr 1fr 1fr auto", gap: 8, alignItems: "end" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <Sel label={i ? undefined : "Item"} value={l.product_id} onChange={e => pickProduct(i, e.target.value)}><option value="">— Product, or type a description below —</option>{cats.map(c => <optgroup key={c} label={c}>{products.filter(x => x.category === c).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>)}</Sel>
              {!l.product_id && <Inp value={l.name} onChange={e => setLine(i, { name: e.target.value })} placeholder="Description (for items not in the product list)" />}
            </div>
            <Inp label={i ? undefined : "Qty"} type="number" value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} />
            <Inp label={i ? undefined : `Unit price (${cur})`} aria-label="Unit price" type="number" value={l.price} onChange={e => setLine(i, { price: e.target.value })} />
            <div style={{ paddingBottom: 6 }}><Money fc={Number(l.qty) * Number(l.price) || 0} currency={cur} rate={rate} /></div>
            <Btn sm v="ghost" onClick={() => setLines(ls => (ls.length > 1 ? ls.filter((_, k) => k !== i) : ls))}>✕</Btn>
          </div>)}
          <div><Btn sm v="secondary" onClick={() => setLines(ls => [...ls, { product_id: "", name: "", qty: "", unit: "pcs", price: "" }])}>+ Add line</Btn></div>
        </div>
      </Card>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, alignItems: "start" }}>
        <div style={{ fontSize: 11, color: G.muted, lineHeight: 1.6 }}>
          {openFc > 0 ? <label style={{ display: "flex", gap: 8, alignItems: "flex-start", background: "#F3E5F5", borderRadius: 8, padding: 10, color: G.purple, fontWeight: 600, cursor: "pointer" }}><input type="checkbox" checked={f.useAdv} onChange={e => setF(s => ({ ...s, useAdv: e.target.checked }))} style={{ marginTop: 2 }} /><span>Apply the {mix(row.openAdvance)} already paid to this vendor in advance ({fmtCur(Math.min(openFc, totalFc), cur)} will be used)</span></label> : "No open advance with this vendor. Advances can be recorded on the Vendor Advances screen."}
        </div>
        <div style={{ background: G.pale, borderRadius: 9, padding: "10px 14px" }}>
          <Row k="Invoice total" v={<Money fc={totalFc} currency={cur} rate={rate} size={13} align="right" />} />
          <Row k="Advance applied" v={fmtCur(f.useAdv ? Math.min(openFc, totalFc) : 0, cur)} />
          <Row k="Left to pay" strong v={<Money fc={totalFc - (f.useAdv ? Math.min(openFc, totalFc) : 0)} currency={cur} rate={rate} size={13} align="right" />} />
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={save}>💾 Save invoice</Btn></div>
    </BigModal>
  );
};

// ── Vendor advances ──
export const AdvancesPage = ({ ctx }) => {
  const fx = useFx(ctx); const [p] = usePrimary(); const ledger = useLedger(ctx);
  const [vendor, setVendor] = useState("All"); const [st, setSt] = useState("All"); const [add, setAdd] = useState(null); const [apply, setApply] = useState(null);
  if (!fx.ready) return <Loading />;
  const active = ledger.filter(l => l.invoices.length || l.payments.length);
  const advances = ledger.flatMap(l => l.payments.filter(x => x.kind === "Advance" || !x.refId).map(x => { const inv = x.refId ? l.invoices.find(i => i.id === x.refId) : null; return { ...x, vendorName: l.vendor.name, vendorId: l.vendor.id, status: x.refId ? "Applied" : "Open", inv, fxDiff: inv?.payments.find(y => y.id === x.id)?.fxDiff || 0 }; })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const fil = advances.filter(a => (vendor === "All" || a.vendorId === vendor) && (st === "All" || a.status === st));
  const openList = advances.filter(a => a.status === "Open"), applied = advances.filter(a => a.status === "Applied");
  const s = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
  const fxRes = s(applied, a => a.fxDiff);
  return (
    <div>
      <FxStrip fx={fx} ctx={ctx} note="Each advance keeps the rate of the day it was paid." />
      <Toolbar>
        <Sel value={vendor} onChange={e => setVendor(e.target.value)} style={{ width: 220 }}><option value="All">All vendors</option>{active.map(l => <option key={l.vendor.id} value={l.vendor.id}>{l.vendor.name}</option>)}</Sel>
        <Chips options={["All", "Open", "Applied"]} value={st} onChange={setSt} />
        <div style={{ flex: 1 }} />
        <Btn sm onClick={() => setAdd({})}>+ Record Advance</Btn>
        <Btn sm v="secondary" onClick={() => ctx.exportCsv("vendor_advances.csv", fil.map(a => ({ ...a, fc: roundMoney(a.fc, a.currency), cost: roundMoney(a.fc * a.rate), against: a.refId || "" })), [["id", "ID"], ["date", "Date"], ["vendorName", "Vendor"], ["currency", "Currency"], ["fc", "Amount"], ["rate", `Rate (${fx.base} per 1)`], ["cost", `${fx.base} paid`], ["against", "Against invoice"], ["status", "Status"], ["bank_ref", "Bank ref"]])}>⬇ Export</Btn>
      </Toolbar>
      <Grid cols={4}>
        {(() => { const [a, b] = dual(p, { parts: byCurrency(openList), base: s(openList, x => x.fc * x.rate) }); return <Stat l={`Open advances (${openList.length})`} v={a} sub={[b, "awaiting invoices"].filter(Boolean).join(" · ")} c={G.amber} />; })()}
        {(() => { const [a, b] = dual(p, { parts: byCurrency(applied), base: s(applied, x => x.fc * x.rate) }); return <Stat l={`Applied to invoices (${applied.length})`} v={a} sub={b} c={G.mid} />; })()}
        {(() => { const parts = byCurrency(ledger.flatMap(l => l.payable)), [a, b] = dual(p, { parts, base: sumBase(parts, fx.rateOf) }); return <Stat l="Vendor payables (today's rate)" v={a} sub={b} c={G.red} />; })()}
        <Stat l="FX result on applied advances" v={`${fxRes >= 0 ? "Gain" : "Loss"} ${fmt(Math.abs(fxRes))}`} sub="Advance-day rate vs invoice rate" c={fxRes >= 0 ? G.mid : G.red} />
      </Grid>
      <Card title="Position with each vendor" style={{ marginBottom: 14 }}>
        <TblWrap compact heads={["Vendor", "Invoiced", "Paid", "Unpaid invoices", "Open advance", "Net position", ""]} rows={active.map(l => { const net = sumBase(l.net, fx.rateOf), even = !l.net.length; return [
          <div><b style={{ fontSize: 11 }}>{l.vendor.name}</b><div style={{ fontSize: 9, color: G.muted }}>{l.vendor.category}</div></div>,
          <Money parts={l.invoiced} base={s(l.invoices, i => i.total)} />,
          <Money parts={l.paid} base={s(l.payments, x => Number(x.amount) || 0)} color={G.mid} />,
          l.payable.length ? <Money parts={l.payable} base={sumBase(l.payable, fx.rateOf)} color={G.red} /> : <span style={{ color: G.muted }}>—</span>,
          l.openAdvance.length ? <Money parts={l.openAdvance} base={s(l.openAdvances, x => x.fc * x.rate)} color={G.purple} /> : <span style={{ color: G.muted }}>—</span>,
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Pill text={even ? "Settled" : net > 0 ? "We owe" : "Prepaid"} color={even ? G.muted : net > 0 ? G.red : G.mid} bg={even ? "#EEF2F3" : net > 0 ? G.pink : G.pale} />{!even && <Money parts={l.net.map(x => ({ ...x, fc: l.net.length > 1 ? x.fc : Math.abs(x.fc) }))} base={Math.abs(net)} />}</div>,
          <Btn sm v="ghost" onClick={() => setAdd({ vendor_id: l.vendor.id })}>+ Advance</Btn>,
        ]; })} />
      </Card>
      <Card title="Advance payments" color={G.purple}>
        <TblWrap compact heads={["ID", "Date", "Vendor", "Amount", "Rate paid", "Against", "Status", "Reference", ""]} rows={fil.map(a => [
          <b style={{ fontSize: 11, color: G.dark }}>{a.id}</b>,
          <span style={{ fontSize: 10, color: G.muted }}>{a.date}</span>,
          <span style={{ fontSize: 11, fontWeight: 600 }}>{a.vendorName}</span>,
          <Money fc={a.fc} doc={a} />,
          <RateCmp doc={a} fx={fx} paid neutral={a.status === "Applied"} />,
          a.inv ? <div><b style={{ fontSize: 11 }}>{a.inv.id}</b><div style={{ fontSize: 9, fontWeight: 700, color: isZero(a.fxDiff, fx.base) ? G.muted : a.fxDiff > 0 ? G.mid : G.red }}>{isZero(a.fxDiff, fx.base) ? "no exchange difference" : `${a.fxDiff > 0 ? "saved" : "cost"} ${fmt(Math.abs(a.fxDiff))} vs the invoice rate`}</div></div> : <span style={{ fontSize: 10, color: G.amber, fontWeight: 700 }}>Awaiting invoice</span>,
          <StPill s={a.status} />,
          <div style={{ fontSize: 10, color: G.muted, maxWidth: 190 }}>{a.bank_ref || "—"}<div style={{ whiteSpace: "normal" }}>{a.notes}</div></div>,
          a.status === "Open" ? <Btn sm v="success" onClick={() => setApply(a)}>Apply to invoice</Btn> : null,
        ])} />
        {!fil.length && <Empty>No advances match.</Empty>}
      </Card>
      {add && <AdvanceForm ctx={ctx} fx={fx} ledger={ledger} init={add} onClose={() => setAdd(null)} />}
      {apply && <ApplyForm ctx={ctx} fx={fx} adv={apply} row={ledger.find(l => l.vendor.id === apply.vendorId)} onClose={() => setApply(null)} />}
    </div>
  );
};

const AdvanceForm = ({ ctx, fx, ledger, init, onClose }) => {
  const [f, setF] = useState({ vendor_id: init.vendor_id || "", date: todayStr(), currency: fx.currency, fc: "", method: startWith("vendorMethods"), bank_ref: "", notes: "", inv_id: "" });
  const [busy, setBusy] = useState(false);
  const row = ledger.find(l => l.vendor.id === f.vendor_id);
  const unpaid = (row?.invoices || []).filter(i => i.balanceFc > 0);
  const inv = unpaid.find(i => i.id === f.inv_id);
  // An advance against an invoice is paid in that invoice's currency.
  const cur = inv?.currency || f.currency, { rate, field: rateField } = useRateField(fx, cur, { label: "Rate paid" }), fc = Number(f.fc);
  const save = () => guard("advance-form", ctx, async () => {
    if (!f.vendor_id) return ctx.notify("Select the vendor", "err");
    if (!validNum(f.fc) || !(fc > 0)) return ctx.notify(`Enter the amount in ${cur}`, "err");
    if (!(rate > 0)) return ctx.notify("Enter the rate paid", "err");
    if (inv && fc > inv.balanceFc + halfUnit(cur)) return ctx.notify("That is more than the invoice balance. Record the extra as a separate advance on account.", "err");
    setBusy(true);
    await sbPost("upsert_payment", { payment: { id: `PAY-${Date.now()}`, date: f.date, type: "Made", party_id: f.vendor_id, ref_id: inv ? inv.id : null, amount: inv ? bookPayment(invDoc(inv), fc, inv.paidFc, inv.paidBase) : roundMoney(fc * rate), notes: f.notes || (inv ? `Advance against ${inv.id}` : "Advance on account, invoice awaited"), method: f.method, currency: cur, amount_fc: fc, fx_rate: rate, kind: "Advance", bank_ref: f.bank_ref, account_id: f.account_id || "" } });
    await rememberRate(fx, cur, rate); await refresh(ctx); ctx.notify(`✅ Advance ${fmtCur(fc, cur)} recorded`); onClose();
  });
  return (
    <Modal title="💸 Record Advance to Vendor" onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Sel label="Vendor (company)" value={f.vendor_id} onChange={e => setF(s => ({ ...s, vendor_id: e.target.value, inv_id: "" }))}><option value="">— Select —</option>{ctx.vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</Sel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <CurrencySel fx={fx} value={cur} disabled={!!inv} onChange={v => setF(s => ({ ...s, currency: v }))} />
          <Inp label={`Amount (${cur})`} aria-label="Amount" type="number" value={f.fc} onChange={e => setF(s => ({ ...s, fc: e.target.value }))} placeholder="0" />
          {rateField}
          <Inp label="Date paid" type="date" value={f.date} onChange={e => setF(s => ({ ...s, date: e.target.value }))} />
          <Sel label="Method" value={f.method} onChange={e => setF(s => ({ ...s, method: e.target.value }))}>{options("vendorMethods", f.method).map(m => <option key={m}>{m}</option>)}</Sel>
          <AccountSel label="Paid from" currency={cur} value={f.account_id || ""} onChange={v => setF(s => ({ ...s, account_id: v }))} />
        </div>
        <div style={{ background: G.pale, borderRadius: 8, padding: "9px 12px", fontSize: 12 }}>{fmtCur(fc, cur)}{cur !== fx.base && <> = <b>{rate ? fmt(fc * rate) : "enter the rate"}</b>{rate ? ` at ${fx.text(cur, rate)}` : ""}</>}</div>
        <Sel label="Against" value={f.inv_id} onChange={e => setF(s => ({ ...s, inv_id: e.target.value }))}><option value="">On account (invoice not received yet)</option>{unpaid.map(i => <option key={i.id} value={i.id}>{i.id} · {i.vendor_inv_no || ""} · balance {fmtCur(i.balanceFc, i.currency)}</option>)}</Sel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Inp label="Bank / transfer reference" value={f.bank_ref} onChange={e => setF(s => ({ ...s, bank_ref: e.target.value }))} placeholder="TT number" />
          <Inp label="Notes" value={f.notes} onChange={e => setF(s => ({ ...s, notes: e.target.value }))} placeholder="Proforma / PO reference" />
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn><Btn disabled={busy} onClick={save}>💾 Save advance</Btn></div>
      </div>
    </Modal>
  );
};

const ApplyForm = ({ ctx, fx, adv, row, onClose }) => {
  const unpaid = (row?.invoices || []).filter(i => i.balanceFc > 0);
  const [invId, setInvId] = useState(unpaid[0]?.id || ""); const [amt, setAmt] = useState(""); const [busy, setBusy] = useState(false);
  const inv = unpaid.find(i => i.id === invId);
  const worth = inv ? worthOf(adv, inv) : 0, max = Math.min(worth, inv?.balanceFc || 0), show = v => fmtCur(v, inv?.currency);
  const useFc = amt === "" ? max : Number(amt);
  const go = () => guard(`inv:${inv?.id}`, ctx, async () => {
    if (!inv) return ctx.notify("Select an invoice", "err");
    if (!(useFc > 0) || useFc > max + halfUnit(inv.currency)) return ctx.notify(`Enter an amount up to ${show(max)}`, "err");
    setBusy(true); await applyAdvance(adv, inv, useFc); await refresh(ctx); ctx.notify(`✅ ${show(useFc)} applied to ${inv.id}`); onClose();
  });
  return (
    <Modal title={`🔗 Apply advance ${adv.id}`} onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ background: "#F3E5F5", borderRadius: 8, padding: "9px 12px", fontSize: 12, color: G.purple, fontWeight: 600 }}>{adv.vendorName}: {money(adv)} paid on {adv.date}{adv.currency !== fx.base && ` at ${fx.text(adv.currency, adv.rate)}`}</div>
        {unpaid.length ? <>
          <Sel label="Invoice" value={invId} onChange={e => { setInvId(e.target.value); setAmt(""); }}>{unpaid.map(i => <option key={i.id} value={i.id}>{i.id} · {i.vendor_inv_no || ""} · balance {fmtCur(i.balanceFc, i.currency)}{i.currency !== fx.base && ` · booked at ${fx.text(i.currency, i.rate)}`}</option>)}</Sel>
          <Inp label={`Amount to apply (${inv?.currency || ""})`} aria-label="Amount to apply" type="number" value={amt} placeholder={String(roundMoney(max, inv?.currency))} onChange={e => setAmt(e.target.value)} />
          {inv && <div style={{ fontSize: 11, color: G.muted, lineHeight: 1.6 }}>{adv.currency !== inv.currency ? `The advance cost ${fmt(adv.fc * adv.rate)}, which is ${show(worth)} at this invoice's rate.` : adv.currency === fx.base || isZero(useFc * (inv.rate - adv.rate), fx.base) ? "No exchange difference." : <>Because the rate moved between the advance and the invoice, this <b style={{ color: adv.rate <= inv.rate ? G.mid : G.red }}>{adv.rate <= inv.rate ? "saves" : "costs"} {fmt(Math.abs(useFc * (inv.rate - adv.rate)))}</b>.</>}{useFc < worth - halfUnit(inv.currency) && ` The remaining ${fmtCur(adv.fc * (1 - useFc / worth), adv.currency)} stays open with the vendor.`}</div>}
        </> : <Empty>This vendor has no unpaid invoice yet. The advance stays open until their invoice is entered.</Empty>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={onClose}>Cancel</Btn>{unpaid.length > 0 && <Btn v="success" disabled={busy} onClick={go}>Apply</Btn>}</div>
      </div>
    </Modal>
  );
};
