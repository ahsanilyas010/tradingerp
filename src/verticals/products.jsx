// Products screen for every edition without the Rider Hub (which has its own): add and edit the items that
// invoices, purchases, bills of material and consignments pick from.
import { useState } from "react";
import { G, Inp, Sel, Btn, Modal, TblWrap, validNum } from "../apt/AptCrm.jsx";
import { Card, Toolbar, Search, Pill, useTable } from "./shared.jsx";
import { sbPost } from "../data/mockApi.js";
import { fmt } from "../lib/config.js";
import { PROFILES } from "../data/profiles.js";
import { nextId } from "./exporter/common.jsx";
import { listOf, options, startWith } from "../lib/settings.js";
import { taxesOn } from "../lib/taxes.js";
import { ProductTaxes } from "../apt/TaxFields.jsx";

const RAW = "Raw Material";
const NEW = { name: "", category: "", trade_price: "", cost_price: "", retail_price: "", current_stock: 0, min_stock: 0, barcode: "", weight_kg: "", per_carton: "", active: true };
const NUMBERS = { trade_price: "price", cost_price: "cost", retail_price: "retail price", current_stock: "stock", min_stock: "minimum stock", weight_kg: "weight", per_carton: "pieces per carton" };

// Categories with a meaning in the edition come first: bills of material only offer "Raw Material" as a component,
// and freight rates are kept per type of goods.
const categoriesFor = (key, rows) => [...new Set([...(key === "exporter" ? listOf("goodsTypes") : (PROFILES[key]?.products || []).map(p => p[1])), ...rows.map(r => r.category).filter(Boolean)])];

