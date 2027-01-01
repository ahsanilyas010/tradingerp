// A new client registers, gets their own workspace and finds their work again later.
import { readdirSync, readFileSync } from "node:fs";
import { ROOT } from "./stack/env.mjs";
import { test, expect, newEmail, register, signIn, signOut, expectSaved, addCustomer, lastEmail, sql, createAccount, SITE } from "./helpers.js";

for (const { edition, word, plural } of [{ edition: "manufacturing", word: "customer", plural: "Customers" }, { edition: "exporter", word: "buyer", plural: "Buyers" }]) {
  test(`given a new ${edition} client starting empty, they can register, add a ${word} and find it after signing in again`, async ({ page }) => {
    const email = newEmail(edition), company = `Test ${edition} ${email.slice(-20, -12)}`, name = `First ${word} of ${edition}`;
    await register(page, { email, company, edition });
    await expect(page).toHaveURL("/app/dashboard");
    await expect(page.getByText(company).first()).toBeVisible();
    await expectSaved(page);
    expect(sql(`select d.snapshot->'config'->>'currency' from public.tenant_data d join public.tenant_members m using (tenant_id) where m.email = '${email}'`)).toBe("USD");
    expect(sql(`select t.edition || ',' || t.status || ',' || m.role from public.tenants t join public.tenant_members m on m.tenant_id = t.id where m.email = '${email}'`)).toBe(`${edition},trial,owner`);

    await addCustomer(page, name, word);
    await signOut(page); await signIn(page, email);
    await page.getByRole("link", { name: new RegExp(`^${plural}`) }).click();       // the number of records follows the name
    await expect(page.getByText(name).first()).toBeVisible();
  });
}

