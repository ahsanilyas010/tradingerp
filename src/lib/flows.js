// The steps an order goes through. Each client can rename, reorder, remove and add steps under Company Settings. Some
// steps do something (`does`): goods leave stock, an invoice is made. Those stay in the list, and happen once per order,
// wherever the client puts them. An order remembers what was done for it (`did`), so changing the steps later never
// repeats or undoes anything for orders that are already on their way.
import { CONFIG } from "./config.js";

export const FLOWS = {
  rider_order: { label: "Rider orders", editions: ["distribution"], steps: [
    { id: "Pending" }, { id: "Approved", does: "approve", note: "A new invoice opens, filled in from the order" }, { id: "Packed" }, { id: "Dispatched" }, { id: "Delivered", does: "deliver", note: "Counts as delivered for commission and reports" }] },
  production: { label: "Production orders", editions: ["manufacturing"], steps: [
    { id: "Planned" }, { id: "In Progress", does: "materials", note: "Raw materials leave stock" }, { id: "QC" }, { id: "Completed", does: "finish", note: "Finished goods come into stock" }] },
  sales_order: { label: "Sales orders", editions: ["wholesale"], steps: [
    { id: "Confirmed" }, { id: "Picking" }, { id: "Dispatched", does: "stock_out", note: "Goods leave stock" }, { id: "Delivered" }, { id: "Invoiced", does: "invoice", note: "The invoice is made", free: true }] },
  lot: { label: "Lots", editions: ["automotive"], steps: [
    { id: "In Production" }, { id: "QC" }, { id: "Ready", does: "stock_in", note: "Finished parts come into stock" }, { id: "Shipped", does: "ship", note: "Parts leave stock and the invoice is made" }, { id: "Delivered" }] },
  // `phase` says where the goods are, for the figures about goods on the move. A step the client adds counts like the one before it.
  consignment: { label: "Consignments", editions: ["exporter"], steps: [
    { id: "Sourcing" }, { id: "Packed" }, { id: "With Cargo Co.", phase: "way" }, { id: "In Transit", phase: "way" }, { id: "Arrived", phase: "here" }, { id: "Local Delivery", phase: "here" }, { id: "Delivered", does: "stock_in", note: "Products come into stock" }] },
  shipment: { label: "Shipments", editions: ["importer"], field: "stage", steps: [
    { id: "Quotation" }, { id: "PI Confirmed" }, { id: "Production" }, { id: "Shipped", phase: "way" }, { id: "At Port", phase: "here" }, { id: "Customs", phase: "customs" }, { id: "Cleared", phase: "cleared", note: "Asks for the goods declaration number" }, { id: "In Warehouse", does: "stock_in", note: "Items come into stock" }] },
};
const fieldOf = flow => FLOWS[flow].field || "status";
export const flowsOf = edition => Object.keys(FLOWS).filter(f => FLOWS[f].editions.includes(edition));
const usual = flow => FLOWS[flow].steps.map(s => ({ ...s, name: s.id }));

/** The client's own steps, or null when they make no sense. The usual ones give undefined: there is nothing to save. */
export function cleanSteps(flow, given) {
  if (!FLOWS[flow] || !Array.isArray(given)) return null;
  const known = new Map(FLOWS[flow].steps.map(s => [s.id, s])), names = new Set(), ids = new Set(), out = [];
  for (const g of given.slice(0, 15)) {
    const name = String(g?.name ?? g?.id ?? "").trim().replace(/\s+/g, " ").slice(0, 40), id = String(g?.id || name).slice(0, 60);
    if (!name || names.has(name.toLowerCase()) || ids.has(id)) return null;
    names.add(name.toLowerCase()); ids.add(id); out.push(name === id ? { id } : { id, name });
  }
  if (out[0]?.id !== FLOWS[flow].steps[0].id) return null;
  const acts = FLOWS[flow].steps.filter(s => s.does), at = acts.map(s => out.findIndex(o => o.id === s.id));
  if (at.some(i => i < 0)) return null;
  const fixed = at.filter((_, i) => !acts[i].free);                       // for example, materials before finished goods
  if (fixed.some((x, i) => i && x < fixed[i - 1])) return null;
  // An added step may not take the name of a usual one that was left out: old orders still carry that name.
  if (out.some(o => !known.has(o.id) && [...known.keys()].some(k => k.toLowerCase() === (o.name || o.id).toLowerCase() && !ids.has(k)))) return null;
  return JSON.stringify(out) === JSON.stringify(usual(flow).map(s => ({ id: s.id }))) ? undefined : out;
}
export function cleanFlows(given, edition) {
  const out = {}; for (const f of flowsOf(edition)) { const steps = cleanSteps(f, given?.[f]); if (steps) out[f] = steps; }
  return Object.keys(out).length ? out : undefined;
}

