// The founder changes contact details, plans, the trial length and the legal text without a new version of the site.
import { test, expect, newEmail, signIn, createAccount, sql, SITE } from "./helpers.js";
import { createClient } from "@supabase/supabase-js";
import { ANON_KEY } from "./stack/env.mjs";

// One set of settings for the whole site, so these take turns. Values that would get in the way of the other files
// (a very low team limit) are only tried inside a transaction that is undone.
test.describe.configure({ mode: "serial" });
const reset = () => sql("delete from public.tradedesk_site_settings");
test.beforeAll(reset); test.afterAll(reset);

const PLANS = [{ id: "starter", name: "Starter", price: 1 }, { id: "growth", name: "Growth", price: 2 }, { id: "enterprise", name: "Enterprise", price: 3 }];
const anyone = () => createClient(SITE, ANON_KEY, { auth: { persistSession: false } });
async function newFounder(who) {
  const email = newEmail(who), founder = await createAccount({ email, company: "Founder Co" });
  sql(`insert into public.platform_admins (user_id) values ('${founder.userId}')`);
  return { ...founder, email };
}

test("given a founder who changes the site settings, visitors and new clients get them straight away", async ({ page, otherPage }) => {
  const founder = await newFounder("site"), field = l => page.getByLabel(l, { exact: true });
  await signIn(page, founder.email);
  await page.goto("/founder");
  await page.getByRole("tab", { name: "Site settings" }).click();
  await expect(page).toHaveURL("/founder/settings");

  await field("WhatsApp number").fill("0342 2221633");
  await page.getByRole("button", { name: "Save site settings" }).click();
  await expect(page.getByText("Enter the WhatsApp number with its country code")).toBeVisible();
  await field("WhatsApp number").fill("+92 300 1112223");
  await field("Contact email").fill("sales@example.com");
  await field("Free trial, in days").fill("30");
  await field("People per workspace").fill("40");
  await field("Plan 2 name").fill("Business");
  await field("Plan 2 price").fill("7500");
  await page.getByRole("button", { name: "Add a plan" }).click();
  await field("Plan 4 name").fill("AI Assistant");
  await field("Plan 4 price").fill("3000");
  await field("Terms of service").fill("# Our terms\nYou get {trialDays} days free.");
  await field("Which text").selectOption("Home page: top");
  await field("Title").fill("One screen for");
  await field("Numbers").fill("12 | happy clients\nSoon | more");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { level: 1 })).toContainText("One screen for");
  await page.getByRole("button", { name: "Close the preview" }).click();
  await field("Which text").selectOption("Home page: comparison");
  await field("Table").fill("");
  await page.getByRole("button", { name: "Save site settings" }).click();
  await expect(page.getByText("Saved. The site uses these from now on.")).toBeVisible();

  await otherPage.goto("/");
  await expect(otherPage.getByRole("link", { name: "WhatsApp us" })).toHaveAttribute("href", /wa\.me\/923001112223\?/);
  await expect(otherPage.getByText("sales@example.com")).toBeVisible();
  await expect(otherPage.getByRole("heading", { level: 1 })).toContainText("One screen for");
  await expect(otherPage.getByText("happy clients")).toBeVisible();
  await expect(otherPage.getByText("How TradeDesk compares"), "a part without text is left out").toHaveCount(0);
  await expect(otherPage.getByText("The problems you live with today"), "the rest stays as it was").toBeVisible();
  await otherPage.goto("/terms");
  await expect(otherPage.getByText("You get 30 days free.")).toBeVisible();
  await otherPage.goto("/register");
  await expect(otherPage.getByRole("heading", { name: "Start your 30-day free trial" })).toBeVisible();

  const company = `Client ${founder.email.slice(5, 13)}`, client = await createAccount({ email: newEmail("later"), company });
  expect(Math.round((new Date(client.tenant.trial_ends_at) - Date.now()) / 864e5)).toBe(30);

  await page.reload();
  await expect(field("Plan 2 name")).toHaveValue("Business");
  await page.getByRole("tab", { name: "Customers" }).click();
  await page.getByPlaceholder("Search company, owner, email, phone…").fill(company);
  await page.getByRole("button", { name: "Manage" }).click();
  await page.locator("select").filter({ hasText: "AI Assistant" }).selectOption("AI Assistant");
  await page.locator("select").filter({ hasText: "suspended" }).last().selectOption("active");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect(sql(`select plan from public.tenants where id = '${client.tenant.id}'`)).toBe("ai-assistant");
  await page.getByRole("button", { name: "Close" }).last().click();
  await page.getByRole("tab", { name: "Site settings" }).click();
  await expect(page.getByRole("button", { name: "Remove" }).nth(3), "a plan with a client on it stays").toBeDisabled();
  expect((await founder.api.rpc("founder_save_site_settings", { p_public: {}, p_private: { plans: PLANS } })).error.message).toContain(`${company} is on a plan you removed`);
});

