// Opens a customer's workspace in memory from what is saved online (or its starting contents, on the first visit).
import { loadDb, setCurrentUser } from "../data/mockApi.js";
import { buildSeed, buildBlank } from "../data/seed.js";
import { PROFILES, BEFORE } from "../data/profiles.js";
import { setCompany, setConfig } from "./config.js";
import { startFor, cleanSettings, settingsOf } from "./settings.js";

const daysLeft = t => Math.ceil((new Date(t).getTime() - Date.now()) / 864e5);

// The sample edition's address and tax numbers must never appear on a real business's invoices, so they are left empty
// until the business fills in its own (also in workspaces that saved the sample ones before this was fixed).
function ownCompany(samples, saved, name) {
  const own = { name: saved?.name || name };
  for (const k of Object.keys(samples[0])) if (k !== "name") own[k] = saved?.[k] && samples.every(s => saved[k] !== s[k]) ? saved[k] : "";
  return own;
}

export function openWorkspace(ws, snap) {
  const t = ws.tenant, profile = PROFILES[t.edition] || PROFILES.distribution;
  const owner = { name: ws.user.name, email: ws.user.email };
  const base = buildBlank(profile, owner);
  const sample = () => { const s = buildSeed(profile); return { ...s, users: [{ id: "U-0", name: owner.name, email: owner.email, role: "Owner / Admin", status: "Active", last_login: new Date().toISOString(), modules: "All" }, ...s.users.slice(1)] }; };
  loadDb(snap?.db ? { ...base, ...snap.db } : t.seed_mode === "blank" ? base : sample(), t.edition);
  setCompany(ownCompany([profile.company, BEFORE[profile.key].company], snap?.company, t.name));
  // A workspace that was saved before keeps the currency and the settings it has. Only a new one goes by the country
  // that was chosen at sign-up.
  const start = snap ? { currency: "PKR", taxRate: 18 } : startFor(ws.user.country, t.seed_mode);
  setConfig({ currency: snap?.config?.currency || start.currency, taxRate: snap?.config?.taxRate ?? start.taxRate, settings: snap ? settingsOf(snap, t.edition) : cleanSettings(start.settings, t.edition), vertical: t.edition, tenant: { id: t.id, role: ws.role, plan: t.plan, status: t.status, daysLeft: t.status === "trial" ? daysLeft(t.trial_ends_at) : null } });
  setCurrentUser({ email: owner.email, displayName: owner.name });
}

// The workspace is held in memory once per page, and the full screens and quick entry both use it. Whoever loads,
// changes and saves it as one step does so in here, one at a time.
let last = Promise.resolve();
export function withWorkspace(fn) { const p = last.then(fn); last = p.catch(() => {}); return p; }