export const ProductsPage = ({ ctx }) => {
  const [rows, reload] = useTable("products", [ctx.dataVersion]);
  const [q, setQ] = useState(""); const [f, setF] = useState(null); const [busy, setBusy] = useState(false);
  const key = ctx.vertical.key, isExporter = key === "exporter", isRetail = key === "retail";
  const cats = categoriesFor(key, rows); const isRaw = f?.category === RAW;
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const fil = rows.filter(r => !q || `${r.id} ${r.name} ${r.category} ${r.barcode || ""}`.toLowerCase().includes(q.toLowerCase()));
  const save = async () => {
    const name = f.name.trim();
    if (!name) return ctx.notify("Enter the product name", "err");
    if (!f.category) return ctx.notify("Choose a category", "err");
    if (rows.some(r => r.id !== f.id && r.name.trim().toLowerCase() === name.toLowerCase())) return ctx.notify(`${name} is already in the list`, "err");
    const nums = {};
    for (const [k, label] of Object.entries(NUMBERS)) {
      if (f[k] === "" || f[k] == null) continue;
      if (!validNum(f[k]) || (k !== "current_stock" && +f[k] < 0)) return ctx.notify(`Enter a valid ${label}`, "err");
      nums[k] = +f[k];
    }
    if (isExporter && !(nums.weight_kg > 0)) return ctx.notify("Enter the weight of one piece: freight is charged per kg", "err");
    setBusy(true);
    try {
      const row = { name, category: f.category, unit: f.unit, barcode: f.barcode, active: f.active, type: isRaw ? "raw" : key === "services" ? "service" : "finished", trade_price: 0, cost_price: 0, retail_price: nums.trade_price || 0, ...(isExporter ? { per_carton: 1 } : {}), ...(taxesOn() ? { tax_ids: f.tax_ids ?? null } : {}), ...nums };
      if (f.id) await sbPost("update_product", { id: f.id, ...row });
      else await sbPost("insert_product", { product: { id: nextId(rows, "P"), ...row } });
      ctx.notify(f.id ? "✅ Product updated" : "✅ Product added"); setF(null); reload(); await ctx.loadData(true);
    } catch (e) { ctx.notify(`❌ ${e.message}`, "err"); } finally { setBusy(false); }
  };
  return (
    <div>
      <Toolbar><Search value={q} onChange={setQ} placeholder="Search products…" /><Btn sm onClick={() => setF({ ...NEW, unit: startWith("units", "pc") })}>+ Add Product</Btn><Btn sm v="secondary" onClick={() => ctx.exportCsv("products.csv", fil, [["id", "ID"], ["name", "Name"], ["category", "Category"], ["unit", "Unit"], ["trade_price", "Price"], ["cost_price", "Cost"], ["current_stock", "Stock"], ["min_stock", "Min"]])}>⬇ Export</Btn></Toolbar>
      <Card title={`Products (${rows.length})`}>
        {fil.length ? <TblWrap compact heads={["ID", "Product", "Category", "Unit", "Price", "Stock", "Min", "Status", ""]} rows={fil.map(r => [
          <b style={{ fontSize: 10, color: G.dark }}>{r.id}</b>, <span style={{ fontSize: 11, fontWeight: 600 }}>{r.name}</span>, <Pill text={r.category || "—"} />,
          <span style={{ fontSize: 10, color: G.muted }}>{r.unit || "—"}</span>, <span style={{ fontSize: 11 }}>{fmt(r.trade_price || 0)}</span>,
          <b style={{ fontSize: 11 }}>{(r.current_stock ?? 0).toLocaleString()}</b>, <span style={{ fontSize: 10, color: G.muted }}>{r.min_stock ?? 0}</span>,
          r.active === false ? <Pill text="Inactive" color={G.red} bg={G.pink} /> : <Pill text="Active" color={G.mid} bg={G.pale} />,
          <Btn sm v="ghost" onClick={() => setF({ ...NEW, unit: startWith("units", "pc"), ...r })}>Edit</Btn>,
        ])} /> : <div style={{ padding: 28, textAlign: "center", fontSize: 12, color: G.muted }}>{rows.length ? "No products match." : key === "manufacturing" || key === "automotive" ? "No products yet. Add your raw materials and finished goods first; bills of material are built from them." : "No products yet. Add the items you buy and sell to get started."}</div>}
      </Card>
      {f && <Modal title={f.id ? `Edit ${f.name}` : "Add Product"} onClose={() => setF(null)}><div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Inp label="Product name" value={f.name} onChange={e => set("name", e.target.value)} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Sel label="Category" value={f.category} onChange={e => { if (e.target.value !== "+") return set("category", e.target.value); const c = prompt("Name of the new category")?.trim(); if (c) set("category", c); }}><option value="">— Select —</option>{[...new Set([...cats, f.category].filter(Boolean))].map(c => <option key={c}>{c}</option>)}{!isExporter && <option value="+">+ New category…</option>}</Sel>
          <Sel label="Unit" value={f.unit} onChange={e => set("unit", e.target.value)}>{options("units", f.unit).map(u => <option key={u}>{u}</option>)}</Sel>
          <Inp label={isRaw ? "Cost per unit" : "Selling price"} type="number" value={f.trade_price} onChange={e => set("trade_price", e.target.value)} />
          {!isRaw && <Inp label="Cost price (optional)" type="number" value={f.cost_price} onChange={e => set("cost_price", e.target.value)} />}
          <Inp label={f.id ? "Stock" : "Opening stock"} type="number" value={f.current_stock} onChange={e => set("current_stock", e.target.value)} />
          <Inp label="Minimum stock" type="number" value={f.min_stock} onChange={e => set("min_stock", e.target.value)} />
          {(isRetail || isExporter) && <Inp label="Retail price" type="number" value={f.retail_price} onChange={e => set("retail_price", e.target.value)} />}
          {isRetail && <Inp label="Barcode" value={f.barcode} onChange={e => set("barcode", e.target.value)} />}
          {isExporter && <Inp label="Weight per piece (kg)" type="number" value={f.weight_kg} onChange={e => set("weight_kg", e.target.value)} />}
          {isExporter && <Inp label="Pieces per carton" type="number" value={f.per_carton} onChange={e => set("per_carton", e.target.value)} />}
        </div>
        <ProductTaxes value={f.tax_ids} onChange={v => set("tax_ids", v)} />
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 600, color: G.ink, cursor: "pointer" }}><input type="checkbox" checked={f.active !== false} onChange={e => set("active", e.target.checked)} /> Active</label>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}><Btn v="secondary" onClick={() => setF(null)}>Cancel</Btn><Btn disabled={busy} onClick={save}>{busy ? "Saving…" : "💾 Save"}</Btn></div>
      </div></Modal>}
    </div>
  );
};
