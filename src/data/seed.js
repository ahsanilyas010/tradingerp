// Deterministic dummy-data generator. Produces a complete in-memory database for a
// business profile. Everything is fictional. Seeded PRNG keeps data stable per profile.
import { bankBook } from "./bankRules.js";
import { OWNER_NAMES, RIDER_NAMES, STAFF } from "./profiles.js";
import { makeExporterSeed } from "./seedExporter.js";

function mulberry32(a) { return function () { let t = (a += 0x6D2B79F5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const DAY = 86400000;
const iso = d => new Date(d).toISOString();
const ymd = d => iso(d).slice(0, 10);
const cents = n => Math.round((n + 1e-9) * 100) / 100;
const K = 10;                 // the step for round amounts, so that they fit the prices in profiles.js
export const SAMPLE_CURRENCY = "USD";
const pad = (n, w = 4) => String(n).padStart(w, "0");

export function buildSeed(profile) {
  const rnd = mulberry32(profile.key.length * 7919 + 42);
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const chance = p => rnd() < p;
  const uuid = () => { const h = "0123456789abcdef"; let s = ""; for (let i = 0; i < 32; i++) s += h[Math.floor(rnd() * 16)]; return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20)}`; };
  const phone = () => `(555) 01${int(0, 9)}-${pad(int(0, 9999))}`;
  const now = Date.now();
  const daysAgo = n => now - n * DAY;
  const staffEmail = () => pick(STAFF).email;

  const db = {};

  // ── Customers ──
  const customers = [];
  for (let i = 0; i < profile.custCount; i++) {
    const area = profile.areas[i % profile.areas.length];
    const prefix = profile.custPrefixes[i % profile.custPrefixes.length];
    const suffix = profile.key === "retail" ? ` #${pad(i + 1, 3)}` : (i >= profile.custPrefixes.length ? ` ${area.replace(" (Remote)", "")}` : "");
    customers.push({
      id: `C-${pad(i + 1, 3)}`, name: `${prefix}${suffix}`, city: profile.cityOf(area), area,
      owner_name: pick(OWNER_NAMES), mobile: phone(), open_bal: chance(0.2) ? int(5, 60) * K : 0,
      notes: "", email: "", credit_limit: int(2, 12) * (profile.key === "wholesale" ? 4000 : profile.key === "importer" ? 15000 : profile.key === "manufacturing" ? 3000 : profile.key === "exporter" ? 6000 : 500), category: pick(["A", "A", "B", "B", "C"]),
      created_at: iso(daysAgo(int(120, 540))),
    });
  }
  // A couple of intentional duplicates so the "merge duplicates" feature has something to do (distribution only)
  if (profile.riderHub) {
    const d1 = customers[3], d2 = customers[8];
    customers.push({ ...d1, id: `C-${pad(customers.length + 1, 3)}`, notes: "Added by rider sync" });
    customers.push({ ...d2, id: `C-${pad(customers.length + 1, 3)}`, notes: "Added by rider sync" });
  }
  db.customers = customers;

  // ── Vendors ──
  db.vendors = profile.vendors.map(([name, category], i) => ({
    id: `VEN-${pad(i + 1, 3)}`, name, category, contact: pick(OWNER_NAMES), mobile: phone(),
    open_bal: chance(0.3) ? int(10, 200) * K : 0, notes: "",
    country: category.includes("·") ? category.split("·")[0].trim() : profile.key === "exporter" || profile.key === "importer" ? "United States" : "",
    currency: category.includes("Indonesia") ? "IDR" : category.includes("China") ? "CNY" : category.includes("Turkey") ? "EUR" : category.includes("UAE") ? "AED" : SAMPLE_CURRENCY,
  }));

  // ── Products ──
  db.products = profile.products.map(([name, category, price, minStock, weightKg, perCarton], i) => {
    const trade = Number(price);
    const isRaw = category === "Raw Material";
    const isService = profile.key === "services";
    return {
      id: `P-${pad(i + 1, 3)}`, name, category, trade_price: trade,
      retail_price: cents(trade * (profile.key === "retail" ? 1.18 : 1.25)),
      cost_price: cents(trade * (profile.key === "exporter" ? 0.55 : 0.78)), current_stock: isService ? 0 : int(minStock, minStock * 4 + 10),
      min_stock: minStock, active: true, barcode: `880${pad(int(1000000, 9999999), 7)}${pad(i, 2)}`,
      unit: isRaw ? "kg" : isService ? "unit" : "pc", type: isRaw ? "raw" : isService ? "service" : "finished",
      created_at: iso(daysAgo(300)),
      ...(weightKg != null ? { weight_kg: weightKg, per_carton: perCarton || 1 } : {}),
    };
  });
  // make a few low / out of stock
  if (profile.key !== "services") { db.products[2].current_stock = 0; db.products[5].current_stock = Math.max(0, db.products[5].min_stock - 1); db.products[9].current_stock = 1; }
  const prodByCat = {};
  db.products.forEach(p => (prodByCat[p.category] = prodByCat[p.category] || []).push(p));
  const sellable = db.products.filter(p => p.type !== "raw");

  // ── Invoices + items + receipts ──
  const invoices = [], invoice_items = [], payments = [];
  let invNo = 1000, payNo = 1, itemId = 1;
  const exporter = profile.key === "exporter" ? makeExporterSeed({ profile, db, rnd, pick, int, chance, pad, now, DAY, ymd, iso, payments, nextPayId: () => `PAY-${pad(payNo++)}`, nextItemId: () => itemId++ }) : null;
  const invCount = profile.key === "retail" ? 130 : 170;
  for (let i = 0; i < invCount; i++) {
    const age = Math.floor(Math.pow(rnd(), 1.4) * 180); // skew towards recent
    const cust = pick(customers.slice(0, profile.custCount));
    const id = `INV-${pad(invNo++)}`;
    const nItems = int(1, 5);
    let total = 0;
    const used = new Set();
    for (let k = 0; k < nItems; k++) {
      const p = pick(sellable); if (used.has(p.id)) continue; used.add(p.id);
      const qty = profile.key === "wholesale" ? int(5, 60) : profile.key === "services" ? int(1, 3) : profile.key === "importer" ? (p.trade_price > 500 ? int(1, 4) : int(2, 15)) : profile.key === "exporter" ? int(8, 90) : int(1, 24);
      const rate = p.trade_price; const line = cents(qty * rate); total = cents(total + line);
      invoice_items.push({ id: itemId++, invoice_id: id, product_id: p.id, product_name: p.name, qty, rate, total: line, notes: "" });
    }
    let status = age > 45 ? (chance(0.88) ? "Paid" : chance(0.5) ? "Partial" : "Unpaid") : age > 20 ? (chance(0.6) ? "Paid" : chance(0.5) ? "Partial" : "Unpaid") : (chance(0.3) ? "Paid" : chance(0.25) ? "Partial" : "Unpaid");
    if (chance(0.03)) status = "VOIDED";
    const date = ymd(daysAgo(age));
    const terms = pick(profile.payTerms);
    invoices.push({ id, date, cust_id: cust.id, cust_name: cust.name, total: status === "VOIDED" ? 0 : total, status, pay_terms: terms, created_by: staffEmail(), notes: chance(0.3) ? pick(["Urgent delivery", "Repeat order", "Promo pricing applied", "Delivered by rider", "Customer pickup"]) : "", pdf_url: "", tax_rate: 0 });
    if (status === "Paid") payments.push({ id: `PAY-${pad(payNo++)}`, date: ymd(daysAgo(Math.max(0, age - int(1, 20)))), type: "Received", party_id: cust.id, ref_id: id, amount: total, notes: pick(["Cash", "Bank transfer", "Card", "Bank transfer", "Cheque"]), method: "Cash" });
    else if (status === "Partial") payments.push({ id: `PAY-${pad(payNo++)}`, date: ymd(daysAgo(Math.max(0, age - int(1, 10)))), type: "Received", party_id: cust.id, ref_id: id, amount: cents(total * (int(30, 70) / 100)), notes: "Part payment", method: "Cash" });
  }
  invoices.sort((a, b) => b.date.localeCompare(a.date));
  db.invoices = invoices; db.invoice_items = invoice_items;

  // ── Purchases + items + payments made ──
  const purchases = [], purchase_items = [];
  const purCount = exporter ? 0 : 38; // the exporter edition raises its own Rupiah invoices below
  const buyable = profile.key === "services" ? db.products : db.products.filter(p => p.type !== "service");
  for (let i = 0; i < purCount; i++) {
    const age = int(2, 175);
    const v = pick(db.vendors.slice(0, 6));
    const id = `PO-${pad(i + 1, 3)}`;
    let total = 0;
    const n = int(1, 4); const used = new Set();
    for (let k = 0; k < n; k++) {
      const p = pick(buyable); if (used.has(p.id)) continue; used.add(p.id);
      const qty = profile.key === "manufacturing" && p.type === "raw" ? int(120, 700) : profile.key === "wholesale" ? int(20, 80) : profile.key === "importer" ? (p.trade_price > 500 ? int(2, 8) : int(10, 60)) : int(6, 48);
      const rate = p.cost_price; const line = cents(qty * rate); total = cents(total + line);
      purchase_items.push({ id: itemId++, purchase_id: id, product_id: p.id, product_name: p.name, qty, rate, total: line, notes: "" });
    }
    purchases.push({ id, date: ymd(daysAgo(age)), vendor_id: v.id, total, notes: `Vendor Inv #${int(1000, 9999)}`, status: age > 10 ? "Received" : "Ordered" });
    const paidFrac = age > 40 ? (chance(0.8) ? 1 : 0.5) : age > 15 ? (chance(0.5) ? 1 : chance(0.5) ? 0.5 : 0) : (chance(0.2) ? 1 : 0);
    if (paidFrac > 0) payments.push({ id: `PAY-${pad(payNo++)}`, date: ymd(daysAgo(Math.max(0, age - int(0, 12)))), type: "Made", party_id: v.id, ref_id: id, amount: cents(total * paidFrac), notes: paidFrac === 1 ? "Full settlement" : "Part payment", method: "Bank Transfer" });
  }
  if (exporter) exporter.purchases(purchases, purchase_items);
  purchases.sort((a, b) => b.date.localeCompare(a.date));
  payments.sort((a, b) => b.date.localeCompare(a.date));
  db.vendors_purchases = purchases; db.purchase_items = purchase_items; db.payments = payments;

  // ── Expenses ──
  const expenses = [];
  for (let i = 0; i < 72; i++) {
    const cat = pick(profile.expenseCats);
    const base = /Salar|Labour/.test(cat) ? int(60, 180) * K : /Rent|Duty|Electric|Power/.test(cat) ? int(30, 120) * K : int(2, 25) * K;
    expenses.push({ id: `EXP-${pad(i + 1, 3)}`, date: ymd(daysAgo(int(0, 175))), category: cat, amount: cents(base * (profile.key === "retail" ? 0.3 : 1)), notes: pick(["Monthly", "Paid via bank", "Petty cash", "Approved by admin", "Receipt attached"]), by: staffEmail() });
  }
  expenses.sort((a, b) => b.date.localeCompare(a.date));
  db.expenses = expenses;

  // ── Settings, users, bank, cheques (all verticals) ──
  db.app_settings = [
    { key: "incentive_per_order", value: "1.50" }, { key: "monthly_target_orders", value: "120" }, { key: "bonus_amount", value: "50" }, { key: "bonus_threshold_orders", value: "150" },
    { key: "push_title_default", value: "New order update" }, { key: "push_body_default", value: "Open the app to see details." },
    { key: "email_notification_recipients", value: JSON.stringify([STAFF[0].email, STAFF[1].email]) },
    { key: "sales_tax_rate", value: "0" }, { key: "fiscal_year_start", value: "01-01" },
  ];
  db.push_subscriptions = Array.from({ length: profile.riderHub ? 6 : 0 }, () => ({ id: uuid() }));
  db.users = STAFF.map((s, i) => ({ id: `U-${i + 1}`, ...s, status: "Active", last_login: iso(daysAgo(int(0, 5))), modules: i === 0 ? "All" : i === 4 ? "Reports (read-only)" : "Operations, Finance" }));
  db.bank_accounts = [
    { id: "BA-1", name: "Main Current Account", bank: "Harbor Bank", account_no: "Ending 9012", type: "Bank", opening_balance: 24500, currency: SAMPLE_CURRENCY },
    { id: "BA-2", name: "Collections Account", bank: "City Trust Bank", account_no: "Ending 5566", type: "Bank", opening_balance: 8800, currency: SAMPLE_CURRENCY },
    { id: "BA-3", name: "Petty Cash", bank: "—", account_no: "Cash in hand", type: "Cash", opening_balance: 1250, currency: SAMPLE_CURRENCY },
    { id: "BA-4", name: "Card Payments", bank: "Card processor", account_no: "Merchant account", type: "Wallet", opening_balance: 640, currency: SAMPLE_CURRENCY },
  ];
  if (profile.key === "importer") db.bank_accounts.push({ id: "BA-5", name: "Euro Import Account", bank: "Harbor Bank", account_no: "Ending 5544", type: "Bank", opening_balance: 42000, currency: "EUR" });
  if (profile.key === "exporter") db.bank_accounts.push({ id: "BA-5", name: "Rupiah Sourcing Account", bank: "Bank Niaga Nusantara (Jakarta)", account_no: "ID-0098-7766-5544-01", type: "Bank", opening_balance: 850000000, currency: "IDR" });
  const bankTx = [];
  for (let i = 0; i < 60; i++) {
    const acc = pick(db.bank_accounts.filter(a => a.currency === SAMPLE_CURRENCY));
    const isIn = chance(0.55);
    bankTx.push({ id: `BT-${pad(i + 1, 3)}`, account_id: acc.id, date: ymd(daysAgo(int(0, 120))), type: isIn ? "Deposit" : "Withdrawal", amount: int(5, 400) * K, ref: isIn ? pick(["Customer transfer", "Cash deposit", "Cheque clearing", "Online payment"]) : pick(["Vendor payment", "Salaries", "Utility bill", "Bank charges", "Cash withdrawal"]), notes: "" });
  }
  // Payments and expenses reach the accounts by themselves, so only a few entries by the owner are typed.
  const METHOD = { Cash: ["Cash", "BA-3"], Card: ["Card", "BA-4"], Cheque: ["Cheque", "BA-2"], "Bank transfer": ["Bank Transfer", "BA-2"], "Part payment": ["Bank Transfer", "BA-2"] };
  db.payments.forEach(p => { if (p.type === "Received") [p.method, p.account_id] = METHOD[p.notes] || [p.method, "BA-2"]; else p.account_id = "BA-1"; });
  db.expenses.forEach(e => { e.account_id = e.amount < 250 ? "BA-3" : "BA-1"; });
  db.bank_transactions = bankTx.slice(0, 8).map((t, i) => ({ ...t, id: `BT-${pad(i + 1, 3)}`, purpose: "Owner's money", ref: t.type === "Deposit" ? "Owner put money in" : "Owner took money out" })).sort((a, b) => b.date.localeCompare(a.date));
  // The sample accounts start with enough to cover what the sample year spends.
  const book = bankBook({ accounts: db.bank_accounts, transactions: db.bank_transactions, payments: db.payments, expenses: db.expenses, currency: SAMPLE_CURRENCY });
  db.bank_accounts.forEach(a => { if (book.balance[a.id] < a.opening_balance) a.opening_balance += Math.ceil((a.opening_balance - book.balance[a.id]) / 1000) * 1000; });
  const cheques = [];
  for (let i = 0; i < 18; i++) {
    const received = chance(0.6);
    const party = received ? pick(customers) : pick(db.vendors);
    const due = int(-20, 45);
    cheques.push({ id: `CHQ-${pad(i + 1, 3)}`, number: String(int(100000, 999999)), bank: pick(["Harbor Bank", "City Trust Bank", "First Union Bank", "Lakeside Savings", "Summit Bank"]), party_id: party.id, party_name: party.name, type: received ? "Received" : "Issued", amount: int(20, 600) * K, date: ymd(daysAgo(int(5, 60))), due_date: ymd(now - due * DAY), status: due > 5 ? (chance(0.85) ? "Cleared" : "Bounced") : due > -5 ? "Deposited" : "Pending" });
  }
  db.cheques = cheques;
  db.audit_log = [
    { id: 1, at: iso(daysAgo(0.1)), user: STAFF[1].email, action: "Payment recorded", detail: `${payments[0]?.id} · ${SAMPLE_CURRENCY} ${payments[0]?.amount?.toLocaleString()}` },
    { id: 2, at: iso(daysAgo(0.3)), user: STAFF[2].email, action: "Invoice created", detail: invoices[0]?.id },
    { id: 3, at: iso(daysAgo(0.9)), user: STAFF[3].email, action: "Stock adjusted", detail: `${db.products[0].name} +40` },
    { id: 4, at: iso(daysAgo(1.2)), user: STAFF[0].email, action: "Vendor added", detail: db.vendors[db.vendors.length - 1].name },
    { id: 5, at: iso(daysAgo(2.1)), user: STAFF[1].email, action: "Expense saved", detail: `${expenses[0].category} · ${SAMPLE_CURRENCY} ${expenses[0].amount.toLocaleString()}` },
  ];

  // ── Rider hub (distribution) ──
  db.areas = []; db.stores = []; db.profiles = []; db.rider_locations = []; db.store_assignments = []; db.rider_areas = [];
  db.orders = []; db.order_items = []; db.returns = []; db.return_items = []; db.rider_payment_permissions = []; db.order_payment_collections = [];
  // Stores mirror customers (every vertical can use Returns)
  customers.slice(0, profile.custCount).forEach((c, i) => {
    db.stores.push({ id: uuid(), name: c.name, owner_name: c.owner_name, mobile: c.mobile, address: `Shop ${int(1, 60)}, ${c.area}, ${c.city}`, area: c.area, city: c.city, category: pick(["Grocery", "Pharmacy", "Mini Mart", "Supermarket", "Bakery", "General Store"]), gas_customer_id: c.id, latitude: 39.78 + rnd() * 0.04, longitude: -89.68 + rnd() * 0.06, payment_terms: pick(["cod", "net7", "net15", "net30"]), created_by: null, created_at: c.created_at });
  });
  if (profile.riderHub) {
    const areaRows = profile.areas.map(a => ({ id: uuid(), city: profile.cityOf(a), name: a, created_at: iso(daysAgo(200)) }));
    db.areas = areaRows;
    // unlinked rider-added stores
    ["New Shop near the Park", "Kiosk (rider added)", "Station Snack Bar"].forEach((n, i) => db.stores.push({ id: uuid(), name: n, owner_name: pick(OWNER_NAMES), mobile: phone(), address: `${profile.areas[i]} back street`, area: profile.areas[i], city: profile.cityOf(profile.areas[i]), category: "Mini Mart", gas_customer_id: null, latitude: 39.79 + rnd() * 0.03, longitude: -89.67 + rnd() * 0.05, payment_terms: "cod", created_by: null, created_at: iso(daysAgo(int(1, 15))) }));
    db.profiles = RIDER_NAMES.map((n, i) => ({ id: uuid(), full_name: n, mobile: phone(), cnic: `ID-${int(1000000, 9999999)}`, city: profile.cityOf(profile.areas[i * 2]), area: profile.areas[i * 2], bike_available: i !== 4, active: i !== 5, role: "rider", created_at: iso(daysAgo(int(60, 300))) }));
    db.rider_locations = db.profiles.map((r, i) => ({ rider_id: r.id, latitude: 39.78 + rnd() * 0.04, longitude: -89.68 + rnd() * 0.06, accuracy: int(5, 40), updated_at: iso(now - int(1, i === 5 ? 3000 : 25) * 60000) }));
    db.rider_payment_permissions = db.profiles.map((r, i) => ({ rider_id: r.id, payment_collection_enabled: i < 3, updated_at: iso(daysAgo(10)) }));
    db.profiles.forEach((r, i) => {
      db.stores.filter((s, j) => j % db.profiles.length === i).slice(0, 10).forEach(s => db.store_assignments.push({ id: uuid(), rider_id: r.id, store_id: s.id, created_at: iso(daysAgo(30)) }));
      areaRows.filter((a, j) => j % db.profiles.length === i).forEach(a => db.rider_areas.push({ id: uuid(), rider_id: r.id, area_id: a.id, created_at: iso(daysAgo(30)) }));
    });
    const statuses = ["Pending", "Approved", "Packed", "Dispatched", "Delivered", "Delivered", "Delivered", "Delivered", "Cancelled"];
    let orderNo = 5001;
    for (let i = 0; i < 140; i++) {
      const age = Math.floor(Math.pow(rnd(), 1.5) * 90);
      const rider = pick(db.profiles.slice(0, 5));
      const store = pick(db.stores);
      const status = age < 2 ? pick(["Pending", "Pending", "Approved"]) : age < 5 ? pick(["Approved", "Packed", "Dispatched", "Delivered"]) : pick(statuses);
      const id = uuid();
      let total = 0; const used = new Set();
      for (let k = 0; k < int(1, 4); k++) { const p = pick(sellable); if (used.has(p.id)) continue; used.add(p.id); const q = int(1, 12); const t = cents(q * p.trade_price); total = cents(total + t); db.order_items.push({ id: itemId++, order_id: id, product_id: p.id, product_name: p.name, quantity: q, trade_price: p.trade_price, total: t }); }
      const linkedInv = status === "Delivered" && chance(0.7) ? pick(invoices.filter(x => x.status !== "VOIDED")).id : null;
      db.orders.push({ id, order_no: orderNo++, store_id: store.id, rider_id: rider.id, total_value: total, incentive: status === "Delivered" ? 1.5 : 0, status, created_at: iso(daysAgo(age) - int(0, 36000000)), payment_status: status === "Delivered" && chance(0.65) ? "paid" : "unpaid", amount_paid: 0, gas_invoice_id: linkedInv, notes: "" });
    }
    db.orders.sort((a, b) => b.created_at.localeCompare(a.created_at));
    db.orders.filter(o => o.payment_status === "paid").slice(0, 26).forEach((o, i) => db.order_payment_collections.push({ id: uuid(), order_id: o.id, rider_id: o.rider_id, amount: o.total_value, payment_method: pick(["cash", "card", "cash", "bank"]), notes: chance(0.3) ? "Collected at shop" : "", collected_at: iso(new Date(o.created_at).getTime() + int(1, 48) * 3600000) }));
  }
  // Returns (all verticals)
  const retReasons = ["Damaged in transit", "Near expiry", "Wrong item delivered", "Customer over-ordered", "Quality complaint", "Short shelf life"];
  for (let i = 0; i < 9; i++) {
    const store = pick(db.stores); const id = uuid();
    let total = 0; const used = new Set();
    for (let k = 0; k < int(1, 3); k++) { const p = pick(sellable); if (used.has(p.id)) continue; used.add(p.id); const q = int(1, 6); total = cents(total + q * p.trade_price); db.return_items.push({ id: itemId++, return_id: id, product_id: p.id, product_name: p.name, qty: q, trade_price: p.trade_price }); }
    const linkedOrder = profile.riderHub ? pick(db.orders.filter(o => o.store_id === store.id)) : null;
    db.returns.push({ id, return_no: 301 + i, store_id: store.id, order_id: linkedOrder?.id || null, rider_id: linkedOrder?.rider_id || null, gas_invoice_id: pick(invoices.filter(x => x.cust_id === store.gas_customer_id))?.id || null, reason: pick(retReasons), total, status: i < 3 ? "Pending" : "Processed", gas_credit_id: i > 5 ? `CN-${pad(i, 3)}` : null, created_at: iso(daysAgo(int(0, 40))) });
    // Sample returns lower sales and what the customer owes, like real ones. They name no invoice, because their goods are drawn at random.
    const ret = db.returns[db.returns.length - 1], items = db.return_items.filter(x => x.return_id === id);
    items.forEach(x => { x.unit_cost = db.products.find(p => p.id === x.product_id).cost_price; });
    if (store.gas_customer_id && total > 0) Object.assign(ret, { counted: true, restocked: true, cust_id: store.gas_customer_id, date: ret.created_at.slice(0, 10), gas_invoice_id: null, allocations: [], cost: cents(items.reduce((s, x) => s + x.qty * x.unit_cost, 0)) });
  }
  db.returns.sort((a, b) => b.created_at.localeCompare(a.created_at));

  // ── Vertical-specific tables ──
  db.shipments = []; db.lcs = []; db.fx_rates = []; db.branches = []; db.pos_sales = []; db.pos_sale_items = []; db.shifts = []; db.loyalty = [];
  db.quotes = []; db.sales_orders = []; db.price_lists = []; db.projects = []; db.timesheets = []; db.retainers = []; db.staff = []; db.boms = []; db.production_orders = []; db.work_centers = [];

  if (profile.key === "importer") {
    db.fx_rates = [{ code: "EUR", name: "Euro", rate: 1.0842, prev: 1.0891 }, { code: "AED", name: "UAE Dirham", rate: 0.2723, prev: 0.2722 }, { code: "CNY", name: "Chinese Yuan", rate: 0.1391, prev: 0.1386 }, { code: "GBP", name: "British Pound", rate: 1.2685, prev: 1.2624 }];
    const ports = ["Shanghai", "Shenzhen (Yantian)", "Istanbul (Ambarli)", "Jebel Ali", "Port Klang", "Ningbo"];
    const stages = ["Quotation", "PI Confirmed", "Production", "Shipped", "At Port", "Customs", "Cleared", "In Warehouse"];
    for (let i = 0; i < 14; i++) {
      const v = db.vendors[i % 6]; const stage = i < 3 ? stages[int(0, 2)] : i < 7 ? stages[int(3, 5)] : stages[int(6, 7)];
      const cur = v.currency; const rate = db.fx_rates.find(f => f.code === cur)?.rate || 1; const fob = Math.round(int(8, 60) * 10 / rate) * 100;
      const freight = Math.round(int(1800, 4200) / rate), insurance = Math.round(fob * 0.01), fobPkr = fob * rate;
      const duty = cents(fobPkr * 0.05), st = cents((fobPkr + duty) * 0.1), clearing = int(60, 180) * K, port = int(40, 120) * K, transport = int(35, 90) * K;
      const items = []; const used = new Set(); let qty = 0;
      for (let k = 0; k < int(2, 4); k++) { const p = pick(db.products); if (used.has(p.id)) continue; used.add(p.id); const q = int(50, 600); qty += q; items.push({ product_id: p.id, product_name: p.name, qty: q, unit_price_fc: Math.round(p.cost_price / rate * 100) / 100 }); }
      const eta = daysAgo(int(-40, 30));
      db.shipments.push({ id: `SHP-${pad(i + 1, 3)}`, ref: `CGI/${new Date().getFullYear()}/${pad(i + 21, 3)}`, vendor_id: v.id, vendor_name: v.name, origin_port: pick(ports), dest_port: "Los Angeles", container: `${pick(["MSCU", "TGHU", "CMAU", "OOLU"])}${int(1000000, 9999999)}`, size: pick(["20ft", "40ft", "40ft HC"]), incoterm: pick(["FOB", "CIF", "CFR"]), currency: cur, fx_rate: rate, fob_value: fob, freight_fc: freight, insurance_fc: insurance, duty_pkr: duty, sales_tax_pkr: st, charges: [{ name: "Customs duty", amount: duty }, { name: "Import tax", amount: st }], clearing_pkr: clearing, port_charges_pkr: port, transport_pkr: transport, stage, etd: ymd(eta - 25 * DAY), eta: ymd(eta), bl_no: `BL${int(100000000, 999999999)}`, gd_no: stage === "Cleared" || stage === "In Warehouse" ? `ENT-${int(10000, 99999)}` : "", items, total_qty: qty, lc_id: i % 3 === 0 ? `LC-${pad(Math.floor(i / 3) + 1, 3)}` : null, created_at: iso(eta - 60 * DAY) });
    }
    for (let i = 0; i < 5; i++) { const s = db.shipments[i * 3]; db.lcs.push({ id: `LC-${pad(i + 1, 3)}`, number: `ILC/${int(1000, 9999)}/${new Date().getFullYear()}`, bank: pick(["Harbor Bank", "City Trust Bank", "Summit Bank"]), beneficiary: s.vendor_name, currency: s.currency, amount: s.fob_value, margin_pct: 20, status: i < 2 ? "Open" : i < 4 ? "Documents Received" : "Settled", issue_date: ymd(daysAgo(int(30, 90))), expiry: ymd(daysAgo(int(-90, -10))), shipment_id: s.id }); }
  }

  if (profile.key === "retail") {
    db.branches = [{ id: "BR-1", name: "Market Street Flagship", city: "Springfield", manager: STAFF[2].name, tills: 4 }, { id: "BR-2", name: "Riverside", city: "Springfield", manager: OWNER_NAMES[4], tills: 3 }, { id: "BR-3", name: "Station Road", city: "Springfield", manager: OWNER_NAMES[7], tills: 2 }];
    const cashiers = ["Ben Walker", "Carla Ruiz", "Ethan Cole", "Hannah Berg", "Mia Turner"];
    let rec = 10001;
    for (let i = 0; i < 260; i++) {
      const age = Math.pow(rnd(), 1.6) * 30; const br = pick(db.branches); let total = 0; const id = `R-${rec++}`; const used = new Set();
      for (let k = 0; k < int(1, 7); k++) { const p = pick(db.products); if (used.has(p.id)) continue; used.add(p.id); const q = int(1, 4); const t = cents(q * p.retail_price); total = cents(total + t); db.pos_sale_items.push({ sale_id: id, product_id: p.id, product_name: p.name, qty: q, price: p.retail_price, total: t }); }
      const disc = chance(0.15) ? cents(total * 0.05) : 0;
      db.pos_sales.push({ id, branch_id: br.id, date: iso(now - age * DAY), cashier: pick(cashiers), customer_id: chance(0.3) ? pick(customers).id : null, subtotal: total, discount: disc, tax: 0, total: cents(total - disc), method: pick(["Cash", "Cash", "Card", "Card", "Mobile wallet"]), status: chance(0.02) ? "Refunded" : "Completed", items_count: used.size });
    }
    db.pos_sales.sort((a, b) => b.date.localeCompare(a.date));
    for (let i = 0; i < 24; i++) { const br = db.branches[i % 3]; const d = daysAgo(Math.floor(i / 3)); const sales = db.pos_sales.filter(s => s.branch_id === br.id && s.date.slice(0, 10) === ymd(d)); const cash = cents(sales.filter(s => s.method === "Cash").reduce((a, s) => a + s.total, 0)); db.shifts.push({ id: `SH-${pad(i + 1, 3)}`, branch_id: br.id, date: ymd(d), cashier: pick(cashiers), opened_at: "09:00", closed_at: i < 3 ? "" : "22:00", opening_float: 200, cash_sales: cash, expected_cash: cents(200 + cash), counted_cash: i < 3 ? 0 : cents(200 + cash - (chance(0.2) ? int(50, 900) / 100 : 0)), status: i < 3 ? "Open" : "Closed", sales_count: sales.length }); }
    db.loyalty = customers.slice(0, 20).map((c, i) => ({ customer_id: c.id, card_no: `MM-${pad(1000 + i, 5)}`, points: int(100, 5000), tier: i < 4 ? "Gold" : i < 10 ? "Silver" : "Bronze", visits: int(3, 60), last_visit: ymd(daysAgo(int(0, 20))) }));
  }

  if (profile.key === "wholesale") {
    db.price_lists = [{ id: "PL-1", name: "Retail", markup: 12 }, { id: "PL-2", name: "Wholesale", markup: 6 }, { id: "PL-3", name: "Distributor (Bulk)", markup: 3 }];
    for (let i = 0; i < 16; i++) { const c = pick(customers); let total = 0; const items = []; const used = new Set(); for (let k = 0; k < int(1, 4); k++) { const p = pick(db.products); if (used.has(p.id)) continue; used.add(p.id); const q = int(10, 200); total = cents(total + q * p.trade_price); items.push({ product_id: p.id, product_name: p.name, qty: q, rate: p.trade_price }); } const age = int(0, 40); db.quotes.push({ id: `QT-${pad(i + 1, 3)}`, date: ymd(daysAgo(age)), valid_until: ymd(daysAgo(age - 14)), cust_id: c.id, cust_name: c.name, total, status: age > 14 ? pick(["Accepted", "Rejected", "Expired", "Accepted"]) : pick(["Sent", "Draft", "Sent"]), items, notes: "" }); }
    for (let i = 0; i < 22; i++) { const c = pick(customers); let total = 0; const items = []; const used = new Set(); for (let k = 0; k < int(1, 4); k++) { const p = pick(db.products); if (used.has(p.id)) continue; used.add(p.id); const q = int(10, 300); total = cents(total + q * p.trade_price); items.push({ product_id: p.id, product_name: p.name, qty: q, rate: p.trade_price }); } const age = int(0, 45); db.sales_orders.push({ id: `SO-${pad(i + 1, 3)}`, date: ymd(daysAgo(age)), cust_id: c.id, cust_name: c.name, total, status: age < 3 ? "Confirmed" : age < 8 ? pick(["Picking", "Dispatched"]) : pick(["Delivered", "Delivered", "Invoiced"]), items, delivery_date: ymd(daysAgo(age - 3)), godown: pick(["Warehouse A", "Warehouse B"]) }); }
  }

  if (profile.key === "services") {
    const staff = ["Sara Kent", "Oliver Stone", "Helen Marsh", "Zach Abbott", "Monica Allen", "Dylan Ross"];
    db.staff = staff.map((name, i) => ({ id: `STF-${pad(i + 1, 3)}`, name, role: ["Senior Developer", "Account Manager", "Designer", "Developer", "Bookkeeper", "Call Center Lead"][i], cost: [2500, 1800, 1600, 1500, 1200, 1400][i] }));
    for (let i = 0; i < 18; i++) { const c = customers[i % customers.length]; const budget = int(80, 900) * K; const age = int(5, 120); const pct = Math.min(100, Math.round(age * int(1, 3))); db.projects.push({ id: `PRJ-${pad(i + 1, 3)}`, name: pick(["Website Redesign", "Call Center Setup", "Brand Refresh", "Monthly Bookkeeping", "Lead Gen Campaign", "Mobile App MVP", "SEO Programme", "Payroll Outsourcing", "CRM Implementation"]) + ` — ${c.name.split(" ")[0]}`, cust_id: c.id, cust_name: c.name, manager: pick(staff), budget, billed: Math.round(budget * pct / 100 * 0.8), hours_est: int(40, 600), hours_logged: int(10, 500), start: ymd(daysAgo(age)), due: ymd(daysAgo(age - int(30, 120))), status: pct >= 100 ? "Completed" : age < 10 ? "Planning" : pick(["In Progress", "In Progress", "On Hold"]), progress: Math.min(100, pct) }); }
    for (let i = 0; i < 80; i++) { const p = pick(db.projects); db.timesheets.push({ id: `TS-${pad(i + 1, 3)}`, date: ymd(daysAgo(int(0, 30))), staff: pick(staff), project_id: p.id, project_name: p.name, hours: pick([2, 3, 4, 6, 8]), task: pick(["Development", "Design", "Client call", "QA", "Reporting", "Research", "Support tickets"]), billable: chance(0.8), rate: 35 }); }
    db.retainers = customers.slice(0, 9).map((c, i) => ({ id: `RET-${pad(i + 1, 3)}`, cust_id: c.id, cust_name: c.name, service: pick(["SEO Retainer", "Bookkeeping", "Social Media Mgmt", "Call Center 3 Seats", "Paid Ads Mgmt"]), monthly_fee: int(35, 250) * K, start: ymd(daysAgo(int(60, 400))), next_invoice: ymd(daysAgo(-int(1, 28))), status: i === 7 ? "Paused" : "Active", hours_included: pick([20, 40, 60, 0]) }));
  }

  if (profile.key === "manufacturing" || profile.key === "automotive") {
    const fin = db.products.filter(p => p.type === "finished"); const raw = db.products.filter(p => p.type === "raw");
    db.work_centers = profile.key === "automotive"
      ? [{ id: "WC-1", name: "Press Shop", capacity_hrs: 20, status: "Running" }, { id: "WC-2", name: "CNC Machining", capacity_hrs: 20, status: "Running" }, { id: "WC-3", name: "Heat Treatment", capacity_hrs: 16, status: "Running" }, { id: "WC-4", name: "Plating & Paint", capacity_hrs: 16, status: "Maintenance" }, { id: "WC-5", name: "Assembly", capacity_hrs: 20, status: "Running" }, { id: "WC-6", name: "Final Inspection", capacity_hrs: 16, status: "Running" }]
      : [{ id: "WC-1", name: "Injection Line A", capacity_hrs: 20, status: "Running" }, { id: "WC-2", name: "Injection Line B", capacity_hrs: 20, status: "Running" }, { id: "WC-3", name: "Blow Moulding", capacity_hrs: 16, status: "Maintenance" }, { id: "WC-4", name: "Extrusion (Bags)", capacity_hrs: 20, status: "Running" }];
    fin.forEach((f, i) => { const r1 = raw[i % 4], r2 = raw[4 + (i % 2)], r3 = raw[6]; const mat = f.trade_price * (0.5 + rnd() * 0.12); db.boms.push({ id: `BOM-${pad(i + 1, 3)}`, product_id: f.id, product_name: f.name, output_qty: 1, components: [{ product_id: r1.id, product_name: r1.name, qty: Math.max(0.1, Math.round(mat * 0.8 / r1.trade_price * 10) / 10) }, { product_id: r2.id, product_name: r2.name, qty: Math.max(0.01, Math.round(mat * 0.12 / r2.trade_price * 100) / 100) }, { product_id: r3.id, product_name: r3.name, qty: Math.max(1, Math.round(mat * 0.08 / r3.trade_price)) }], labour_cost: cents(f.trade_price * (0.08 + rnd() * 0.06)), overhead_cost: cents(f.trade_price * (0.05 + rnd() * 0.05)), scrap_pct: int(1, 4) }); });
    for (let i = 0; i < 20; i++) { const b = pick(db.boms); const qty = int(20, 300); const age = int(-10, 45); const status = age < 0 ? "Planned" : age < 4 ? "In Progress" : age < 6 ? "QC" : "Completed"; const produced = status === "Completed" ? qty : status === "QC" ? qty : status === "In Progress" ? int(1, qty - 1) : 0; db.production_orders.push({ id: `MO-${pad(i + 1, 3)}`, bom_id: b.id, product_id: b.product_id, product_name: b.product_name, qty, produced, scrap: status === "Completed" ? int(0, Math.round(qty * 0.04)) : 0, work_center: pick(db.work_centers).name, start: ymd(daysAgo(age)), due: ymd(daysAgo(age - 5)), status, priority: pick(["Normal", "Normal", "High", "Low"]) }); }
    db.production_orders.sort((a, b) => b.start.localeCompare(a.start));
  }

  db.fx_history = []; db.freight_carriers = []; db.freight_rates = []; db.local_rates = []; db.consignments = [];
  if (exporter) exporter.ops();

  db.batches = []; db.qc_inspections = []; db.complaints = []; db.tooling = [];
  if (profile.key === "automotive") {
    const fin = db.products.filter(p => p.type === "finished");
    const fitmentOf = n => n.includes("70cc") ? "70cc bikes" : n.includes("125cc") ? "125cc bikes" : n.includes("bike") ? "70cc / 125cc bikes" : n.includes("hatchback") ? "1000cc hatchback" : n.includes("sedan") ? "1300cc sedan" : n.includes("pickup") ? "Pickup / SUV" : "All cars";
    const bstat = ["In Production", "QC", "Ready", "Shipped", "Delivered", "Delivered", "Delivered"];
    for (let i = 0; i < 70; i++) {
      const age = Math.floor(Math.pow(rnd(), 1.3) * 60); const p = pick(fin); const isBike = /bike|70cc|125cc/.test(p.name);
      const status = age < 2 ? pick(["In Production", "In Production", "QC"]) : age < 5 ? pick(["QC", "Ready", "Ready"]) : pick(bstat);
      const segment = chance(0.6) ? "OEM" : "Aftermarket";
      const cust = status === "Shipped" || status === "Delivered" ? pick(customers.filter(c => segment === "OEM" ? /Assembl|Bikes Ltd|Pickup|Rickshaw/.test(c.name) : !/Assembl|Bikes Ltd|Pickup/.test(c.name))) : null;
      const qty = isBike ? int(200, 2000) : int(20, 300);
      db.batches.push({ id: `LOT-${String(26000 + i * 7 + int(0, 5))}`, part_id: p.id, part_name: p.name, category: isBike ? "Bike" : "Car", fitment: fitmentOf(p.name), qty, segment, status, customer_id: cust?.id || null, customer_name: cust?.name || "", made_on: ymd(daysAgo(age)), shipped_on: cust ? ymd(daysAgo(Math.max(0, age - 3))) : "", unit_price: p.trade_price, value: cents(qty * p.trade_price), mo_id: pick(db.production_orders)?.id || null, heat_no: `HT-${int(1000, 9999)}` });
    }
    db.batches.sort((a, b) => b.made_on.localeCompare(a.made_on));
    const stations = ["Press", "Machining", "Heat Treatment", "Plating/Paint", "Assembly", "Final"]; const inspectors = ["QC Lead Allen", "Inspector Novak", "Inspector Shaw", "Inspector Hart"];
    const defects = ["Dimension out of tolerance", "Surface finish", "Hardness below spec", "Porosity / casting void", "Thread damage", "Plating peel", "Burr not removed", "Packaging / labelling", "Crack at weld"];
    for (let i = 0; i < 95; i++) { const l = pick(db.batches); const sample = int(20, 125); const r = rnd(); const rej = r < 0.8 ? 0 : r < 0.95 ? int(1, 3) : int(4, 12); const result = rej === 0 ? "Pass" : rej <= 3 ? "Rework" : "Fail"; db.qc_inspections.push({ id: `QC-${pad(i + 1, 3)}`, lot_id: l.id, part_name: l.part_name, station: pick(stations), date: ymd(daysAgo(int(0, 45))), inspector: pick(inspectors), sample, rejected: rej, result, defects: rej ? [pick(defects), ...(chance(0.3) ? [pick(defects)] : [])] : [], notes: rej ? pick(["Lot held for 100% sorting", "Rework completed same shift", "Supplier material suspected"]) : "" }); }
    db.qc_inspections.sort((a, b) => b.date.localeCompare(a.date));
    const issues = ["Brake pad premature wear", "Clutch plate slipping", "Sprocket tooth wear", "Shock absorber oil leak", "Piston ring seizure", "Radiator core leak", "Disc warping / vibration", "Harness connector failure", "Filter bypass", "Headlamp fogging"];
    db.batches.filter(b => b.status === "Delivered").slice(0, 16).forEach((l, i) => { const age = int(1, 60); const rej = Math.max(1, Math.round(l.qty * (0.002 + rnd() * 0.015))); db.complaints.push({ id: `CMP-${pad(i + 1, 3)}`, lot_id: l.id, part_name: l.part_name, customer_id: l.customer_id, customer_name: l.customer_name, segment: l.segment, qty_shipped: l.qty, qty_rejected: rej, issue: pick(issues), date: ymd(daysAgo(age)), credit_amount: cents(rej * l.unit_price), status: age < 7 ? "Open" : age < 20 ? pick(["Investigating", "Investigating", "Credit Issued", "Rejected"]) : pick(["Closed", "Closed", "Credit Issued", "Rejected"]), root_cause: age < 7 ? "" : pick(["Heat-treat cycle short", "Supplier steel grade variance", "Operator skipped deburr", "Plating bath contamination", "Handling damage in transit"]), action: age < 7 ? "" : pick(["Process parameter locked", "Supplier CAPA raised", "100% inspection for 3 lots", "Packaging changed"]) }); });
    const tools = [["Brake pad press die", "Die"], ["Clutch plate blanking die", "Die"], ["Sprocket fine-blank die", "Die"], ["Shock tube swage tool", "Fixture"], ["Piston casting mould", "Mould"], ["Carb body die-cast mould", "Mould"], ["Radiator tank mould", "Mould"], ["Disc turning fixture", "Fixture"], ["Control arm weld jig", "Jig"], ["Harness board (sedan)", "Jig"], ["Filter can draw die", "Die"], ["Headlamp housing mould", "Mould"]];
    db.tooling = tools.map(([n, t], i) => { const life = t === "Mould" ? 500000 : t === "Die" ? 800000 : 2000000; const shots = Math.round(life * (0.1 + rnd() * 0.85)); const maintAge = int(5, 120); return { id: `TL-${pad(i + 1, 3)}`, name: n, type: t, part_name: fin[i % fin.length].name, shots, life, last_maint: ymd(daysAgo(maintAge)), next_maint_shots: Math.min(life, Math.ceil(shots / 50000) * 50000), status: shots / life > 0.85 ? "Replace Soon" : maintAge > 90 ? "Maintenance Due" : "Active", location: pick(["Press Shop", "CNC Machining", "Die-cast Bay", "Assembly", "Tool Room"]) }; });
  }

  return db;
}

// A real customer's workspace: same structure and reference tables as the sample data, but none of
// the fictional business records. Exchange rates are entered by the client. `owner` ({ name, email }) becomes the first user.
const KEEP_TABLES = new Set(["app_settings"]);
export function buildBlank(profile, owner) {
  const db = buildSeed(profile);
  for (const k of Object.keys(db)) if (Array.isArray(db[k]) && !KEEP_TABLES.has(k)) db[k] = [];
  const email = owner?.email || "";
  db.users = owner ? [{ id: "U-1", name: owner.name || email, email, role: "Owner / Admin", status: "Active", last_login: new Date().toISOString(), modules: "All" }] : [];
  db.app_settings = db.app_settings.map(s => (s.key === "email_notification_recipients" ? { ...s, value: JSON.stringify(email ? [email] : []) } : s));
  return db;
}
