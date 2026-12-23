// The steps an order goes through. Each client can rename, reorder, remove and add steps under Company Settings. Some
// steps do something (`does`): goods leave stock, an invoice is made. Those stay in the list, and happen once per order,
// wherever the client puts them. An order remembers what was done for it (`did`), so changing the steps later never
// repeats or undoes anything for orders that are already on their way.
import { CONFIG } from "./config.js";

export const FLOWS = {
  production: { label: "Production orders", editions: ["manufacturing"], steps: [
    { id: "Planned" }, { id: "In Progress", does: "materials", note: "Raw materials leave stock" }, { id: "QC" }, { id: "Completed", does: "finish", note: "Finished goods come into stock" }] },
  sales_order: { label: "Sales orders", editions: ["wholesale"], steps: [
    { id: "Confirmed" }, { id: "Picking" }, { id: "Dispatched", does: "stock_out", note: "Goods leave stock" }, { id: "Delivered" }, { id: "Invoiced", does: "invoice", note: "The invoice is made", free: true }] },
  lot: { label: "Lots", editions: ["automotive"], steps: [
    { id: "In Production" }, { id: "QC" }, { id: "Ready", does: "stock_in", note: "Finished parts come into stock" }, { id: "Shipped", does: "ship", note: "Parts leave stock and the invoice is made" }, { id: "Delivered" }] },
};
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
export const stepName = (flow, id) => stepsOf(flow).find(s => s.id === id)?.name || id;
/** Whether a step's work was done for this order. Orders from before this was recorded went through the usual steps. */
export function isDone(flow, row, does) {
  if (row.did) return row.did.includes(does);
  const steps = FLOWS[flow].steps, now = steps.findIndex(s => s.id === row.status);
  return now >= 0 && now >= steps.findIndex(s => s.does === does);
}
const doneList = (flow, row) => FLOWS[flow].steps.filter(s => s.does && isDone(flow, row, s.does)).map(s => s.does);
/** The step after this one, or null at the end. Work the client moved to an earlier step is caught up first. */
export function nextStep(flow, row) {
  const steps = stepsOf(flow), open = s => !(s.does && isDone(flow, row, s.does)); let now = steps.findIndex(s => s.id === row.status);
  if (now < 0) now = steps.findLastIndex(s => s.does && !open(s));         // its step was removed: go on after the last work done
  return steps.find((s, i) => i <= now && s.does && open(s)) || steps.slice(now + 1).find(open) || null;
}
/** What to save on the order when it takes a step. */
export const taken = (flow, row, step) => ({ status: step.id, did: [...new Set([...doneList(flow, row), ...(step.does ? [step.does] : [])])] });
export const isFinished = (flow, row) => !nextStep(flow, row);