const configOf = email => JSON.parse(sql(`select d.snapshot->'config' from public.tenant_data d join public.tenant_members m using (tenant_id) where m.email = '${email}'`));
test("given a new client in Pakistan starting empty, their books are in rupees and stay so", async ({ page }) => {
  const email = newEmail("karachi");
  await register(page, { email, company: "Rupee Traders", edition: "distribution", country: "Pakistan" });
  await expect(page).toHaveURL("/app/dashboard"); await expectSaved(page);
  expect(configOf(email)).toMatchObject({ currency: "PKR", taxRate: 18, settings: { lists: {} } }); expect(configOf(email).settings.defaults).toBeUndefined();
  expect(sql(`select t.country from public.tenants t join public.tenant_members m on m.tenant_id = t.id where m.email = '${email}'`)).toBe("Pakistan");
  await signOut(page); await signIn(page, email); await page.goto("/app/settings");
  await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("PKR"); await expect(page.getByLabel("Payment methods", { exact: true })).toHaveValue(/JazzCash/);
});
test("given a new client in another country, or in Pakistan with the sample data, their books are in dollars", async ({ page, otherPage }) => {
  const abroad = newEmail("abroad"), sample = newEmail("sample-pk");
  await register(page, { email: abroad, company: "Dollar Traders", edition: "distribution", country: "United Arab Emirates" });
  await expect(page).toHaveURL("/app/dashboard"); await expectSaved(page); expect(configOf(abroad)).toMatchObject({ currency: "USD", taxRate: 0, settings: { defaults: "world" } });
  await register(otherPage, { email: sample, company: "Sample Traders", edition: "distribution", country: "Pakistan", start: "Sample data" });
  await expect(otherPage).toHaveURL("/app/dashboard"); await expectSaved(otherPage); expect(configOf(sample)).toMatchObject({ currency: "USD", settings: { defaults: "world" } });
});
test.describe("with a clock set to Pakistan", () => {
  test.use({ timezoneId: "Asia/Karachi" });
  test("the sign-up form offers Pakistan, rupees and an empty start, and another country can be chosen", async ({ page }) => {
    await page.goto("/register"); const country = page.getByLabel("Country");
    await expect(country).toHaveValue("Pakistan"); await expect(page.getByText("Your books start in Pakistani rupees")).toBeVisible(); await expect(page.getByRole("button", { name: /Start empty/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /Sample data/ }).click(); await expect(page.getByText("The sample data is in US dollars.")).toBeVisible();
    await country.selectOption("Germany"); await expect(page.getByText("Your books start in US dollars.")).toBeVisible();
  });
});

for (const edition of ["manufacturing", "exporter"]) {
  test(`given a new ${edition} client starting empty, they can add their first product and it is kept`, async ({ page }) => {
    const email = newEmail(edition); await createAccount({ email, company: "Empty Co", edition }); await signIn(page, email);
    await page.goto("/app/products");
    await page.getByRole("button", { name: "+ Add Product" }).click();
    const field = (label, kind = "input") => page.getByText(label, { exact: true }).last().locator(`xpath=following::${kind}[1]`);
    await field("Product name").fill("First product");
    await field("Category", "select").selectOption({ index: 1 });
    if (edition === "exporter") await field("Weight per piece (kg)").fill("2");
    const saved = page.waitForResponse(r => r.url().includes("/rpc/save_snapshot") && r.ok());
    await page.getByRole("button", { name: /Save|💾/ }).last().click();
    await saved;
    await page.reload();
    await expect(page.getByText("First product").first()).toBeVisible();
  });
}

test("given a new client who chose sample data, the workspace opens with records in it", async ({ page }) => {
  const email = newEmail("sample");
  await register(page, { email, company: "Sample Data Co", edition: "manufacturing", start: "Sample data" });
  await expect(page).toHaveURL("/app/dashboard");
  await expectSaved(page);
  expect(Number(sql(`select jsonb_array_length(d.snapshot->'db'->'invoices') from public.tenant_data d join public.tenant_members m using (tenant_id) where m.email = '${email}'`))).toBeGreaterThan(0);
});

const listOf = (email, list) => Number(sql(`select jsonb_array_length(d.snapshot->'db'->'${list}') from public.tenant_data d join public.tenant_members m using (tenant_id) where m.email = '${email}'`));
async function clearSamples(page) {
  await page.getByRole("button", { name: "Clear sample data" }).click();                 // on the dashboard
  await expect(page).toHaveURL("/app/settings");
  await page.getByRole("button", { name: "Clear sample data" }).click();                 // at the top of Company Settings
  await expect(page.getByText("This will be deleted for everyone in your team:")).toBeVisible();
  const clear = page.getByRole("button", { name: "Delete the sample data" });
  await expect(clear).toBeDisabled();                                                    // until they have typed the word
  await page.getByLabel("Type CLEAR to confirm").fill("clear");
  await clear.click();
  await expect(page).toHaveURL("/app/dashboard");
}

test("given a client who tried the sample data, the owner clears it and keeps the records they added", async ({ page }) => {
  const email = newEmail("own-data"), company = `Own Data ${email.slice(-20, -12)}`;
  await register(page, { email, company, edition: "manufacturing", start: "Sample data" });
  await expectSaved(page);
  await page.goto("/app/customers");
  await addCustomer(page, "My first real customer");
  await page.goto("/app/dashboard");
  await clearSamples(page);
  await expect(page.getByText("This workspace has sample data in it.")).toHaveCount(0);
  await expect(page.getByText(company).first()).toBeVisible();
  expect(["customers", "vendors", "products", "invoices", "payments", "boms", "production_orders", "bank_accounts"].map(l => listOf(email, l))).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
  await page.goto("/app/customers");
  await expect(page.getByText("My first real customer").first()).toBeVisible();
  await addCustomer(page, "My second real customer");
  expect(listOf(email, "customers")).toBe(2);
  await page.goto("/app/settings");
  await expect(page.getByLabel("Invoice Prefix")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear sample data" })).toHaveCount(0);
});

test("given a client from before 25 December 2026, the samples of that time are cleared too, and only the owner can", async ({ page }) => {
  const email = newEmail("earlier"), { api, tenant } = await createAccount({ email, company: "Earlier Co" });
  const db = JSON.parse(readFileSync(new URL("./earlier-samples.json", import.meta.url), "utf8"));
  const { error } = await api.rpc("save_snapshot", { p_tenant: tenant.id, p_snapshot: { v: 1, db, company: { name: "Earlier Co" }, config: { currency: "PKR", taxRate: 18, settings: { lists: {} } } }, p_expected: 0 });
  expect(error).toBeNull();
  const role = r => sql(`update public.tenants set seed_mode = 'sample', created_at = '2026-12-23T21:41:00Z' where id = '${tenant.id}'; update public.tenant_members set role = '${r}' where email = '${email}'`);
  role("admin"); await signIn(page, email);
  await page.goto("/app/settings");
  await expect(page.getByLabel("Invoice Prefix")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear sample data" })).toHaveCount(0);
  role("owner"); await page.goto("/app/dashboard");
  await clearSamples(page);
  expect(["customers", "vendors", "products", "invoices", "payments", "stores"].map(l => listOf(email, l))).toEqual([0, 0, 0, 0, 0, 0]);
  expect(sql(`select snapshot->'config'->>'currency' from public.tenant_data where tenant_id = '${tenant.id}'`)).toBe("PKR");
});

test("given an email that already has a login, registering again is refused", async ({ page }) => {
  const email = newEmail("twice"); await createAccount({ email, company: "First Co" });
  await register(page, { email, company: "Second Co", edition: "exporter" });
  await expect(page.getByText(/already/i).first()).toBeVisible();
  expect(sql(`select count(*) from public.tenant_members where email = '${email}'`)).toBe("1");
});

test("given a new client, the emailed link confirms their address", async ({ page, otherPage }) => {
  const email = newEmail("confirm");
  await register(page, { email, company: "Confirm Co", edition: "exporter" });
  await expect(page.getByText("Please confirm your email.")).toBeVisible();
  const { link } = await lastEmail(email, "Confirm");
  await otherPage.goto(link);                                           // opened in another browser, signed out
  await expect(otherPage.getByRole("heading", { name: "Your email is confirmed" })).toBeVisible();
  await page.reload();
  await expectSaved(page);
  await expect(page.getByText("Please confirm your email.")).toHaveCount(0);
});

test("given a client who confirms later, the reminder stays away until they close the tab", async ({ page, otherPage }) => {
  const email = newEmail("later"); await createAccount({ email, company: "Later Co" });
  const reminder = who => who.getByText("Please confirm your email.");
  await signIn(page, email);
  await page.getByRole("button", { name: "Later", exact: true }).click();
  await expect(reminder(page)).toHaveCount(0);
  await page.reload();
  await expectSaved(page);
  await expect(reminder(page)).toHaveCount(0);
  await signIn(otherPage, email);
  await expect(reminder(otherPage)).toBeVisible();
});

test("given an invited colleague, the emailed link lets them join that workspace and no other", async ({ page, otherPage }) => {
  const owner = newEmail("owner"), mate = newEmail("staff"); const { tenant } = await createAccount({ email: owner, company: "Team Co" });
  await signIn(page, owner);
  await page.goto("/app/team");
  await page.getByPlaceholder("name@company.com").fill(mate);
  await page.getByRole("button", { name: "Create invite link" }).click();
  await expect(page.getByText(mate).first()).toBeVisible();
  const token = sql(`select token from public.tenant_invites where email = '${mate}'`);
  await expect(page.getByText(`/join#${token}`).or(page.locator(`input[value$="/join#${token}"]`)).first()).toBeVisible();
  await expect(page.getByText(`Invite ready for ${mate}`)).toBeVisible();
  await expect(page.getByText("Email not sent")).toHaveCount(0);
  const { link } = await lastEmail(mate, "invited you to join Team Co");
  expect(link).toBe(`${SITE}/join#${token}`);
  await otherPage.goto(link);
  await otherPage.locator("input[autocomplete=name]").fill("New Colleague");
  await otherPage.locator("input[type=password]").fill("colleague-pass-1");
  await otherPage.locator("input[type=checkbox]").check();
  await otherPage.getByRole("button", { name: "Create my login and join" }).click();
  await expect(otherPage).toHaveURL("/app/dashboard");
  expect(sql(`select tenant_id from public.tenant_members where email = '${mate}'`)).toBe(tenant.id);
});

test("given an invitation email that is refused, the link is still there to copy and the attempt is not counted", async ({ page }) => {
  const owner = newEmail("owner"), mate = newEmail("refused"); await createAccount({ email: owner, company: "Refused Co" });
  await signIn(page, owner);
  await page.goto("/app/team");
  await page.getByPlaceholder("name@company.com").fill(mate);
  await page.getByRole("button", { name: "Create invite link" }).click();
  await expect(page.getByText("The email service did not accept the message. Share the invite link instead.").first()).toBeVisible();
  const token = sql(`select token from public.tenant_invites where email = '${mate}'`);
  await expect(page.getByText(`/join#${token}`).or(page.locator(`input[value$="/join#${token}"]`)).first()).toBeVisible();
  expect(sql(`select count(*) from public.tenant_invite_emails where email = '${mate}'`)).toBe("0");
});

test("given a project of its own, the stand-alone setup gives a new client the same workspace", () => {
  const out = sql(`begin;
    insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-4000-8000-000000000001', 'plain@example.com', '{"company":"Plain Co","full_name":"Plain Owner","edition":"exporter","seed_mode":"blank"}');
    select t.name || ',' || t.edition || ',' || m.role || ',' || m.settings from public.tenants t join public.tenant_members m on m.tenant_id = t.id where m.email = 'plain@example.com';
    rollback;`, "own_project");
  expect(out).toBe("Plain Co,exporter,owner,{}");
});

test("given a database shared with other apps, our setup files cannot replace their sign-up step", () => {
  const read = dir => readdirSync(`${ROOT}${dir}`).sort().map(f => readFileSync(`${ROOT}${dir}/${f}`, "utf8"));
  const theirs = () => sql("select md5(pg_get_functiondef('public.handle_new_user()'::regprocedure)) || (select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal)");
  const before = theirs();
  expect(() => sql(read("supabase/standalone")[0])).toThrow();       // refuses before it changes anything
  read("supabase/migrations").forEach(m => sql(m));                  // what `supabase db push` would run
  expect(theirs()).toBe(before);
});