export function stepsOf(flow) {
  const own = CONFIG.settings?.flows?.[flow]; if (!own) return usual(flow);
  return own.map(o => ({ ...FLOWS[flow].steps.find(s => s.id === o.id), id: o.id, name: o.name || o.id }));
}
/** What a step is called. An order at a step the client has removed since then still knows its name (`step_name`). */
export const stepName = (flow, id, row) => stepsOf(flow).find(s => s.id === id)?.name || row?.step_name || id;
/** The steps to filter a list by: the client's own, and removed ones that some orders are still at. */
export const stepFilters = (flow, rows) => { const steps = stepsOf(flow), gone = new Map(rows.filter(r => !steps.some(s => s.id === r[fieldOf(flow)])).map(r => [r[fieldOf(flow)], { id: r[fieldOf(flow)], name: stepName(flow, r[fieldOf(flow)], r) }])); return [...steps, ...gone.values()]; };
/** Whether a step's work was done for this order. Orders from before this was recorded went through the usual steps. */
export function isDone(flow, row, does) {
  if (row.did) return row.did.includes(does);
  const steps = FLOWS[flow].steps, now = steps.findIndex(s => s.id === row[fieldOf(flow)]);
  return now >= 0 && now >= steps.findIndex(s => s.does === does);
}
const doneList = (flow, row) => FLOWS[flow].steps.filter(s => s.does && isDone(flow, row, s.does)).map(s => s.does);
// An order that reached the end stays finished, whatever steps are added or moved later.
const ended = (flow, row) => (row.finished ?? (!row.did && row[fieldOf(flow)] === FLOWS[flow].steps.at(-1).id)) && FLOWS[flow].steps.every(s => !s.does || isDone(flow, row, s.does));
// Where the order is in the client's steps now. When its step was removed, it is after the steps it had passed.
function placeOf(flow, row, steps) {
  const now = steps.findIndex(s => s.id === row[fieldOf(flow)]); if (now >= 0) return now;
  const usual = FLOWS[flow].steps.map(s => s.id), was = usual.indexOf(row.step_after || row[fieldOf(flow)]);
  return Math.max(0, steps.findLastIndex(s => (s.does && isDone(flow, row, s.does)) || (usual.includes(s.id) && usual.indexOf(s.id) <= was)));
}
/** The step after this one, or null at the end. Work the client moved to an earlier step is caught up first. */
export function nextStep(flow, row) {
  if (ended(flow, row)) return null;
  const steps = stepsOf(flow), open = s => !(s.does && isDone(flow, row, s.does)), now = placeOf(flow, row, steps);
  return steps.find((s, i) => i <= now && s.does && open(s)) || steps.slice(now + 1).find(open) || null;
}
/** What to save on the order when it takes a step. Work that is caught up does not send the order back to that step. */
export function taken(flow, row, step) {
  const usual = id => FLOWS[flow].steps.some(s => s.id === id), steps = stepsOf(flow), at = steps.findIndex(s => s.id === step.id);
  const did = [...new Set([...doneList(flow, row), ...(step.does ? [step.does] : [])])];
  // The last usual step it passed, for when the client removes the step it is at.
  const after = usual(step.id) ? null : steps.slice(0, at).findLast(s => usual(s.id))?.id || null;
  const now = at < placeOf(flow, row, steps) ? { step_after: row.step_after ?? null, [fieldOf(flow)]: row[fieldOf(flow)], did, step_name: row.step_name ?? null }
    : { step_after: after, [fieldOf(flow)]: step.id, did, step_name: usual(step.id) ? null : step.name };
  return { ...now, finished: !nextStep(flow, { ...row, ...now, finished: false }) };
}
/** Where the goods of a consignment or shipment are: "way", "here", "customs", "cleared", or nothing before they leave and once they are in stock. */
export function phaseOf(flow, row) {
  if (isDone(flow, row, "stock_in")) return undefined;
  const usual = id => FLOWS[flow].steps.find(s => s.id === id), id = row[fieldOf(flow)], steps = stepsOf(flow);
  if (usual(id)) return usual(id).phase;
  return usual(steps.slice(0, steps.findIndex(s => s.id === id) + 1).findLast(s => usual(s.id))?.id || row.step_after)?.phase;
}
export const isFinished = (flow, row) => !nextStep(flow, row);
