// When a part of TradeDesk fails, the rest goes on working, the person is told what to do, and the founder hears of it
// without anything the client typed. These tests break things on purpose, which the page fixture does not allow, so the
// person whose screen fails uses otherPage.
import { test, expect, newEmail, signIn, createAccount, expectSaved, lastEmail, sql, SITE } from "./helpers.js";
import { handle } from "../supabase/functions/tradedesk-mail/handler.ts";

// One after the other, each from an empty list: the founder gets only so many emails a day.
test.describe.configure({ mode: "default" });
test.beforeEach(() => { sql("delete from public.tradedesk_failures"); });

const SECRET = "Zafar Stores 03001234567";
/** A client whose saved data holds a record that a screen cannot show. */
async function clientWith(db, company = "Broken Co") {
  const email = newEmail("broken"), account = await createAccount({ email, company, edition: "distribution" });
  const { error } = await account.api.rpc("save_snapshot", { p_tenant: account.tenant.id, p_snapshot: { v: 1, db, company: { name: company }, config: { currency: "PKR", taxRate: 0, settings: { lists: {} } } }, p_expected: 0 });
  if (error) throw error;
  return { ...account, email };
}
/** What was stored about this client's failures, or about visitors' without a client. */
const reports = tenant => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(f) order by first_at), '[]') from public.tradedesk_failures f where tenant_id ${tenant ? `= '${tenant.id}'` : "is null"}`));
const reported = async (tenant, wanted) => {
  await expect.poll(() => reports(tenant).filter(r => r.part === wanted.part && r.screen === wanted.screen).length).toBe(1);
  const row = reports(tenant).find(r => r.part === wanted.part && r.screen === wanted.screen);
  expect(row).toMatchObject(wanted);
  expect(JSON.stringify(row), "nothing the client typed").not.toMatch(/Zafar|0300|1234567/);
  return row;
};
const failed = (page, title) => page.getByRole("alert").filter({ has: page.getByRole("heading", { name: title }) });

test("given a record that one screen cannot show, the menu, the other screens and saving go on", async ({ otherPage: page }) => {
  const { tenant, email } = await clientWith({ customers: [{ id: "CUS-1", name: { secret: SECRET }, city: SECRET }] });
  await signIn(page, email);
  await page.goto("/app/customers");
  const box = failed(page, "This screen stopped working");
  await expect(box).toContainText("We have been told about it.");
  await box.getByRole("link", { name: "Go to Dashboard" }).click();
  await expect(page).toHaveURL("/app/dashboard");
  await expect(box).toHaveCount(0);

  await page.locator('nav a[href="/app/vendors"]').click();
  await page.getByRole("button", { name: "+ Add Vendor" }).click();
  await page.getByPlaceholder("Company name").fill("Karim Mills");
  const saved = page.waitForResponse(r => r.url().includes("/rpc/save_snapshot") && r.ok());
  await page.getByRole("button", { name: "💾 Add Vendor" }).click();
  await saved;
  await expectSaved(page);
  await page.locator('nav a[href="/app/customers"]').click();
  await expect(box).toBeVisible();

  const row = await reported(tenant, { part: "screen", screen: "customers", error: "Error: Minified React error #31", edition: "distribution", role: "owner", times: 1 });
  expect(row.place).toMatch(/^(index-[\w-]+\.js:\d+:\d+ ){4}in( index-[\w-]+\.js:\d+:\d+){3}$/);
  expect(row.version).toMatch(/^[0-9a-f]{7}$/);
  expect(row.browser).toMatch(/^Chrome \d+, \w+$/);
});

test("given a failure whose cause is gone, Try again shows the screen", async ({ otherPage: page }) => {
  const { tenant, email } = await clientWith({ expenses: [{ id: "EXP-1", date: "2026-12-01", category: "Rent", amount: 5000, notes: SECRET }] });
  await signIn(page, email);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(text => {
    const real = Number.prototype.toLocaleString;
    window.repair = () => { Number.prototype.toLocaleString = real; };
    Number.prototype.toLocaleString = () => { throw new RangeError(`Invalid time value for ${text}`); };
  }, SECRET);
  await page.locator('nav a[href="/app/expenses"]').click();
  const box = failed(page, "This screen stopped working");
  await expect(box).toBeVisible();
  await reported(tenant, { part: "screen", screen: "expenses", error: "RangeError: Invalid time value" });
  await page.evaluate(() => window.repair());
  await box.getByRole("button", { name: "Try again" }).click();
  await expect(box).toHaveCount(0);
  await expect(page.getByText("EXP-1")).toBeVisible();
});

test("given a window that fails, closing it leads back to the screen behind it", async ({ otherPage: page }) => {
  const { tenant, email } = await clientWith({ products: [{ id: "P-1", name: { secret: SECRET }, category: "Rice", trade_price: 5, current_stock: 3, min_stock: 5, active: true }] });
  await signIn(page, email);
  await page.locator('nav a[href="/app/invoices"]').click();
  await page.getByRole("button", { name: "New Invoice" }).click();
  const box = failed(page, "This window stopped working");
  await expect(box).toContainText("We have been told about it.");
  await reported(tenant, { part: "form newInvoice", screen: "invoices", error: "Error: Minified React error #31" });
  await box.getByRole("button", { name: "Close" }).click();
  await expect(box).toHaveCount(0);
  await page.getByPlaceholder(/search/i).last().fill("INV");
  await page.locator('nav a[href="/app/customers"]').click();
  await expect(page).toHaveURL("/app/customers");
  await expect(failed(page, /stopped working/)).toHaveCount(0);
});

test("given a button that fails without a message, it is reported", async ({ otherPage: page }) => {
  const { tenant, email } = await clientWith({ customers: [{ id: "CUS-1", name: SECRET, city: "Lahore" }] });
  await signIn(page, email);
  await page.locator('nav a[href="/app/customers"]').click();
  await expect(page.getByText(SECRET)).toBeVisible();
  await page.evaluate(() => { URL.createObjectURL = null; });
  await page.getByRole("button", { name: "Export" }).click();
  await reported(tenant, { part: "action", screen: "customers", error: "TypeError: is not a function" });
  await expect(page.getByText(SECRET)).toBeVisible();
});

test("given a workspace that fails as a whole, the person can reload or sign out", async ({ otherPage: page }) => {
  const { tenant, email } = await clientWith({ customers: [null] });
  await signIn(page, email);
  const box = failed(page, "TradeDesk stopped working");
  await expect(box).toContainText("We have been told about it.");
  await reported(tenant, { part: "workspace", screen: "dashboard" });
  await box.getByRole("button", { name: "Reload the page" }).click();
  await expect(box).toBeVisible();
  await expect.poll(() => reports(tenant)[0].times, "counted, not stored again").toBe(2);
  await box.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("given a site that does not start, or a public page that fails, a visitor is told what to do", async ({ otherPage: page }) => {
  const scripts = /\/assets\/.*\.js/, slow = page.getByText("TradeDesk is taking longer than usual to open.");
  await page.route(scripts, r => r.abort());
  await page.goto("/#reset=emailed-once");
  await expect(slow).toBeHidden();
  await expect(slow).toBeVisible();
  await page.unroute(scripts);
  await slow.getByRole("link", { name: "reload the page" }).click();
  await expect(page.locator("input[type=password]").first()).toBeVisible();
  await expect(page, "the link from the email still works").toHaveURL("/reset#emailed-once");
  await expect(slow).toHaveCount(0);

  await page.addInitScript(text => { Number.prototype.toLocaleString = () => { throw new TypeError(`${text} is not a function`); }; }, SECRET);
  await page.goto("/");
  await expect(failed(page, "TradeDesk stopped working")).toBeVisible();
  await reported(null, { part: "page", screen: "home", error: "TypeError: is not a function", role: null });
});

test("given a new failure, the founder gets one email, copies what is needed to repair it and clears it", async ({ page, context, otherPage }) => {
  const founder = newEmail("alarm"), { userId } = await createAccount({ email: founder, company: "Founder Co" });
  sql(`insert into public.platform_admins (user_id) values ('${userId}')`);
  const { email } = await clientWith({ expenses: [{ id: "EXP-1", date: "2026-12-01", category: { secret: SECRET }, amount: 5 }] }, "Pay at https://evil.example/now");
  const alarms = async () => (await (await fetch(`${SITE}/__outbox?to=${encodeURIComponent(founder)}`)).json()).filter(m => m.subject.includes('The "expenses" screen'));
  const breakIt = async () => { await otherPage.goto("/app/expenses"); await expect(failed(otherPage, "This screen stopped working")).toContainText("We have been told about it."); };
  await signIn(otherPage, email);
  await breakIt(); await breakIt();

  const mail = await lastEmail(founder, 'The "expenses" screen stopped working');
  expect(mail.subject).toBe('TradeDesk: The "expenses" screen stopped working for "Pay at https evil example now"');
  expect(mail.link).toBe(`${SITE}/founder`);
  expect(mail.text.match(/https?:/g), "no other link").toHaveLength(1);
  expect(mail.text + mail.html).not.toMatch(/Zafar|0300|evil\.example/);
  expect(await alarms(), "one email, however often it happens").toHaveLength(1);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, founder);
  await page.goto("/founder");
  const entry = page.getByRole("listitem").filter({ hasText: "The “expenses” screen stopped working" }).filter({ hasText: "Pay at" });
  await expect(entry).toContainText("Pay at https://evil.example/now · 2 times, last");
  await entry.getByRole("button", { name: "Copy details" }).click();
  await expect(entry.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^TradeDesk failure: The “expenses” screen stopped working\nMessage: Error: Minified React error #31\nPart: screen, screen: expenses, edition: distribution, role: owner\nPlace in the built code: index-\S+\.js:\d+:\d+/);
  await entry.getByRole("button", { name: "Done" }).click();
  const nothing = page.getByText("Nothing failed for a client in the last 30 days.");
  await expect(nothing).toBeVisible();
  await page.reload();
  await expect(nothing).toBeVisible();

  await breakIt();
  await expect.poll(async () => (await alarms()).length, "after Done it counts as new").toBe(2);
});

test("given somebody who is not a founder, they can neither read reports nor send anything else through them", async () => {
  const { api } = await createAccount({ email: newEmail("curious"), company: "Curious Co" });
  const nobody = "00000000-0000-4000-8000-000000000000";
  for (const [fn, args] of [["founder_failures"], ["founder_clear_failure", { p_kind: "x" }], ["tradedesk_record_failure", { p_user: nobody, p_failure: {} }], ["tradedesk_failure_not_mailed", { p_id: nobody }]]) expect((await api.rpc(fn, args)).error?.code, fn).toBe("42501");
  expect((await api.from("tradedesk_failures").select("*")).error?.code).toBe("42501");

  const good = { action: "failure", part: "screen", screen: "invoices", error: "TypeError: is not a function", place: "index-A1.js:1:2 in index-A1.js:3:4", version: "abc1234", browser: "Chrome 143, Windows", edition: "manufacturing" };
  const send = change => fetch(`${SITE}/functions/v1/tradedesk-mail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...good, ...change }) }).then(r => r.status);
  expect(await send({})).toBe(200);
  for (const bad of [{ error: "Pay at https://evil.example" }, { part: "Dear founder, please" }, { screen: "../invoices" }]) expect(await send(bad), JSON.stringify(bad)).toBe(400);
});