test("given a client or a visitor, the settings cannot be changed and the prices cannot be read", async () => {
  const founder = await newFounder("prices"), { api, tenant } = await createAccount({ email: newEmail("nosy"), company: "Nosy Co" });
  sql("update public.tenants set plan = 'trial' where plan not in ('trial', 'starter', 'growth', 'enterprise')");
  expect((await founder.api.rpc("founder_save_site_settings", { p_public: { email: "a@example.com" }, p_private: { plans: PLANS } })).error).toBeNull();
  for (const who of [api, anyone()]) {
    expect((await who.rpc("site_settings")).data).toEqual({ email: "a@example.com" });
    expect((await who.rpc("founder_site_settings")).error.code).toBe("42501");
    expect((await who.rpc("founder_save_site_settings", { p_public: {}, p_private: { plans: PLANS } })).error.code).toBe("42501");
    expect((await who.from("tradedesk_site_settings").select("*")).data ?? []).toEqual([]);
    expect((await who.rpc("tradedesk_plan_ids")).error.code).toBe("42501");
  }
  expect((await api.rpc("founder_set_tenant", { p_tenant: tenant.id, p_plan: "growth" })).error.code).toBe("42501");
});

test("given a value the database cannot work with, it is refused even without the page", async () => {
  const { api, tenant } = await newFounder("wrong");
  const save = (pub, priv = { plans: PLANS }) => api.rpc("founder_save_site_settings", { p_public: pub, p_private: priv });
  for (const pub of [{ trialDays: 0 }, { trialDays: "soon" }, { trialDays: 1.5 }, { teamLimit: -1 }, { teamLimit: 10000 }, { whatsapp: "0342" }, { email: "nobody" }, [], null]) expect((await save(pub)).error, JSON.stringify(pub)).not.toBeNull();
  for (const plans of [undefined, [], "x", [{ id: "a", name: "", price: 1 }], [{ id: "a", name: "A", price: "1" }], [{ id: "trial", name: "T", price: 1 }], [{ id: "A b", name: "A", price: 1 }], [PLANS[0], PLANS[0]]]) expect((await save({}, { plans })).error, JSON.stringify(plans)).not.toBeNull();
  expect((await api.rpc("founder_set_tenant", { p_tenant: tenant.id, p_plan: "made-up" })).error.message).toContain("no longer exists");
  expect((await save({ trialDays: 7 })).error).toBeNull();
});

test("given a lower team limit, the next invitation is refused", async () => {
  const { userId } = await createAccount({ email: newEmail("small"), company: "Small Team" });
  const invite = limit => sql(`begin;
    insert into public.tradedesk_site_settings (public_values) values ('{"teamLimit": ${limit}}') on conflict (id) do update set public_values = excluded.public_values;
    select set_config('request.jwt.claims', '{"sub":"${userId}","role":"authenticated"}', true);
    do $$ begin perform set_config('test.result', public.create_invite('colleague@example.com', 'sales')->>'role', true);
      exception when others then perform set_config('test.result', sqlerrm, true); end $$;
    select current_setting('test.result');
    rollback;`).split("\n").pop();
  expect(invite(2)).toBe("sales");
  expect(invite(1)).toBe("Team size limit reached.");
});
