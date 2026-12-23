// Sends quick entries. They wait on the phone until the workspace has them: load the newest workspace, apply what is
// waiting, save. If a colleague saves in between, the save is refused and we start again from their version, so nobody
// loses anything. Every entry has its own id and counts once, even when the answer to a save is lost on a bad line.
import { exportDb, getDb, loadDb } from "../data/mockApi.js";
import { makeSnapshot, PERMANENT } from "../lib/persist.js";
import { openWorkspace, withWorkspace } from "../lib/workspace.js";
import { applyEntry, newId } from "./entries.js";
import { makeBook, readOutbox, writeOutbox } from "./store.js";

const KEEP_SENT = 30, TIMEOUT = 25000;
const timed = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("The connection is too slow")), TIMEOUT); })]).finally(() => clearTimeout(t)); };
// Two tabs of the same phone take turns.
const oneTab = fn => (navigator.locks ? navigator.locks.request("td.quick", fn) : fn());

// No saved workspace means a first visit, but a login that is being renewed, or a closed workspace, looks the same.
// Taking that for an empty workspace would turn good entries away ("no longer in your customer list"), so we make sure.
async function newest(backend, ws) {
  const id = ws.tenant.id, first = await timed(backend.loadSnapshot(id)); if (first) return first;
  const now = await timed(backend.getWorkspace());
  if (!now) throw new Error("Please sign in again");
  if (now.tenant?.id !== id || !now.tenant.open) throw new Error("this workspace is not open for writing");
  return timed(backend.loadSnapshot(id));
}

// A phone that opened without a connection can run an older version of the app than the one that saved last. Whatever
// this version does not know about is passed on as it was.
const keepUnknown = (was, now) => ({ ...was, ...now, config: { ...was?.config, ...now.config } });

const edit = (ws, change) => { const rows = change(readOutbox(ws)); writeOutbox(ws, rows); return rows; };
const mark = (ws, id, patch) => edit(ws, rows => rows.map(r => (r.id === id ? { ...r, ...patch } : r)));
export const waiting = ws => readOutbox(ws).filter(e => e.state === "waiting");

/** Adds an entry, with amounts in `currency`, to the ones waiting on this phone. Throws when the phone cannot store it. */
export function addEntry(ws, kind, data, replaces, currency) {
  const entry = { id: newId(), kind, data, currency, at: new Date().toISOString(), by: ws.user.email, state: "waiting" };
  edit(ws, rows => {
    const rest = rows.filter(r => r.id !== replaces), sent = rest.filter(r => r.state === "saved").slice(0, KEEP_SENT);
    return [entry, ...rest.filter(r => r.state !== "saved" || sent.includes(r))];
  });
  return entry;
}
export const removeEntry = (ws, id) => edit(ws, rows => rows.filter(r => r.id !== id));

/** Loads the newest workspace and puts everything that is waiting into it. Returns what the forms need. */
export const sendWaiting = (backend, ws) => withWorkspace(() => oneTab(async () => {
  for (let turn = 0; ; turn++) {
    const loaded = await newest(backend, ws), version = loaded?.version || 0;
    openWorkspace(ws, loaded?.snapshot);
    const known = new Set((getDb().quick_entries || []).map(e => e.id)), refs = new Map(); let fresh = 0;
    for (const e of waiting(ws).reverse()) {                    // oldest first
      const before = exportDb();
      try { refs.set(e.id, await applyEntry(e, version + 1)); if (!known.has(e.id)) fresh++; }
      catch (err) { loadDb(before, ws.tenant.edition); mark(ws, e.id, { state: "problem", error: err.message }); }
    }
    if (fresh) {
      try { await timed(backend.saveSnapshot(ws.tenant.id, keepUnknown(loaded?.snapshot, makeSnapshot()), version)); }
      catch (err) { if (err.conflict && turn < 5) continue; throw err; }
    }
    const at = new Date().toISOString();
    if (refs.size) edit(ws, rows => rows.map(r => (refs.has(r.id) ? { ...r, state: "saved", ref: refs.get(r.id), savedAt: at, error: undefined } : r)));
    return makeBook(ws);
  }
}));

/**
 * Keeps sending while quick entry is open: at once, when the connection returns, when the phone is picked up again and
 * every so often. onChange({ phase, message, book }) with phase sending | ready | offline | blocked (asking again cannot help).
 */
export function startSync(backend, ws, onChange) {
  let stopped = false, busy = false, again = false, timer = null, wait = 5000;
  const run = async () => {
    if (stopped) return; if (busy) { again = true; return; }
    clearTimeout(timer); busy = true; onChange({ phase: "sending" });
    try { const book = await sendWaiting(backend, ws); wait = 5000; if (!stopped) onChange({ phase: "ready", book }); }
    catch (e) {
      const blocked = PERMANENT.test(String(e.message));
      if (!stopped) { onChange({ phase: blocked ? "blocked" : "offline", message: e.message }); if (!blocked) { timer = setTimeout(run, wait); wait = Math.min(wait * 2, 60000); } }
    }
    busy = false; if (again) { again = false; run(); }
  };
  const seen = () => { if (document.visibilityState === "visible") run(); };
  window.addEventListener("online", run); document.addEventListener("visibilitychange", seen); run();
  return { send: run, stop() { stopped = true; clearTimeout(timer); window.removeEventListener("online", run); document.removeEventListener("visibilitychange", seen); } };
}
