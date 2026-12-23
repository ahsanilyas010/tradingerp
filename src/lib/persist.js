// Saves a tenant's workspace (the whole in-memory database + company settings) to the backend, shortly
// after every change and when the tab is hidden. Every save names the version it was made from; if a
// colleague saved in the meantime the backend refuses it (a conflict) and saving stops, so one person
// can never silently overwrite another. Status: pending | saving | saved | error | stale (newer data exists, nothing
// lost yet) | conflict (a save was refused) | dropped (an edit was made while blocked, so it will not be saved).
// The exception is quick entries from a phone (src/quick): they only add records and can be applied to any copy of the
// workspace, so when nothing else was saved we take them in, carry on, and report "merged" for the screens to refresh.
import { exportDb, getDb, loadDb, onDbChange } from "../data/mockApi.js";
import { CONFIG, onConfigChange } from "./config.js";
import { settingsTable } from "./settings.js";
import { applyEntry, numberTaken, onlyEntriesSince } from "../quick/entries.js";

export const makeSnapshot = () => ({ v: 1, db: { ...exportDb(), tax_settings: settingsTable(CONFIG.settings) }, company: { ...CONFIG.company }, config: { currency: CONFIG.currency, taxRate: CONFIG.taxRate, settings: CONFIG.settings } });

export const PERMANENT = /not authorized|read-only|not open for writing|permission denied|row-level security/i;

// Whether the open workspace has changes that are not saved yet.
let current = () => false;
export const hasUnsaved = () => current();

export function startPersistence(backend, tenantId, version0, onStatus = () => {}, { delay = 1500, poll = 20000, readOnly = false } = {}) {
  let tries = 0, timer = null, dirty = false, again = false, taking = null, saving = null, stopped = false, blocked = false, version = version0 || 0;
  // Takes in what phones added since our version. False when a colleague changed anything else.
  const takeEntries = async () => {
    const latest = await backend.loadSnapshot(tenantId), db = latest?.snapshot?.db; if (stopped || !db) return false;
    const added = onlyEntriesSince(db, version, latest.version); if (!added) return false;
    if (!dirty) loadDb({ ...getDb(), ...db }, getDb()._profile);
    else {
      if (added.some(e => !e.data || numberTaken(e))) return false;      // the same number was given twice: a person decides
      // The books just got another currency here, while the phone still used the old one: 500 rupees are not 500 dollars.
      if ((latest.snapshot.config?.currency || CONFIG.currency) !== CONFIG.currency && added.some(e => e.kind !== "stock")) return false;
      const before = exportDb();
      try { for (const e of added) await applyEntry(e, e.v, e.ref); } catch { loadDb(before, before._profile); return false; }
    }
    version = latest.version; onStatus("merged"); return true;
  };
  // Retry temporary failures (network, server) after 5s, 10s, 20s, 40s, then stop. Do not retry a refusal: the person
  // was removed, became a Viewer, or the workspace is closed, and asking again every few seconds cannot help.
  const failed = e => {
    dirty = true; onStatus("error", e.message);
    if (!PERMANENT.test(String(e.message)) && tries < 4) { clearTimeout(timer); timer = setTimeout(run, 5000 * 2 ** tries++); }
  };
  const run = async () => {
    if (stopped || blocked || !dirty) return;
    if (saving || taking) { await (saving || taking); return run(); }
    dirty = false; onStatus("saving");
    saving = backend.saveSnapshot(tenantId, makeSnapshot(), version)
      .then(v => { version = v; tries = 0; onStatus("saved"); })
      .catch(async e => {
        if (!e.conflict) return failed(e);
        dirty = true; let took;
        try { took = await takeEntries(); } catch (err) { return failed(err); }
        if (took) again = true; else { dirty = false; blocked = true; onStatus("conflict"); }
      });
    await saving; saving = null;
    if (again) { again = false; return run(); }
  };
  // Once saving is blocked (a colleague saved newer data) an edit cannot be kept: say so, do not drop it silently.
  const schedule = () => { if (readOnly) return; if (blocked) { onStatus("dropped"); return; } dirty = true; clearTimeout(timer); timer = setTimeout(run, delay); onStatus("pending"); };
  const hidden = () => { if (document.visibilityState === "hidden") { clearTimeout(timer); run(); } else look(); };
  // Notice a colleague's newer save while this person has nothing waiting to be saved.
  const look = () => {
    if (stopped || blocked || dirty || saving || taking || !backend.snapshotVersion) return;
    taking = (async () => {
      const v = await backend.snapshotVersion(tenantId); if (v == null || v <= version || stopped || dirty) return;
      if (!(await takeEntries()) && !stopped && !dirty) { blocked = true; onStatus("stale"); }
    })().catch(() => { /* offline: try again later */ }).finally(() => { taking = null; });
  };
  const watch = poll ? setInterval(look, poll) : null;
  const offDb = onDbChange(schedule), offCfg = onConfigChange(schedule);
  document.addEventListener("visibilitychange", hidden);
  current = () => !stopped && !blocked && (dirty || !!saving);
  return {
    save: async () => { if (blocked || readOnly) return; dirty = true; clearTimeout(timer); await run(); },   // save now
    flush: async () => { clearTimeout(timer); await run(); },                                    // save only if something changed
    stop() { stopped = true; clearTimeout(timer); clearInterval(watch); offDb(); offCfg(); document.removeEventListener("visibilitychange", hidden); },
  };
}
