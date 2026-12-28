import { test } from "node:test";
import assert from "node:assert/strict";
import { browserOf, describe, hear, makeReport, placeOf } from "./failures.js";
import { readReport } from "../../supabase/functions/tradedesk-mail/handler.ts";

const caught = run => { try { run(); } catch (e) { return e; } throw new Error("this was meant to fail"); };
const customer = null, names = ["Zafar Stores"];
// The server leaves out whatever has another form, so what the app reports must come through whole.
const good = { part: "screen", screen: "invoices", error: "TypeError: is not a function", place: "index-A1.js:1:2 in index-A1.js:3:4", version: "abc1234", browser: "Chrome 143, Windows", edition: "manufacturing" };
const fits = said => assert.deepEqual(readReport({ ...good, ...said }), { ...good, ...said });

test("a failure in our code is described by the browser's own sentence", () => {
  assert.equal(describe(caught(() => customer.phone)), "TypeError: Cannot read properties of null");
  assert.equal(describe(caught(() => names.sum())), "TypeError: is not a function");
  assert.equal(describe(caught(() => new Date(NaN).toISOString())), "RangeError: Invalid time value");
  // Safari, Firefox, React and the database
  assert.equal(describe(new TypeError("null is not an object (evaluating 'a.customer.phone')")), "TypeError: is not an object");
  assert.equal(describe(new TypeError('can\'t access property "phone", a is null')), "TypeError: can't access property");
  assert.equal(describe(new Error("Minified React error #31; visit https://reactjs.org/docs/error-decoder.html?invariant=31&args[]=Zafar%20Stores for the full message")), "Error: Minified React error #31");
  assert.equal(describe(Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" })), "Error 57014: statement timeout");
  for (const text of ["Minified React error #31;", "can't access property", "Can't find variable: x", "Cannot convert undefined or null to object", `permission denied for function ${"x".repeat(63)}`, "TypeError: undefined is undefined"]) fits({ error: describe(new TypeError(text)) });
});

test("what a client typed never gets into a report", () => {
  const quoting = [
    caught(() => JSON.parse("Zafar Stores owe 5000")), caught(() => JSON.parse('"x" Zafar Stores 5000')), caught(() => "length" in "Zafar Stores 5000"), caught(() => [1].map("Zafar Stores 5000")),
    caught(() => new Intl.NumberFormat("en", { style: "currency", currency: "Zafar Stores" })), caught(() => Object.fromEntries(["Zafar Stores 5000"])), caught(() => names.missing["Zafar Stores"]), caught(() => names.missing["zafar"]), caught(() => { names.missing.zafar = 5000; }), new TypeError('can\'t access property "zafar", a is undefined'),
    new Error("Not enough stock of Basmati for Zafar Stores, 5000 left"), new TypeError("Zafar Stores is undefined"), Object.assign(new Error("Zafar"), { name: "Zafar Stores 5000", code: "zafar@example.com" }), "Zafar Stores 5000", { message: { Zafar: 5000 } }, null, undefined,
  ];
  for (const e of quoting) fits({ error: describe(e), place: placeOf(e) });
  for (const e of quoting) assert.doesNotMatch(`${describe(e)} ${placeOf(e)}`, /zafar|stores|5000|basmati|example/i, String(e?.message ?? e));
});

test("nor does a made-up report bring its sender's words to the founder", () => {
  for (const [part, words] of Object.entries({ part: "Dear founder, please", screen: "call-0300-1234567", error: "Call 0300123456" })) for (const said of [words, "", ["screen"], null]) assert.equal(readReport({ ...good, [part]: said }), null, `${part}: ${said}`);
  assert.equal(readReport({ ...good, part: "constructor" }), null);
  assert.deepEqual(readReport({ ...good, error: "TypeError: please call 0300 1234567", place: "please open pay.evil.example or evil.js index-A1.js:1:2 https://evil.example/a.js:1:2", version: "call us", browser: "please call us, Windows", edition: "0300 1234567", more: "words" }),
    { ...good, error: "TypeError", place: "index-A1.js:1:2", version: "", browser: "", edition: "" });
});

test("the place is where our own code failed, in every browser's way of writing it", () => {
  const at = stack => placeOf({ stack });
  assert.equal(at("TypeError: x\n    at Kt (https://a.example/assets/index-DvR_d-Lm.js:45:1234)\n    at https://a.example/assets/index-DvR_d-Lm.js:46:7"), "index-DvR_d-Lm.js:45:1234 index-DvR_d-Lm.js:46:7");
  assert.equal(at("Kt@https://a.example/assets/index-DvR.js:45:1234\n@https://a.example/assets/index-DvR.js:46:7"), "index-DvR.js:45:1234 index-DvR.js:46:7");
  const components = "\n    at div\n    at Mt (https://a.example/assets/index-DvR.js:754:1438)\n    at div\n    at ch (https://a.example/assets/index-DvR.js:754:1010)";
  assert.equal(placeOf({ stack: "Error\n    at Cd (https://a.example/assets/index-DvR.js:38:6327)" }, components), "index-DvR.js:38:6327 in index-DvR.js:754:1438 index-DvR.js:754:1010");
  fits({ place: placeOf({ stack: Array(9).fill("x@https://a.example/assets/index-DvR_d-Lm.js:1234:123456").join("\n") }, components.repeat(4)) });
  assert.equal(at("Error\n    at run (chrome-extension://abc/content.js:1:2)\n    at https://a.example/app/invoices:3:4"), "");
});

test("the browser is named in a few words", () => {
  assert.equal(browserOf("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"), "Chrome 143, Android");
  assert.equal(browserOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0"), "Edge 143, Windows");
  assert.equal(browserOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), "Safari 18, iPhone");
  assert.equal(browserOf("something else"), "");
  fits({ browser: browserOf("Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36") });
});

test("the same failure is reported once, and at most a few different ones", async t => {
  t.mock.method(console, "error", () => {});
  const sent = [], report = makeReport(async f => { sent.push(f); }, { most: 2 });
  assert.equal(await report(new TypeError("a"), "screen"), true);
  assert.equal(await report(new TypeError("b"), "screen"), true);          // the same kind: not sent again
  assert.equal(await report(new RangeError("a"), "screen"), true);
  assert.equal(await report(new TypeError("a"), "action"), false);         // one too many
  assert.deepEqual(sent.map(f => `${f.part} ${f.error}`), ["screen TypeError", "screen RangeError"]);
});

test("nobody is said to have been told when the report did not arrive, and the next time it is sent again", async t => {
  t.mock.method(console, "error", () => {});
  assert.equal(await makeReport(() => new Promise(() => {}), { patience: 5 })(new Error("x"), "screen"), false);
  let online = false, sent = 0;
  const report = makeReport(async () => { sent++; if (!online) throw new Error("offline"); }, { most: 3 });
  assert.equal(await report(new Error("x"), "screen"), false);
  online = true;
  assert.equal(await report(new Error("x"), "screen"), true);
  assert.equal(await report(new Error("x"), "screen"), true);
  assert.equal(sent, 2);
  online = false;
  for (let i = 0; i < 9; i++) assert.equal(await report(new RangeError("x"), "screen"), false);
  assert.equal(sent, 3, "not without end");
});

test("a lost connection, an old login or a browser extension is not a failure of ours", () => {
  const heard = [], ours = message => Object.assign(new TypeError(message), { stack: "x@https://a.example/assets/index-A.js:1:2" });
  const tell = e => heard.push(e.message);
  for (const m of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", "The network connection was lost.", "AbortError: signal is aborted without reason", "JWT expired", "Auth session missing!", "Invalid Refresh Token: Already Used"]) hear(ours(m), "action", tell);
  hear(Object.assign(ours("user not found"), { auth: true }), "opening", tell);
  hear(new TypeError("from an extension"), "action", tell); hear(null, "action", tell); hear("text", "action", tell);
  assert.deepEqual(heard, []);
  const real = ["x.fetchRates is not a function", "Cannot read properties of undefined (reading 'connection')", "Timed out acquiring connection from connection pool.", "current transaction is aborted, commands ignored until end of transaction block"];
  for (const m of real) hear(ours(m), "action", tell);
  assert.deepEqual(heard, real);
});
