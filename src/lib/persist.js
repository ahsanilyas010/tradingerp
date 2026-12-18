// Saves a tenant's workspace (the whole in-memory database + company settings) to the backend,
// shortly after every change and when the tab is hidden. Last write wins.
import { exportDb, onDbChange } from "../data/mockApi.js";
import { CONFIG, onConfigChange } from "./config.js";

export const makeSnapshot = () => ({ v: 1, db: exportDb(), company: { ...CONFIG.company }, config: { currency: CONFIG.currency, taxRate: CONFIG.taxRate } });

export function startPersistence(backend, tenantId, onStatus = () => {}, delay = 1500) {
  let timer = null, dirty = false, saving = null, stopped = false;
  const run = async () => {
    if (stopped || !dirty) return;
    if (saving) { await saving; return run(); }
    dirty = false; onStatus("saving");
    saving = backend.saveSnapshot(tenantId, makeSnapshot()).then(() => onStatus("saved")).catch(e => { dirty = true; onStatus("error", e.message); });
    await saving; saving = null;
  };
  const schedule = () => { dirty = true; clearTimeout(timer); timer = setTimeout(run, delay); onStatus("pending"); };
  const hidden = () => { if (document.visibilityState === "hidden") { clearTimeout(timer); run(); } };
  const offDb = onDbChange(schedule), offCfg = onConfigChange(schedule);
  document.addEventListener("visibilitychange", hidden);
  return {
    save: async () => { dirty = true; clearTimeout(timer); await run(); },   // save now
    flush: async () => { clearTimeout(timer); await run(); },                // save only if something changed
    stop() { stopped = true; clearTimeout(timer); offDb(); offCfg(); document.removeEventListener("visibilitychange", hidden); },
  };
}
