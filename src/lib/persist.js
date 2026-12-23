// Saves a tenant's workspace (the whole in-memory database + company settings) to the backend, shortly
// after every change and when the tab is hidden. Every save names the version it was made from; if a
// colleague saved in the meantime the backend refuses it (a conflict) and saving stops, so one person
// can never silently overwrite another. Status: pending | saving | saved | error | stale (newer data exists, nothing
// lost yet) | conflict (a save was refused) | dropped (an edit was made while blocked, so it will not be saved).
import { exportDb, onDbChange } from "../data/mockApi.js";
import { CONFIG, onConfigChange } from "./config.js";

export const makeSnapshot = () => ({ v: 1, db: exportDb(), company: { ...CONFIG.company }, config: { currency: CONFIG.currency, taxRate: CONFIG.taxRate, settings: CONFIG.settings } });

const PERMANENT = /not authorized|read-only|not open for writing|permission denied|row-level security/i;

export function startPersistence(backend, tenantId, version0, onStatus = () => {}, { delay = 1500, poll = 20000, readOnly = false } = {}) {
  let tries = 0, timer = null, dirty = false, saving = null, stopped = false, blocked = false, version = version0 || 0;
  const run = async () => {
    if (stopped || blocked || !dirty) return;
    if (saving) { await saving; return run(); }
    dirty = false; onStatus("saving");
    saving = backend.saveSnapshot(tenantId, makeSnapshot(), version)
      .then(v => { version = v; tries = 0; onStatus("saved"); })
      .catch(e => { if (e.conflict) { blocked = true; onStatus("conflict"); } else {
        dirty = true; onStatus("error", e.message);
        // Retry temporary failures (network, server) after 5s, 10s, 20s, 40s, then stop. Do not retry a refusal: the person
        // was removed, became a Viewer, or the workspace is closed, and asking again every few seconds cannot help.
        if (!PERMANENT.test(String(e.message)) && tries < 4) { clearTimeout(timer); timer = setTimeout(run, 5000 * 2 ** tries++); }
      } });
    await saving; saving = null;
  };
  // Once saving is blocked (a colleague saved newer data) an edit cannot be kept: say so, do not drop it silently.
  const schedule = () => { if (readOnly) return; if (blocked) { onStatus("dropped"); return; } dirty = true; clearTimeout(timer); timer = setTimeout(run, delay); onStatus("pending"); };
  const hidden = () => { if (document.visibilityState === "hidden") { clearTimeout(timer); run(); } };
  // Notice a colleague's newer save while this person has nothing waiting to be saved.
  const watch = poll ? setInterval(async () => {
    if (stopped || blocked || dirty || saving || !backend.snapshotVersion) return;
    try { const v = await backend.snapshotVersion(tenantId); if (v != null && v > version) { blocked = true; onStatus("stale"); } } catch { /* offline: try again later */ }
  }, poll) : null;
  const offDb = onDbChange(schedule), offCfg = onConfigChange(schedule);
  document.addEventListener("visibilitychange", hidden);
  return {
    save: async () => { if (blocked || readOnly) return; dirty = true; clearTimeout(timer); await run(); },   // save now
    flush: async () => { clearTimeout(timer); await run(); },                                    // save only if something changed
    stop() { stopped = true; clearTimeout(timer); clearInterval(watch); offDb(); offCfg(); document.removeEventListener("visibilitychange", hidden); },
  };
}
