// Opens TradeDesk without a connection. vite.config.js fills in the list of files and writes this to /sw.js.
// Pages always come from the network when it answers, so everyone gets a new version straight away. The copy kept here
// is one complete version, used only when the network does not answer. Customer data is never kept here.
const FILES = __FILES__, CACHE = "tradedesk-__VERSION__", PATIENCE = 5000;

self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("tradedesk-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function page(request) {
  const kept = async () => (await (await caches.open(CACHE)).match("/")) || Response.error();
  const slow = new Promise(r => setTimeout(r, PATIENCE));
  const live = fetch(request);
  return Promise.race([live, slow.then(kept)]).catch(kept);
}
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate") e.respondWith(page(e.request));
  else if (FILES.includes(url.pathname)) e.respondWith(caches.open(CACHE).then(c => c.match(url.pathname)).then(hit => hit || fetch(e.request)));
});
