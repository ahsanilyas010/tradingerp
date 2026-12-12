// Exporter edition (Indonesia → Pakistan): vendor invoices and advances in Rupiah, freight
// companies with per-kg rates, consignments, local delivery inside Pakistan, landed cost per unit
// and an IDR ⇄ PKR converter. Both currencies are shown on every screen.
import { G, Kpi } from "../apt/AptCrm.jsx";
import { useTable } from "./shared.jsx";
import { fmt } from "../lib/config.js";
import { costConsignment, toPkr, fmtIdr, idrPerPkr } from "../lib/exportCalc.js";
import { useFx, perK } from "./exporter/common.jsx";
import { VendorInvoicesPage, AdvancesPage, useLedger } from "./exporter/vendors.jsx";
import { FreightRatesPage, LocalDeliveryPage } from "./exporter/freight.jsx";
import { ConsignmentsPage } from "./exporter/consignments.jsx";
import { LandedCostPage } from "./exporter/landed.jsx";
import { IdrPkrPage } from "./exporter/fx.jsx";
import { ScrollText, HandCoins, PackageCheck, Weight, ArrowLeftRight } from "lucide-react";

const DashboardExtra = ({ ctx }) => {
  const fx = useFx(ctx); const ledger = useLedger(ctx, fx);
  const [cons] = useTable("consignments", [ctx.dataVersion]); const [fr] = useTable("freight_rates", [ctx.dataVersion]); const [lr] = useTable("local_rates", [ctx.dataVersion]);
  if (!fx.ready) return null;
  const payable = ledger.reduce((s, l) => s + l.payableFc, 0);
  const open = ledger.flatMap(l => l.openAdvances);
  const costed = cons.map(c => ({ c, t: costConsignment(c, { freightRates: fr, localRates: lr }).totals }));
  const moving = costed.filter(x => ["With Cargo Co.", "In Transit", "Arrived", "Local Delivery"].includes(x.c.status));
  const kg = costed.reduce((s, x) => s + x.t.kg, 0), freight = costed.reduce((s, x) => s + x.t.freightIdr, 0);
  const perKg = kg ? freight / kg : 0;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 12 }}>
      <Kpi label="Owed to vendors" value={fmt(toPkr(payable, fx.rate))} sub={`${fmtIdr(payable)} at today's rate`} color={G.red} icon={ScrollText} />
      <Kpi label="Advances with vendors" value={fmt(open.reduce((s, a) => s + a.fc * a.rate, 0))} sub={`${open.length} open · ${fmtIdr(open.reduce((s, a) => s + a.fc, 0))}`} color={G.purple} icon={HandCoins} />
      <Kpi label="Goods on the move" value={`${Math.round(moving.reduce((s, x) => s + x.t.kg, 0)).toLocaleString()} kg`} sub={`${moving.length} consignments · ${fmt(moving.reduce((s, x) => s + x.t.landedPkr, 0))} landed`} color={G.blue} icon={PackageCheck} />
      <Kpi label="Average freight per kg" value={fmt(toPkr(perKg, fx.rate))} sub={`${fmtIdr(perKg)} across ${cons.length} consignments`} color={G.amber} icon={Weight} />
      <Kpi label="Rp 1,000 today" value={`PKR ${perK(fx.rate)}`} sub={`PKR 1 = Rp ${idrPerPkr(fx.rate).toFixed(2)}`} color={G.mid} icon={ArrowLeftRight} />
    </div>
  );
};

// Rate chip in the top bar, visible on every screen of this edition.
const TopBarExtra = ({ ctx }) => {
  const fx = useFx(ctx);
  if (!fx.ready) return null;
  return (
    <button onClick={() => ctx.setTab("idr-pkr")} title="Open the IDR ⇄ PKR converter" style={{ background: G.pale, border: `1.5px solid ${G.border}`, borderRadius: 10, height: 36, padding: ctx.isMobile ? "0 8px" : "0 11px", fontSize: 11, fontWeight: 800, color: G.dark, cursor: "pointer", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: ctx.isMobile ? 4 : 6 }}>
      <ArrowLeftRight size={ctx.isMobile ? 11 : 13} />{ctx.isMobile ? perK(fx.rate) : `Rp 1,000 = PKR ${perK(fx.rate)}`}
    </button>
  );
};

export const EXPORTER = {
  navGroups: [{ group: "Export Operations", items: [
    { id: "vendor-invoices", label: "Vendor Invoices" }, { id: "advances", label: "Vendor Advances" }, { id: "freight-rates", label: "Freight Rates" },
    { id: "consignments", label: "Consignments" }, { id: "local-delivery", label: "Local Delivery" }, { id: "landed-cost", label: "Landed Cost" }, { id: "idr-pkr", label: "IDR ⇄ PKR" },
  ] }],
  pages: { "vendor-invoices": VendorInvoicesPage, advances: AdvancesPage, "freight-rates": FreightRatesPage, consignments: ConsignmentsPage, "local-delivery": LocalDeliveryPage, "landed-cost": LandedCostPage, "idr-pkr": IdrPkrPage },
  DashboardExtra,
  TopBarExtra,
};
