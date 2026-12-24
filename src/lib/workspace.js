// Opens a customer's workspace in memory from what is saved online (or its starting contents, on the first visit).
import { loadDb, setCurrentUser } from "../data/mockApi.js";
import { buildSeed, buildBlank } from "../data/seed.js";
import { PROFILES } from "../data/profiles.js";
import { setCompany, setConfig } from "./config.js";
import { settingsOf } from "./settings.js";

const daysLeft = t => Math.ceil((new Date(t).getTime() - Date.now()) / 864e5);

// The sample edition's address and tax numbers must never appear on a real business's invoices, so they are left empty
// until the business fills in its own (also in workspaces that saved the sample ones before this was fixed).
function ownCompany(sample, saved, name) {
  const own = { name: saved?.name || name };
  for (const k of Object.keys(sample)) if (k !== "name") own[k] = saved?.[k] && saved[k] !== sample[k] ? saved[k] : "";
  return own;
}

// A workspace that opened with sample data. Samples are recognised by their number and name together, so a client's own
// customer C-001 is not taken for one. `own` counts the main records that did not come with the samples.
const MAIN = ["customers", "vendors", "products", "invoices", "vendors_purchases", "expenses"], NAMED = ["customers", "vendors", "products"], known = {};
export function sampleRecords(db, edition) {
  const k = known[edition] ||= (seed => ({ ids: Object.fromEntries(MAIN.map(t => [t, new Set(seed[t].map(r => r.id))])), names: new Set(NAMED.flatMap(t => seed[t].map(r => `${t} ${r.id} ${r.name}`))) }))(buildSeed(PROFILES[edition] || PROFILES.distribution));
  return { found: NAMED.some(t => (db?.[t] || []).some(r => k.names.has(`${t} ${r.id} ${r.name}`))), own: MAIN.reduce((n, t) => n + (db?.[t] || []).filter(r => !k.ids[t].has(r.id)).length, 0) };
}

// Replaces every record in the saved workspace with an empty one, so a client who tried the samples can start for real.
// The company details, settings and team stay. It writes over the newest save only: when a colleague saves at the same
// moment the backend refuses, and nothing is removed.
export async function removeAllRecords(backend, ws) {
  const { tenant: t, user } = ws, profile = PROFILES[t.edition] || PROFILES.distribution, latest = await backend.loadSnapshot(t.id);
  if (!latest?.snapshot?.db) throw new Error("The workspace could not be loaded.");
  const { db } = latest.snapshot, blank = buildBlank(profile, { name: user.name, email: user.email });
  const usual = new Map(buildSeed(profile).app_settings.map(x => [x.key, x.value]));
  const changed = (db.app_settings || []).filter(x => x.value !== usual.get(x.key)), keys = new Set(changed.map(x => x.key));
  const tables = Object.fromEntries(Object.keys(db).filter(k => Array.isArray(db[k])).map(k => [k, []]));   // also tables that this version does not know
  const empty = { ...tables, ...blank, _profile: t.edition, app_settings: [...blank.app_settings.filter(x => !keys.has(x.key)), ...changed], ...(db.tax_settings ? { tax_settings: db.tax_settings } : {}) };
  await backend.saveSnapshot(t.id, { ...latest.snapshot, db: empty }, latest.version);
}

export function openWorkspace(ws, snap) {
  const t = ws.tenant, profile = PROFILES[t.edition] || PROFILES.distribution;
  const owner = { name: ws.user.name, email: ws.user.email };
  const base = buildBlank(profile, owner);
  const sample = () => { const s = buildSeed(profile); return { ...s, users: [{ id: "U-0", name: owner.name, email: owner.email, role: "Owner / Admin", status: "Active", last_login: new Date().toISOString(), modules: "All" }, ...s.users.slice(1)] }; };
  loadDb(snap?.db ? { ...base, ...snap.db } : t.seed_mode === "blank" ? base : sample(), t.edition);
  setCompany(ownCompany(profile.company, snap?.company, t.name));
  setConfig({ currency: snap?.config?.currency || "PKR", taxRate: snap?.config?.taxRate ?? 18, settings: settingsOf(snap, t.edition), vertical: t.edition, tenant: { id: t.id, role: ws.role, plan: t.plan, status: t.status, daysLeft: t.status === "trial" ? daysLeft(t.trial_ends_at) : null } });
  setCurrentUser({ email: owner.email, displayName: owner.name });
}

// The workspace is held in memory once per page, and the full screens and quick entry both use it. Whoever loads,
// changes and saves it as one step does so in here, one at a time.
let last = Promise.resolve();
export function withWorkspace(fn) { const p = last.then(fn); last = p.catch(() => {}); return p; }
