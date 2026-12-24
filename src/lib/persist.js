// Saves a tenant's workspace (the whole in-memory database + company settings) to the backend, shortly after every
// change and when the tab is hidden. Every save names the version it was made from. If a colleague (or a phone) saved in
// the meantime the backend refuses it; then we load theirs, run our unsaved changes again on top (lib/merge.js) and save
// that, so nobody overwrites anybody and nobody types anything twice.
// A colleague's changes never come in under someone's hands: not while a form is open or being filled in, nor between the
// steps of one click. So everything a person does is based on the records they see, and only `replay` combines.
// Status: waiting (a colleague saved; ours follow once the open form is saved or closed) | pending | saving | saved | error | merged (a colleague's changes are in: refresh the screens; comes with notes
// for the person, usually none) | conflict (combining failed, reload) | dropped (an edit was made after that).
import { exportDb, getDb, lastAction, loadDb, onDbChange, sbPost, setRecorder } from "../data/mockApi.js";
import { CONFIG, onConfigChange, setCompany, setConfig } from "./config.js";
import { settingsOf, settingsTable } from "./settings.js";
import { currencyUse } from "./currency.js";
import { canonical, record, recordIn, replay } from "./merge.js";

export const makeSnapshot = () => ({ v: 1, db: { ...exportDb(), tax_settings: settingsTable(CONFIG.settings) }, company: { ...CONFIG.company }, config: { currency: CONFIG.currency, taxRate: CONFIG.taxRate, settings: CONFIG.settings } });

export const PERMANENT = /not authorized|read-only|not open for writing|permission denied|row-level security/i;

// Whether the open workspace has changes that are not saved yet.
let current = () => false;
export const hasUnsaved = () => current();

// ── Company settings, one value at a time, so two people can change different ones ──
const json = canonical;
function settingsNow() {
  const { lists = {}, riderRates = [], ...rest } = CONFIG.settings || {}, m = new Map([["currency", CONFIG.currency], ["taxRate", CONFIG.taxRate]]);
  for (const [k, v] of Object.entries(CONFIG.company)) m.set(`company/${k}`, v);
  for (const [k, v] of Object.entries(rest)) m.set(`settings/${k}`, v);
  for (const [k, v] of Object.entries(lists)) m.set(`lists/${k}`, v);
  for (const r of riderRates) m.set(`rates/${r.since}`, r);   // a history: both people's changes stay in it
  return m;
}
function putSettings(changes) {
  const s = JSON.parse(JSON.stringify(CONFIG.settings || {})), company = {}, top = {}; s.lists ||= {};
  for (const [path, v] of changes) {
    const [where, k] = path.split("/");
    if (where === "company") company[k] = v; else if (!k) top[where] = v;
    else if (where === "rates") s.riderRates = [...(s.riderRates || []).filter(r => r.since !== k), ...(v ? [v] : [])].sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
    else { const into = where === "lists" ? s.lists : s; if (v === undefined) delete into[k]; else into[k] = v; }
  }
  setCompany(company); setConfig({ ...top, settings: s });
}
const DECIDING = ["settings/costing", "settings/flows"];
const differing = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter(k => json(a.get(k)) !== json(b.get(k)));

