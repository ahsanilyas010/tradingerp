// Page addresses. Real paths, all served by index.html (see vercel.json).
//   /                            landing page
//   /login  /register  /forgot   account screens; ?next= is the page to open after signing in
//   /app/<screen>                a signed-in customer's workspace
//   /demo/<edition>/<screen>     public sample-data demo
//   /founder  /founder/settings  founder dashboard and the site settings
//   /terms  /privacy             legal pages
//   /join#TOKEN /reset#TOKEN /verify#TOKEN   one-use links. The token sits after the # because browsers never send
//                                that part to a server, so it cannot end up in access logs.
// The first version of the site used #login, #manufacturing, #reset=TOKEN and so on. Those links are in emails we have
// sent (the edge functions still write them) and in bookmarks, so they are turned into the new address on arrival.
import { useState, useEffect, useMemo } from "react";

const SIMPLE = ["login", "register", "forgot", "founder", "terms", "privacy"];
const WITH_TOKEN = ["join", "reset", "verify"];

// A few screens show a clearer name in the address than their id. The id's own address keeps working, because people's
// saved start page and bookmarks use it.
const ADDRESS = { "idr-pkr": "exchange-rates" };
const idOf = part => Object.keys(ADDRESS).find(id => ADDRESS[id] === part) || part;
/** The address of a screen, under /app or /demo/<edition>. */
export const screenPath = (base, id) => `${base}/${ADDRESS[id] || id}`;

export function parseRoute(pathname, search = "", hash = "") {
  const [first, second, third, ...more] = pathname.split("/").filter(Boolean);
  if (!first) return { page: "home" };
  if (SIMPLE.includes(first) && !second) return { page: first, next: safeNext(new URLSearchParams(search).get("next")) };
  if (first === "founder" && second === "settings" && !third) return { page: "founder", screen: second };
  if (WITH_TOKEN.includes(first) && !second) return { page: first, token: (hash.match(/^#([\w-]+)$/) || [])[1] || "" };
  if (first === "app" && !third) return { page: "app", screen: idOf(second || "") };
  if (first === "demo" && second && !more.length) return { page: "demo", edition: second, screen: idOf(third || "dashboard") };
  return { page: "missing" };
}

// Only our own signed-in pages: a link to our sign-in page must never be able to send people to another site.
export const safeNext = v => (/^\/(app(\/[\w-]+)?|founder)$/.test(v || "") ? v : "");

/** The new address for an old "#…" one, or null. */
export function fromOldAddress(pathname, hash) {
  if (pathname !== "/" || hash.length < 2) return null;
  const [name, token] = hash.slice(1).split("&")[0].split("=");
  if (WITH_TOKEN.includes(name) && token) return `/${name}#${token}`;
  if (token !== undefined) return null;                        // #access_token=… and the like belong to Supabase
  if (SIMPLE.includes(name)) return `/${name}`;
  return /^[a-z]+$/.test(name) ? `/demo/${name}` : null;
}

const listeners = new Set();
const changed = () => {
  const to = fromOldAddress(window.location.pathname, window.location.hash);
  if (to) window.history.replaceState(null, "", to);
  listeners.forEach(fn => fn());
};
export function navigate(to, { replace = false } = {}) {
  const { pathname, search, hash } = window.location;
  if (to !== pathname + search + hash) window.history[replace ? "replaceState" : "pushState"](null, "", to);
  window.scrollTo(0, 0);
  changed();
}
if (typeof window !== "undefined") { changed(); window.addEventListener("popstate", changed); window.addEventListener("hashchange", changed); }

const here = () => window.location.pathname + window.location.search + window.location.hash;
/** The current page. Re-renders when the address changes. */
export function useRoute() {
  const [at, setAt] = useState(here);
  useEffect(() => { const on = () => setAt(here()); listeners.add(on); on(); return () => listeners.delete(on); }, []);
  return useMemo(() => { const u = new URL(at, window.location.origin); return parseRoute(u.pathname, u.search, u.hash); }, [at]);
}

/** Props for a link that changes page without a reload, and still opens in a new tab the usual ways. */
export const linkTo = (to, onGo = () => navigate(to)) => ({
  href: to,
  onClick: e => { if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onGo(); },
});
