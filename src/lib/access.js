// Screen access by role. Every screen (menu id) belongs to one category; every role opens a set of
// categories. A screen that is not listed here is only opened by the owner and admins (fail closed),
// so a newly added screen never leaks to a restricted role by accident.
//
// This controls what people SEE and can open in the app. It is not a data-security boundary: a
// workspace's data is one snapshot that every member of that workspace can load. Do not give a login
// to someone you would not trust with that business's figures.

export const CATEGORIES = {
  overview:   { label: "Overview",   eg: "Dashboard, alerts, team list, own settings" },
  sales:      { label: "Sales",      eg: "Customers, invoices, payments, returns, quotations, POS, riders, projects" },
  purchasing: { label: "Purchasing", eg: "Purchases, vendors, shipments, freight (no payments or amounts owed)" },
  stock:      { label: "Stock & production", eg: "Inventory, bills of material, production, lots, quality, tooling" },
  finance:    { label: "Finance",    eg: "Expenses, vendor payments and advances, P&L, AR/AP, bank, cheques, ledger, tax, landed cost" },
  reports:    { label: "Reports",    eg: "Reports" },
  admin:      { label: "Administration", eg: "Users & roles, audit log, company settings" },
};
const ALL = Object.keys(CATEGORIES);

export const ROLES = {
  owner:       { label: "Owner",        desc: "Everything, including settings and the team", cats: ALL },
  admin:       { label: "Admin",        desc: "Everything, and manages the team", cats: ALL },
  member:      { label: "Staff",        desc: "Sales, purchasing and stock. No finance or settings", cats: ["overview", "sales", "purchasing", "stock", "reports"] },
  accounts:    { label: "Accounts",     desc: "Sales, purchasing, finance and reports. No settings", cats: ["overview", "sales", "purchasing", "finance", "reports"] },
  sales:       { label: "Sales",        desc: "Customers, invoices, payments and the sales screens only", cats: ["overview", "sales"] },
  storekeeper: { label: "Store keeper", desc: "Inventory, production, purchasing and receiving goods", cats: ["overview", "stock", "purchasing"] },
  viewer:      { label: "Viewer",       desc: "Read-only: dashboard, reports and the team list", cats: ["overview", "reports"], readOnly: true },
};
// Roles that can be given to an invited or existing person (the owner is whoever registered).
export const ASSIGNABLE = ["admin", "member", "accounts", "sales", "storekeeper", "viewer"];
export const MANAGERS = ["owner", "admin"];

const SCREEN = {
  dashboard: "overview", quick: "overview", alerts: "overview", team: "overview", "my-settings": "overview",
  customers: "sales", invoices: "sales", payments: "sales", returns: "sales", quotes: "sales", "sales-orders": "sales", "price-lists": "sales", credit: "sales",
  pos: "sales", "pos-sales": "sales", shifts: "sales", loyalty: "sales", branches: "sales", projects: "sales", timesheets: "sales", retainers: "sales", staff: "sales", oem: "sales", complaints: "sales",
  "rider-orders": "sales", "rider-stores": "sales", riders: "sales", locations: "sales", "rider-products": "sales", "store-assign": "sales", areas: "sales", "rider-reports": "sales",
  purchases: "purchasing", vendors: "purchasing", suppliers: "purchasing", shipments: "purchasing", consignments: "purchasing", "freight-rates": "purchasing", "local-delivery": "purchasing",
  inventory: "stock", products: "stock", barcodes: "stock", boms: "stock", production: "stock", "raw-materials": "stock", "work-centers": "stock", batches: "stock", quality: "stock", tooling: "stock",
  "vendor-invoices": "finance", advances: "finance",   // record and settle payments to vendors
  expenses: "finance", pnl: "finance", arap: "finance", bank: "finance", cheques: "finance", cashflow: "finance", ledger: "finance", tax: "finance", currencies: "finance", "idr-pkr": "finance", landedcost: "finance", "landed-cost": "finance", lcs: "finance", "rider-commission": "finance",
  reports: "reports",
  users: "admin", audit: "admin", settings: "admin", "rider-config": "admin",
};
export const SCREEN_CATEGORY = SCREEN;

export const roleInfo = role => ROLES[role] || null;
// A role of null/undefined means the public demo or no restriction: everything is open.
export const canDo = (role, category) => !role || !ROLES[role] ? !role : ROLES[role].cats.includes(category);
export const canOpen = (role, screenId) => {
  if (!role) return true;
  const cat = SCREEN[screenId];
  return cat ? canDo(role, cat) : role === "owner" || role === "admin";
};
export const isReadOnly = role => !!ROLES[role]?.readOnly;