const browser = typeof window !== "undefined" && typeof document !== "undefined" && !!document.querySelector;
const aFormIsOpen = () => browser && !!document.querySelector('[role="dialog"]');
const token = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function startPersistence(backend, tenantId, version0, onStatus = () => {}, { delay = 1500, poll = 20000, quiet = 300, readOnly = false, saves: saves0 = [], formOpen = aFormIsOpen } = {}) {
  let tries = 0, clashes = 0, timer = null, dirty = false, busy = null, saving = false, stopped = false, blocked = false, merging = false, behind = false, forced = false, version = version0 || 0;
  let log = [], seq = 0, group = 0;             // changes that are not saved yet; one click's changes share a group
  const me = token(); let saves = saves0;         // the last change that each of the 200 latest open workspaces saved, to recognise our own when its answer was lost
  let settings = settingsNow();
  let adding = 0;                               // "Use mine" that is still running
  let clicked = 0, draft = null;                // the last click, and what someone is typing outside a dialog

  // A click that comes while the last one is still working counts as part of it.
  const click = () => { clicked = Date.now(); if (!lastAction().running) group++; };
  const onKey = e => { if (e.key === "Enter") click(); };
  // Typing in a page (not in a search box) keeps it as it is for two minutes, a page marked data-draft until it is saved.
  const onInput = e => {
    const el = e.target, page = !!el.closest?.("[data-draft]"); if (el.closest?.('[role="dialog"]') || el.type === "search" || /search|filter/i.test(`${el.placeholder || ""} ${el.getAttribute?.("aria-label") || ""}`)) return;
    if (!page && (!el.value || !/^(text|number|tel|email|textarea)$/.test(el.type))) return;     // a filter, not something being written
    draft = { el, page, at: Date.now(), path: location.pathname };
  };
  const onClick = e => { click(); if (e.target.closest?.("[data-draft] button")) draft = { el: e.target.closest("[data-draft]"), page: true, at: Date.now(), path: location.pathname }; };
  const listen = on => { if (!browser) return; const f = window[on ? "addEventListener" : "removeEventListener"].bind(window); f("click", onClick, true); f("change", click, true); f("keydown", onKey, true); f("input", onInput, true); f("beforeunload", onLeave); };
  const onLeave = e => { if (hasUnsaved()) e.preventDefault(); };          // the browser asks before closing the tab
  listen(true);
  const drafting = () => { if (draft && (!draft.el.isConnected || draft.path !== location.pathname || (!draft.page && Date.now() - draft.at > 120000))) draft = null; return !!draft; };
  const clear = () => { const { running, ended } = lastAction(), now = Date.now(); return forced || (!running && now - ended >= quiet && now - clicked >= quiet && !formOpen() && !drafting()); };

  const recorder = (action, params) => {
    const { out, entry } = record(action, params, recordIn(getDb(), action, params), { seq: ++seq, group });
    if (!draft?.page) draft = null;             // settings being changed stay as they are until they are saved
    if (!readOnly && !blocked) log.push(entry);
    return out;
  };
  setRecorder(recorder);

  // Loads what the colleague saved and puts our unsaved changes on top. True when there is something of ours to save.
  const merge = latest => {
    const theirs = latest.snapshot, landed = (theirs.saves || []).map(m => String(m).split(".")).find(([who]) => who === me);
    if (landed) log = log.filter(e => e.seq > Number(landed[1]));
    const old = getDb(), oldSettings = settingsNow(); let result, notes;
    merging = true;
    try {
      loadDb({ ...old, ...theirs.db }, old._profile);
      const edition = old._profile, c = theirs.config || {};
      putAll({ company: theirs.company || {}, currency: c.currency || CONFIG.currency, taxRate: c.taxRate ?? CONFIG.taxRate, settings: settingsOf(theirs, edition) });
      // The books change currency only while nothing is recorded in them. When two people do both at once, an amount
      // could silently count in the wrong currency. So a change that cannot hold is left out with its whole click, and
      // so is what was typed in a currency the books do not have in the end. Exchange rates belong to one currency too.
      const ours = oldSettings.get("currency"), base = CONFIG.currency, lost = [], skip = text => lost.push({ kind: "skipped", text });
      const change = e => e.settings?.find(([path]) => path === "currency"), switched = log.filter(change), moves = switched.length > 0 && ours !== base;
      const taken = currencyUse(getDb()).locked, holds = moves && !taken && change(switched[0])[1] === base, groups = switched.map(e => e.group);
      if (moves && !holds) { log = log.filter(e => !groups.includes(e.group)); skip(`${taken ? `A colleague recorded an entry in ${base}` : `A colleague changed the currency of your books to ${base}`} at the same time, so the currency of your books was not changed to ${ours}. The other settings you saved with it were not kept either.`); }
      const clean = exportDb(), amounts = db => currencyUse(db).documents.reduce((n, x) => n + x.count, 0), isRate = e => ["fx_rates", "fx_history"].includes(e.params?.table);
      // How stock is costed and which steps orders take decide what an action does, so our own change of them counts from
      // when it was made. It is put back after that: whether it stays is settled below, with the other settings.
      const before = DECIDING.map(path => [path, settingsNow().get(path)]);
      result = replay(log, changes => putSettings(changes.filter(([path, was]) => DECIDING.includes(path) && json(settingsNow().get(path)) === json(was)).map(([path, , v]) => [path, v])));
      putSettings(before);
      if (ours !== base && !holds && (amounts(getDb()) > amounts(clean) || log.some(isRate))) {
        loadDb(clean, edition); result = { entries: [], notes: [] };
        skip(moves ? `What you had just entered in ${ours} was not saved, because your books are in ${base}. Please enter it again in ${base}.` : `A colleague changed the currency of your books from ${ours} to ${base} at the same time, so what you had just entered was not saved. Please enter it again in ${base}.`);
      }
      if (holds) {
        const db = getDb(), old = (clean.fx_rates || []).filter(r => db.fx_rates?.some(x => json(x) === json(r))).map(r => r.code);
        if (old.length) { db.fx_rates = db.fx_rates.filter(r => !old.includes(r.code)); db.fx_history = (db.fx_history || []).filter(r => !old.includes(r.code)); skip(`A colleague entered exchange rates in ${base} at the same time (${old.join(", ")}). They were removed, because your books are now in ${ours}. Please enter them again.`); }
      }
      notes = [...lost, ...result.notes];
      const now = settingsNow(), mine = log.filter(e => e.settings), put = [];
      const kept = mine.map(e => ({ ...e, settings: e.settings.filter(([path, was, v]) => {
        if (json(now.get(path)) === json(v)) return false;
        if (json(now.get(path)) !== json(was)) { notes.push({ kind: "field", what: "Company Settings", fields: [{ field: path.split("/").at(-1), mine: text(v), theirs: text(now.get(path)) }], settings: [[path, v]] }); return false; }
        put.push([path, v]); now.set(path, v); return true;
      }) })).filter(e => e.settings.length);
      if (put.length) putSettings(put);
      log = [...result.entries, ...kept].sort((a, b) => a.seq - b.seq);
    } catch (e) { loadDb(old, old._profile); putAll({ settings: {} }); putSettings(oldSettings); throw e; } finally { merging = false; }
    settings = settingsNow();
    version = latest.version; saves = theirs.saves || [];
    onStatus("merged", notes);
    return log.length > 0;
  };
  const putAll = ({ company, ...config }) => { if (company) setCompany(company); setConfig(config); };
  const text = v => (Array.isArray(v) ? v.map(x => (x?.name ? `${x.name} ${x.rate}` : x)).join(", ") : v == null || v === "" ? "(empty)" : typeof v === "object" ? JSON.stringify(v) : String(v));

  // Retry temporary failures (network, server) after 5s, 10s, 20s, 40s, then stop. Do not retry a refusal: the person
  // was removed, became a Viewer, or the workspace is closed, and asking again every few seconds cannot help.
  const failed = e => {
    dirty = true; onStatus("error", e.message);
    if (!PERMANENT.test(String(e.message)) && tries < 4) { clearTimeout(timer); timer = setTimeout(run, 5000 * 2 ** tries++); }
  };
  // One try. True when there is more to save at once.
  const attempt = async () => {
    if (behind) return catchUp();
    dirty = false; saving = true; onStatus("saving");
    const upTo = seq, marks = [...saves.filter(m => !String(m).startsWith(`${me}.`)).slice(-199), `${me}.${upTo}`];
    try {
      version = await backend.saveSnapshot(tenantId, { ...makeSnapshot(), saves: marks }, version);
      log = log.filter(e => e.seq > upTo); saves = marks; tries = 0; clashes = 0; onStatus(dirty ? "pending" : "saved");
      return false;
    } catch (e) {
      if (!e.conflict) { failed(e); return false; }
      dirty = true;
      if (++clashes > 8) { clashes = 0; failed(new Error("many people are saving at once, trying again")); return false; }
      behind = true; return catchUp();
    }
  };
  // Takes in the colleague's save that ours ran into, as soon as nobody is in the middle of something.
  const catchUp = async () => {
    dirty = true;
    if (!clear()) return later();
    let latest;
    try { latest = await backend.loadSnapshot(tenantId); if (!latest?.snapshot?.db) throw new Error("the newest data could not be loaded"); } catch (err) { failed(err); return false; }
    if (stopped) return false;
    if (!clear()) return later();
    try { dirty = merge(latest); behind = false; } catch (err) { console.error("Could not combine changes", err); dirty = false; blocked = true; onStatus("conflict"); return false; }
    if (!dirty) onStatus("saved");
    return dirty;
  };
  const later = () => { if (formOpen() || drafting()) onStatus("waiting"); clearTimeout(timer); timer = setTimeout(run, Math.max(quiet, 5)); return false; };
  const run = async () => {
    if (stopped || blocked) return;
    if (busy && (saving || dirty)) { await busy; return run(); }     // a save on its way may still be refused, so wait for its answer
    if (!dirty) return;
    let more; busy = attempt().then(m => { more = m; }).finally(() => { busy = null; saving = false; }); await busy;
    if (more) return run();
  };
  // Once saving is blocked an edit cannot be kept: say so, do not drop it silently.
  const schedule = () => { if (readOnly || merging) return; if (blocked) { onStatus("dropped"); return; } dirty = true; clearTimeout(timer); timer = setTimeout(run, delay); onStatus("pending"); };
  const settingsChanged = () => {
    if (merging || readOnly) return;
    draft = null;
    const now = settingsNow(), changed = differing(settings, now);
    if (!changed.length) return;
    if (!blocked) log.push({ settings: changed.map(p => [p, settings.get(p), now.get(p)]), seq: ++seq, group });
    settings = now; schedule();
  };
  const hidden = () => { if (document.visibilityState === "hidden") { clearTimeout(timer); run(); } else look(); };
  // Take in a colleague's newer save while this person has nothing waiting to be saved.
  const look = () => {
    if (stopped || blocked || dirty || busy || !backend.snapshotVersion || !clear()) return;
    busy = (async () => {
      const v = await backend.snapshotVersion(tenantId); if (v == null || v <= version || stopped || dirty) return;
      const latest = await backend.loadSnapshot(tenantId); if (!latest?.snapshot?.db || stopped || dirty || !clear()) return;
      if (merge(latest)) dirty = true;
    })().catch(() => { /* offline: try again later */ }).finally(() => { busy = null; if (dirty) { clearTimeout(timer); timer = setTimeout(run, delay); } });
  };
  const watch = poll ? setInterval(look, poll) : null;
  const offDb = onDbChange(schedule), offCfg = onConfigChange(settingsChanged);
  document.addEventListener("visibilitychange", hidden);
  current = () => !stopped && !blocked && (dirty || saving || adding > 0);
  return {
    save: async () => { if (blocked || readOnly) return; dirty = true; clearTimeout(timer); await run(); },   // save now
    flush: async () => { clearTimeout(timer); forced = true; try { await run(); } finally { forced = false; } },   // save only if something changed, without waiting for an open form
    click,                                       // the person did something new (called by the page itself in a browser)
    // False when it has to wait: it redraws the screens, which would empty a form that is being filled in.
    useMine: note => {
      if (formOpen() || drafting()) return false;
      const tell = text => onStatus("merged", text ? [{ kind: "skipped", text }] : []);
      click();
      if (note.settings?.some(([path]) => path === "currency") && currencyUse(getDb()).locked) { tell("Your books already have entries, so their currency can no longer change."); return true; }
      if (note.settings) { putSettings(note.settings); tell(); return true; }
      const { action, params, edit } = note.mine, doc = action === "upsert_payment" && params.payment.ref_id, list = doc && getDb()[params.payment.type === "Received" ? "invoices" : "vendors_purchases"].find(d => d.id === doc);
      if ((edit && !recordIn(getDb(), action, params)) || (doc && (!list || list.status === "VOIDED"))) { tell(`${note.what || doc} was deleted or voided in the meantime, so your change was not saved.`); return true; }
      adding++; sbPost(action, params).then(() => tell(), e => tell(e.message)).finally(() => { adding--; });
      return true;
    },
    stop() {
      stopped = true; log = []; setRecorder(null, recorder); clearTimeout(timer); clearInterval(watch); offDb(); offCfg();
      document.removeEventListener("visibilitychange", hidden); listen(false);
    },
  };
}