test("given an alarm email that is refused, the next report of the same failure tries again", async () => {
  const again = [], ask = record => handle(new Request(`${SITE}/functions/v1/tradedesk-mail`, { method: "POST", body: JSON.stringify({ action: "failure", part: "page", screen: "home", error: "TypeError" }) }), {
    env: { RESEND_API_KEY: "none", FROM_EMAIL: "tradedesk@example.com", APP_URL: SITE }, userId: async () => null, record, notMailed: async id => { again.push(id); }, fetch: async () => new Response("{}", { status: 422 }),
  });
  expect((await ask(async () => ({ id: "f1", mail_to: ["founder@example.com"], business: null }))).status).toBe(200);
  expect(again).toEqual(["f1"]);
  expect((await ask(async () => ({ id: "f2", mail_to: null, business: null }))).status).toBe(200);
  expect(again).toEqual(["f1"]);
  // Not stored: then the app must not say that we have been told.
  expect((await ask(async () => { throw new Error("the function is not in the database yet"); })).status).toBe(503);
});

test("given a flood of reports, they fill neither the database nor the founder's inbox", () => {
  const id = n => `00000000-0000-4000-8000-00000000000${n}`, out = sql(`begin;
    insert into auth.users (id, email, raw_user_meta_data) values ('${id(1)}', 'founder@example.com', '{}'),
      ${[[2, "A"], [3, "B"], [4, "C"]].map(([n, name]) => `('${id(n)}', '${name}@example.com', '{"company":"${name} Co","full_name":"${name}","edition":"exporter","seed_mode":"blank"}')`)};
    insert into public.platform_admins (user_id) values ('${id(1)}');
    create function pg_temp.tell(who uuid, screen text) returns text language sql volatile as $$
      select case when jsonb_typeof(public.tradedesk_record_failure(who, jsonb_build_object('part', 'screen', 'screen', screen, 'error', 'TypeError'))->'mail_to') = 'array' then 'mail' else 'no mail' end $$;
    create function pg_temp.many(who uuid, screens text) returns text language sql volatile as $$
      select count(*) filter (where t = 'mail') || ' mails' from (select pg_temp.tell(who, screens || i) as t from generate_series(1, 60) i) x $$;
    create function pg_temp.rows() returns text language sql as $$ select string_agg(coalesce(t.name, 'visitors') || ' ' || n, ', ' order by t.name) from (select tenant_id, count(*) n from public.tradedesk_failures group by 1) f left join public.tenants t on t.id = f.tenant_id $$;
    select pg_temp.tell(null, 'same');
    select pg_temp.tell('${id(2)}', 'same');
    select pg_temp.tell('${id(2)}', 'same');
    select pg_temp.tell('${id(3)}', 'same');
    select pg_temp.rows() || ', ' || sum(times) || ' times' from public.tradedesk_failures;
    update public.tradedesk_failures set mailed_at = mailed_at - interval '25 hours';
    select pg_temp.tell('${id(3)}', 'same');
    select pg_temp.many('${id(2)}', 'a');
    select pg_temp.many('${id(3)}', 'b');
    select pg_temp.many('${id(4)}', 'c');
    select pg_temp.many(null, 'v');
    select pg_temp.many(null, 'w');
    select pg_temp.rows();
    update public.tradedesk_failures set last_at = now() - interval '31 days' where tenant_id is null;
    select pg_temp.tell('${id(3)}', 'same');
    select pg_temp.rows();
    rollback;`, "own_project");
  expect(out.split("\n")).toEqual([
    "mail", "mail", "no mail", "no mail",         // one email for the same failure, also when it happens to another client. A visitor's report does not count for them
    "A Co 1, B Co 1, visitors 1, 4 times",
    "mail",                                       // it goes on: once a day
    "2 mails", "1 mails", "1 mails",              // two a day about one business, and five about all of them
    "1 mails", "0 mails",                         // visitors have one of their own
    "A Co 50, B Co 50, C Co 50, visitors 50",     // the newest 50 for each
    "no mail", "A Co 50, B Co 50, C Co 50",       // gone after 30 days
  ]);
});
