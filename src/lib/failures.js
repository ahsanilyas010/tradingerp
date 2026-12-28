// Tells the people who run TradeDesk when a part of it fails (the founder dashboard and an email, see
// supabase/migrations/013_failures.sql). Nothing a client typed may be in what is sent. An error can quote a name or an
// amount, so its text is left out unless it is one of the sentences in words.js; the kind of error and its place in the
// code are always sent. Which business it happened to is found by the server, from the login.
import { getBackend } from "../backend/index.js";
import { CONFIG } from "./config.js";
import { parseRoute } from "./router.js";
import { CODE, KIND, NAME, SENTENCE, whole } from "../../supabase/functions/tradedesk-mail/words.js";

export function describe(error) {
  const said = new RegExp(SENTENCE).exec(String(error?.message ?? ""))?.[0];
  return `${whole(KIND).test(error?.name) ? error.name : "Error"}${whole(CODE).test(error?.code) ? ` ${error.code}` : ""}${said ? `: ${said}` : ""}`;
}

const places = (stack, most) => [...String(stack ?? "").matchAll(/\/assets\/([\w-]+\.js:\d+:\d+)/g)].slice(0, most).map(m => m[1]).join(" ");
/**
 * Where in our own code it went wrong, nearest first: "index-Ab12.js:45:1234 …". Empty for a browser extension's errors.
 * With React's list of components, " in " and the nearest of those follow. When React itself refuses to draw something,
 * only they say where.
 */
export const placeOf = (error, components) => [places(error?.stack, 4), places(components, 3)].filter(Boolean).join(" in ");

export function browserOf(agent) {
  const names = { Edg: "Edge", OPR: "Opera", SamsungBrowser: "Samsung Internet", FxiOS: "Firefox", Firefox: "Firefox", CriOS: "Chrome", Chrome: "Chrome", Version: "Safari" };
  const id = Object.keys(names).find(n => agent.includes(`${n}/`)), system = ["Android", "iPhone", "iPad", "Windows", "Mac", "Linux"].find(s => agent.includes(s));
  return [id && `${names[id]} ${agent.split(`${id}/`)[1].match(/^\d*/)[0]}`, system].filter(Boolean).join(", ");
}

const word = text => (whole(NAME).test(text) ? text : "");
const send = async failure => {
  const at = parseRoute(window.location.pathname);                    // never the token of a one-use link, which is after the "#"
  return (await getBackend()).reportFailure({ ...failure, screen: word(at.screen || at.page) || "unknown", edition: word(at.edition || CONFIG.vertical), version: import.meta.env.BUILD, browser: browserOf(navigator.userAgent) });
};
// True when it was sent, false when that failed or took too long.
const arrives = (sending, patience) => new Promise(done => { const timer = setTimeout(done, patience, false); sending.then(() => done(true), () => done(false)).finally(() => clearTimeout(timer)); });

/**
 * Reports a failure, the same one once until the page is loaded again, or again when it did not arrive. True when it has
 * arrived. `most`: how often it tries at all, so a failure that goes on and on does not send without end.
 * `part`: what failed: "screen", "form …", "workspace" or "page" (these showed an error screen), "action", "saving", "opening".
 */
export function makeReport(sender, { most = 10, patience = 8000 } = {}) {
  const told = new Map();
  let tries = 0;
  return (error, part, components) => {
    console.error("TradeDesk failure", part, error);
    const failure = { part, error: describe(error), place: placeOf(error, components) }, key = `${typeof window === "undefined" ? "" : window.location.pathname} ${part} ${failure.error}`;
    if (told.has(key)) return told.get(key);
    if (++tries > most) return Promise.resolve(false);
    const answer = arrives(sender(failure), patience);
    told.set(key, answer);
    answer.then(arrived => { if (!arrived) told.delete(key); });
    return answer;
  };
}
export const report = makeReport(send);

// No connection, or a login that ran out: the app says so itself, and there is nothing to repair. These are the browsers'
// and Supabase's own words, not single ones such as "connection": those are also in the names of functions and in what
// the database says when it is overloaded.
const EXPECTED = /Failed to fetch|fetch resource|Load failed|[Nn]etwork ?[Ee]rror|connection was lost|appears to be offline|request timed out|AbortError|aborted a request|dynamically imported module|module script failed|JWT|not authenticated|session missing|Refresh Token/;
/** For errors that can also come from outside: a lost connection, a browser extension. Those are not reported. */
export const hear = (error, part, tell = report) => (placeOf(error) && !error.auth && !EXPECTED.test(`${error.name} ${error.message}`) ? tell(error, part) : null);

/** Errors that no screen shows: a button whose code failed, or work that nobody waits for. */
export function watch() {
  window.addEventListener("error", e => hear(e.error, "action"));
  window.addEventListener("unhandledrejection", e => hear(e.reason, "action"));
}
