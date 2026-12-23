// Site settings: the values the founder changes under Founder dashboard > Site settings (saved in the database, see
// supabase/migrations/010_site_settings.sql). The values here are used until something is saved, and when the settings
// cannot be loaded, so the public pages never depend on the database answering.
import { useSyncExternalStore } from "react";
import { TEXTS, HOME, TEXTS_DATE } from "./siteText.js";

export const SITE = {
  whatsapp: "923422221633",      // country code first, digits only
  email: "hello@assorted.group",
  trialDays: 14,
  teamLimit: 25,                 // people per workspace, open invitations included
  ...TEXTS, ...HOME,
  termsDate: TEXTS_DATE, privacyDate: TEXTS_DATE,
};
// Monthly prices in PKR. They are used for the revenue estimate on the founder dashboard and are never shown to clients.
export const PLANS = [{ id: "starter", name: "Starter", price: 4999 }, { id: "growth", name: "Growth", price: 9999 }, { id: "enterprise", name: "Enterprise", price: 24999 }];

const count = v => Number.isInteger(v) && v > 0;
const text = v => typeof v === "string" && v.trim() !== "";
const VALID = { whatsapp: v => /^\d{8,15}$/.test(v), trialDays: count, teamLimit: count,
  ...Object.fromEntries(Object.keys(HOME).map(k => [k, v => typeof v === "string"])) };      // these may be empty

/** Fills the gaps in what was saved, and drops anything the pages could not show. */
export const readSite = saved => Object.fromEntries(Object.entries(SITE).map(([k, d]) => [k, saved && k in saved && (VALID[k] || text)(saved[k]) ? saved[k] : d]));
export const readPlans = saved => {
  const ok = Array.isArray(saved) ? saved.filter(p => p && text(p.id) && text(p.name) && Number.isFinite(p.price)) : [];
  return ok.length ? ok : PLANS;
};
/** Only what differs from the values above, so a later change to them still reaches a site that never touched that setting. */
export const changedFrom = values => Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== SITE[k]));

let current = SITE;
const listeners = new Set();
export const setSite = saved => { current = readSite(saved); listeners.forEach(fn => fn()); };
const listen = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export const useSite = () => useSyncExternalStore(listen, () => current);
