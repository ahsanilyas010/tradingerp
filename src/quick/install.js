// Installing TradeDesk on a phone. Android and desktop Chrome offer it (we keep the offer until the person taps our
// button); on iPhone the person adds it from Safari's Share menu.
let offer = null; const listeners = new Set();
const tell = () => listeners.forEach(fn => fn());
export const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIphone = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
/** "button" when we can install with one tap, "iphone" when the person has to do it, "" when there is nothing to offer. */
export const installWay = () => (isInstalled() ? "" : offer ? "button" : isIphone() ? "iphone" : "");
export const onInstallChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export async function install() { const o = offer; offer = null; if (o) { await o.prompt(); await o.userChoice; } tell(); }

export function startInstall() {
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); offer = e; tell(); });
  window.addEventListener("appinstalled", () => { offer = null; tell(); });
  // Lets the app open without a connection (src/sw.js). Not while developing, where it would serve old files.
  if (import.meta.env.PROD && "serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => { /* the site works without it */ }));
}
