// Assembles a business-edition config: profile vocabulary + nav groups + extension pages.
import { PROFILES } from "../data/profiles.js";
import { SHARED_PAGES } from "./shared.jsx";
import { Truck, Ship, Store, Warehouse, Briefcase, Factory, Car, PlaneTakeoff } from "lucide-react";
import { IMPORTER } from "./importer.jsx";
import { RETAIL } from "./retail.jsx";
import { WHOLESALE, QuotesPage } from "./wholesale.jsx";
import { SERVICES } from "./services.jsx";
import { MANUFACTURING } from "./manufacturing.jsx";
import { AUTOMOTIVE } from "./automotive.jsx";
import { EXPORTER } from "./exporter.jsx";
import { ProductsPage } from "./products.jsx";
import { SettingsPage } from "./settings.jsx";

const ICONS = { truck: Truck, ship: Ship, store: Store, warehouse: Warehouse, briefcase: Briefcase, factory: Factory, car: Car, plane: PlaneTakeoff };
const EXT = { importer: IMPORTER, retail: RETAIL, wholesale: WHOLESALE, services: SERVICES, manufacturing: MANUFACTURING, automotive: AUTOMOTIVE, exporter: EXPORTER };

export function getVertical(key) {
  const p = PROFILES[key] || PROFILES.distribution;
  const ext = EXT[key] || {};
  const extra = [...(p.key === "wholesale" ? [] : [{ group: "Sales", items: [{ id: "quotes", label: "Quotations" }] }]), ...(ext.navGroups || [])];   // wholesale lists them with its orders
  return {
    key: p.key, label: p.label, title: p.title, blurb: p.blurb, accent: p.accent, riderHub: p.riderHub,
    company: p.company, customerWord: p.customerWord, customerWordPlural: p.customerWordPlural,
    defaultCity: p.cityOf(p.areas[0]),
    LogoIcon: ICONS[p.icon],
    // Distribution keeps its products in the Rider Hub; every other edition gets the shared Products screen.
    navGroups: p.riderHub ? extra : [{ group: "Catalogue", items: [{ id: "products", label: "Products" }] }, ...extra],
    pages: { ...SHARED_PAGES, products: ProductsPage, quotes: QuotesPage, settings: SettingsPage, ...(ext.pages || {}) },
    DashboardExtra: ext.DashboardExtra || null,
    TopBarExtra: ext.TopBarExtra || null,
  };
}
export const VERTICAL_LIST = Object.values(PROFILES).map(p => ({ ...p, LogoIcon: ICONS[p.icon] }));
