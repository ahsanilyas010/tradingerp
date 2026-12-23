// Exporter edition: buy abroad in any currency, ship, deliver. Vendor invoices and advances, freight companies with per-kg
// rates, consignments, local delivery, landed cost per unit and exchange rates. Amounts are shown in the document's own
// currency and in the currency the books are kept in. Countries, cities and currencies are the client's (lib/settings.js).
import { G, Kpi } from "../apt/AptCrm.jsx";
import { useTable } from "./shared.jsx";
import { useFx } from "./money.jsx";
import { fmt, fmtCur } from "../lib/config.js";
import { costConsignment, byCurrency, sumBase } from "../lib/exportCalc.js";
import { VendorInvoicesPage, AdvancesPage, useLedger } from "./exporter/vendors.jsx";
import { FreightRatesPage, LocalDeliveryPage } from "./exporter/freight.jsx";
import { ConsignmentsPage } from "./exporter/consignments.jsx";
import { LandedCostPage } from "./exporter/landed.jsx";
import { RatesPage } from "./exporter/fx.jsx";
import { ScrollText, HandCoins, PackageCheck, Weight, ArrowLeftRight } from "lucide-react";

const DashboardExtra = ({ ctx }) => {
  const fx = useFx(ctx); const ledger = useLedger(ctx);
  const [cons] = useTable("consignments", [ctx.dataVersion]); const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]);
  if (!fx.ready) return null;
  const payable = byCurrency(ledger.flatMap(l => l.payable)), open = ledger.flatMap(l => l.openAdvances), list = parts => parts.map(x => fmtCur(x.fc, x.currency)).join(" + ");
  const costed = cons.map(c => ({ c, t: costConsignment(c, { freightRates: fr, localRates: lr, rateOf: fx.rateOf }).totals }));
  const moving = costed.filter(x => ["With Cargo Co.", "In Transit", "Arrived", "Local Delivery"].includes(x.c.status));
  const kg = costed.reduce((s, x) => s + x.t.kg, 0), perKg = kg ? costed.reduce((s, x) => s + x.t.freightBase, 0) / kg : 0;
  const [unit, worth] = fx.text().split(" = ");
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 12 }}>
      <Kpi label="Owed to vendors" value={fmt(sumBase(payable, fx.rateOf))} sub={payable.length ? `${list(payable)} at today's rate` : "nothing unpaid"} color={G.red} icon={ScrollText} />
      <Kpi label="Advances with vendors" value={fmt(open.reduce((s, a) => s + a.fc * a.rate, 0))} sub={[`${open.length} open`, list(byCurrency(open))].filter(Boolean).join(" · ")} color={G.purple} icon={HandCoins} />
      <Kpi label="Goods on the move" value={`${Math.round(moving.reduce((s, x) => s + x.t.kg, 0)).toLocaleString()} kg`} sub={`${moving.length} consignments · ${fmt(moving.reduce((s, x) => s + x.t.landedBase, 0))} landed`} color={G.blue} icon={PackageCheck} />
      <Kpi label="Average freight per kg" value={fmt(perKg)} sub={`across ${cons.length} consignments`} color={G.amber} icon={Weight} />
      <Kpi label={fx.rate ? `${unit} today` : `${fx.currency} today`} value={fx.rate ? worth : "No rate yet"} sub={fx.rate ? fx.inverse() : "Enter it under Exchange Rates"} color={G.mid} icon={ArrowLeftRight} />
    </div>
  );
};

// Rate chip in the top bar, visible on every screen of this edition.
const TopBarExtra = ({ ctx }) => {
  const fx = useFx(ctx);
  if (!fx.ready) return null;
  return (
    <button onClick={() => ctx.setTab("idr-pkr")} title="Open exchange rates" style={{ background: G.pale, border: `1.5px solid ${G.border}`, borderRadius: 10, height: 36, padding: ctx.isMobile ? "0 8px" : "0 11px", fontSize: 11, fontWeight: 800, color: G.dark, cursor: "pointer", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: ctx.isMobile ? 4 : 6 }}>
      <ArrowLeftRight size={ctx.isMobile ? 11 : 13} />{!fx.rate ? "Set rate" : ctx.isMobile ? fx.text().split(" ").pop() : fx.text()}
    </button>
  );
};

// "idr-pkr" is the Exchange Rates page. The id is from when it did one pair only, and stays because people's saved start
// page and bookmarks use it.
export const EXPORTER = {
  navGroups: [{ group: "Export Operations", items: [
    { id: "vendor-invoices", label: "Vendor Invoices" }, { id: "advances", label: "Vendor Advances" }, { id: "freight-rates", label: "Freight Rates" },
    { id: "consignments", label: "Consignments" }, { id: "local-delivery", label: "Local Delivery" }, { id: "landed-cost", label: "Landed Cost" }, { id: "idr-pkr", label: "Exchange Rates" },
  ] }],
  pages: { "vendor-invoices": VendorInvoicesPage, advances: AdvancesPage, "freight-rates": FreightRatesPage, consignments: ConsignmentsPage, "local-delivery": LocalDeliveryPage, "landed-cost": LandedCostPage, "idr-pkr": RatesPage },
  DashboardExtra,
  TopBarExtra,
};
